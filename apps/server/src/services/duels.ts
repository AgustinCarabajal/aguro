import type { PoolClient } from 'pg';
import { CFG, betEligibility, pairCheck, pairRecord, utcDay, type BetCard } from '@aguro/shared';
import { HttpError, pool, tx } from '../db.js';
import { tazoView, TAZO_SELECT, weekStart } from './common.js';

const ordered = (a: string, b: string) => (a < b ? [a, b] as const : [b, a] as const);

async function eligibility(c: PoolClient, userId: string) {
  const u = (await c.query('SELECT casual_completed FROM users WHERE id=$1', [userId])).rows[0];
  const d = (await c.query('SELECT used, bonus FROM daily_bet_usage WHERE user_id=$1 AND day=$2', [userId, utcDay(Date.now())])).rows[0];
  return betEligibility({ casualCompleted: u.casual_completed, usedToday: d?.used ?? 0, bonusToday: d?.bonus ?? 0 });
}
const assertEligible = async (c: PoolClient, userId: string) => {
  const b = await eligibility(c, userId);
  if (b === 'needs_casual') throw new HttpError(403, 'needs_casual', `Necesitás ${CFG.bet.minCasualCompleted} partidas casuales completas`);
  if (b === 'daily_limit') throw new HttpError(429, 'daily_limit', 'Llegaste al límite diario de duelos por apuesta');
};

// ───────── Apuestas ─────────
/** Publica una apuesta: bloquea el tazo en DB (FOR UPDATE + locked_in_duel) en la misma transacción. */
export async function postBet(userId: string, tazoId: string): Promise<string> {
  return tx(async (c) => {
    await assertEligible(c, userId);
    const t = (await c.query(
      `SELECT t.id, t.is_main, t.locked_in_duel, d.rarity FROM tazos t JOIN tazo_defs d ON d.id=t.def_id WHERE t.id=$1 AND t.owner_id=$2 FOR UPDATE OF t`, [tazoId, userId])).rows[0];
    if (!t) throw new HttpError(404, 'tazo_not_found');
    if (t.is_main) throw new HttpError(409, 'main_not_bettable', 'El tazo principal no se puede apostar');
    if (t.locked_in_duel) throw new HttpError(409, 'tazo_locked');
    const bet = (await c.query(
      `INSERT INTO bets(creator_id,tazo_id,rarity,expires_at) VALUES ($1,$2,$3, now() + $4::int * interval '1 millisecond') RETURNING id`,
      [userId, tazoId, t.rarity, CFG.bet.offerTtlMs])).rows[0].id;
    await c.query('UPDATE tazos SET locked_in_duel=$2 WHERE id=$1', [tazoId, bet]);
    return bet;
  });
}

export async function cancelBet(userId: string, betId: string) {
  return tx(async (c) => {
    const b = (await c.query(`SELECT * FROM bets WHERE id=$1 AND creator_id=$2 FOR UPDATE`, [betId, userId])).rows[0];
    if (!b) throw new HttpError(404, 'bet_not_found');
    if (b.status !== 'open') throw new HttpError(409, 'bet_not_open');
    await c.query(`UPDATE bets SET status='cancelled' WHERE id=$1`, [betId]);
    await c.query('UPDATE tazos SET locked_in_duel=NULL WHERE id=$1', [b.tazo_id]);
  });
}

/** Libera apuestas vencidas (job cada minuto). SKIP LOCKED: no compite con accept/cancel. */
export async function expireBets(): Promise<number> {
  return tx(async (c) => {
    const { rows } = await c.query(`SELECT id, tazo_id FROM bets WHERE status='open' AND expires_at < now() FOR UPDATE SKIP LOCKED`);
    for (const b of rows) {
      await c.query(`UPDATE bets SET status='expired' WHERE id=$1`, [b.id]);
      await c.query('UPDATE tazos SET locked_in_duel=NULL WHERE id=$1', [b.tazo_id]);
    }
    return rows.length;
  });
}

export async function openBets(): Promise<BetCard[]> {
  const { rows } = await pool.query(
    `SELECT b.id, b.expires_at, u.id uid, u.username, u.avatar_url, u.gold_trophies, t.id tid, t.def_id, d.name, d.rarity, d.image_url
     FROM bets b JOIN users u ON u.id=b.creator_id JOIN tazos t ON t.id=b.tazo_id JOIN tazo_defs d ON d.id=t.def_id
     WHERE b.status='open' AND b.expires_at > now() ORDER BY b.created_at DESC LIMIT 100`);
  return rows.map((r) => ({
    id: r.id, expiresAt: new Date(r.expires_at).getTime(),
    owner: { id: r.uid, name: r.username, avatar: r.avatar_url, goldTrophies: r.gold_trophies },
    tazo: tazoView({ id: r.tid, def_id: r.def_id, name: r.name, rarity: r.rarity, image_url: r.image_url }),
  }));
}

/**
 * Aceptar: serializa por la fila de la apuesta (FOR UPDATE). Solo UN aceptante gana la carrera:
 * el segundo ve status<>'open' y recibe 409. Rango igual, anti-farm de pareja y elegibilidad se validan aquí.
 */
export async function acceptBet(userId: string, betId: string, tazoId: string): Promise<{ duelId: string; creatorId: string }> {
  return tx(async (c) => {
    const b = (await c.query('SELECT * FROM bets WHERE id=$1 FOR UPDATE', [betId])).rows[0];
    if (!b || b.status !== 'open' || new Date(b.expires_at) < new Date()) throw new HttpError(409, 'bet_unavailable');
    if (b.creator_id === userId) throw new HttpError(400, 'self_accept');
    await assertEligible(c, userId);

    const t = (await c.query(
      `SELECT t.id, t.is_main, t.locked_in_duel, d.rarity FROM tazos t JOIN tazo_defs d ON d.id=t.def_id WHERE t.id=$1 AND t.owner_id=$2 FOR UPDATE OF t`, [tazoId, userId])).rows[0];
    if (!t) throw new HttpError(404, 'tazo_not_found');
    if (t.is_main) throw new HttpError(409, 'main_not_bettable');
    if (t.locked_in_duel) throw new HttpError(409, 'tazo_locked');
    if (t.rarity !== b.rarity) throw new HttpError(422, 'rarity_mismatch', 'Tenés que apostar un tazo del mismo rango');

    const [lo, hi] = ordered(b.creator_id, userId);
    await c.query('INSERT INTO pair_cooldowns(user_lo,user_hi) VALUES ($1,$2) ON CONFLICT DO NOTHING', [lo, hi]);
    const p = (await c.query('SELECT window_duels, cooldown_until FROM pair_cooldowns WHERE user_lo=$1 AND user_hi=$2 FOR UPDATE', [lo, hi])).rows[0];
    const chk = pairCheck({ windowDuels: p.window_duels, cooldownUntil: p.cooldown_until ? new Date(p.cooldown_until).getTime() : null }, Date.now());
    if (!chk.allowed) throw new HttpError(429, 'rematch_cooldown', 'Cooldown de revancha con este jugador', { retryAt: chk.retryAt });

    await c.query('UPDATE tazos SET locked_in_duel=$2 WHERE id=$1', [tazoId, betId]);
    await c.query(`UPDATE bets SET status='matched', acceptor_id=$2, acceptor_tazo_id=$3 WHERE id=$1`, [betId, userId, tazoId]);
    const duel = (await c.query(
      `INSERT INTO duels(mode,status,bet_id,p1_id,p2_id,p1_tazo_id,p2_tazo_id) VALUES ('bet','pending_confirm',$1,$2,$3,$4,$5) RETURNING id`,
      [betId, b.creator_id, userId, b.tazo_id, tazoId])).rows[0].id;
    return { duelId: duel, creatorId: b.creator_id };
  });
}

export async function confirmDuel(userId: string, duelId: string): Promise<'waiting' | 'active'> {
  return tx(async (c) => {
    const d = (await c.query('SELECT * FROM duels WHERE id=$1 FOR UPDATE', [duelId])).rows[0];
    if (!d || d.status !== 'pending_confirm') throw new HttpError(409, 'duel_not_pending');
    const col = d.p1_id === userId ? 'p1_confirmed' : d.p2_id === userId ? 'p2_confirmed' : null;
    if (!col) throw new HttpError(403, 'not_participant');
    await c.query(`UPDATE duels SET ${col}=true WHERE id=$1`, [duelId]);
    const both = col === 'p1_confirmed' ? d.p2_confirmed : d.p1_confirmed;
    if (!both) return 'waiting';

    // Activación: consume cupo diario (atómico) y registra el uso de la pareja.
    for (const uid of [d.p1_id, d.p2_id]) {
      const r = await c.query(
        `INSERT INTO daily_bet_usage(user_id,day,used) VALUES ($1,$2,1)
         ON CONFLICT (user_id,day) DO UPDATE SET used = daily_bet_usage.used + 1
         WHERE daily_bet_usage.used < $3 + daily_bet_usage.bonus RETURNING used`, [uid, utcDay(Date.now()), CFG.bet.dailyLimit]);
      if (!r.rows[0]) throw new HttpError(429, 'daily_limit'); // revierte todo, incluido el confirm
    }
    const [lo, hi] = ordered(d.p1_id, d.p2_id);
    const p = (await c.query('SELECT window_duels, cooldown_until FROM pair_cooldowns WHERE user_lo=$1 AND user_hi=$2 FOR UPDATE', [lo, hi])).rows[0];
    const cur = { windowDuels: p.window_duels, cooldownUntil: p.cooldown_until ? new Date(p.cooldown_until).getTime() : null };
    const next = pairRecord(pairCheck(cur, Date.now()).state, Date.now());
    await c.query('UPDATE pair_cooldowns SET window_duels=$3, cooldown_until=$4 WHERE user_lo=$1 AND user_hi=$2',
      [lo, hi, next.windowDuels, next.cooldownUntil ? new Date(next.cooldownUntil) : null]);
    await c.query(`UPDATE duels SET status='active' WHERE id=$1`, [duelId]);
    return 'active';
  });
}

/** Declinar / vencer confirmación: libera locks. La apuesta vuelve al tablero salvo que la rechace su creador. */
export async function cancelPending(duelId: string, byUserId: string | null, reason: string) {
  return tx(async (c) => {
    const d = (await c.query('SELECT * FROM duels WHERE id=$1 FOR UPDATE', [duelId])).rows[0];
    if (!d || d.status !== 'pending_confirm') return false;
    await c.query(`UPDATE duels SET status='cancelled', end_reason=$2 WHERE id=$1`, [duelId, reason]);
    await c.query('UPDATE tazos SET locked_in_duel=NULL WHERE id=$1', [d.p2_tazo_id]);
    if (byUserId === d.p1_id) {
      await c.query('UPDATE tazos SET locked_in_duel=NULL WHERE id=$1', [d.p1_tazo_id]);
      await c.query(`UPDATE bets SET status='cancelled' WHERE id=$1`, [d.bet_id]);
    } else {
      await c.query(`UPDATE bets SET status='open', acceptor_id=NULL, acceptor_tazo_id=NULL, expires_at = GREATEST(expires_at, now() + interval '5 minutes') WHERE id=$1`, [d.bet_id]);
    }
    return true;
  });
}

export async function createCasualDuel(a: string, b: string): Promise<string> {
  const { rows } = await pool.query(`INSERT INTO duels(mode,status,p1_id,p2_id) VALUES ('casual','active',$1,$2) RETURNING id`, [a, b]);
  return rows[0].id;
}

// ───────── Resolución atómica ─────────
export interface Settlement { duelId: string; winner: 0 | 1; reason: 'score' | 'forfeit' | 'disconnect' | 'timeout'; scores: [number, number]; throws: number }

/**
 * Idempotente (si ya está 'settled' no hace nada). Apuesta: el ganador recibe ambos tazos + 1 trofeo dorado,
 * se liberan locks. Casual: +1 trofeo plateado y contador de desbloqueo (solo si terminó válidamente).
 */
export async function settleDuel(s: Settlement): Promise<boolean> {
  return tx(async (c) => {
    const d = (await c.query('SELECT * FROM duels WHERE id=$1 FOR UPDATE', [s.duelId])).rows[0];
    if (!d || d.status === 'settled') return false;
    if (d.status !== 'active') throw new HttpError(409, 'duel_not_active');
    const winnerId = s.winner === 0 ? d.p1_id : d.p2_id, loserId = s.winner === 0 ? d.p2_id : d.p1_id;
    const valid = s.reason === 'score' || s.throws >= CFG.turn.validForfeitMinThrows;

    await c.query(
      `UPDATE duels SET status='settled', winner_id=$2, p1_score=$3, p2_score=$4, end_reason=$5, valid=$6, settled_at=now() WHERE id=$1`,
      [s.duelId, winnerId, s.scores[0], s.scores[1], s.reason, valid]);

    const wk = weekStart();
    if (d.mode === 'bet') {
      await c.query('SELECT 1 FROM tazos WHERE id = ANY($1) ORDER BY id FOR UPDATE', [[d.p1_tazo_id, d.p2_tazo_id]]);
      await c.query('UPDATE tazos SET owner_id=$1, is_main=false, locked_in_duel=NULL WHERE id = ANY($2)', [winnerId, [d.p1_tazo_id, d.p2_tazo_id]]);
      await c.query('DELETE FROM user_tower WHERE tazo_id = ANY($1)', [[d.p1_tazo_id, d.p2_tazo_id]]); // cambiaron de dueño: salen de la torre del anterior
      await c.query('UPDATE users SET gold_trophies = gold_trophies + 1 WHERE id=$1', [winnerId]);
      await c.query(`INSERT INTO weekly_stats(user_id,week_start,gold_wins) VALUES ($1,$2,1) ON CONFLICT (user_id,week_start) DO UPDATE SET gold_wins = weekly_stats.gold_wins + 1`, [winnerId, wk]);
    } else if (valid) {
      await c.query('UPDATE users SET silver_trophies = silver_trophies + 1 WHERE id=$1', [winnerId]);
      await c.query('UPDATE users SET casual_completed = casual_completed + 1 WHERE id = ANY($1)', [[winnerId, loserId]]);
      await c.query(`INSERT INTO weekly_stats(user_id,week_start,silver_wins) VALUES ($1,$2,1) ON CONFLICT (user_id,week_start) DO UPDATE SET silver_wins = weekly_stats.silver_wins + 1`, [winnerId, wk]);
    }
    if (valid || d.mode === 'bet') {
      await c.query(
        `INSERT INTO season_wins(user_id, season_id, wins) SELECT $1, id, 1 FROM seasons WHERE starts_at <= now() AND ends_at > now()
         ON CONFLICT (user_id, season_id) DO UPDATE SET wins = season_wins.wins + 1`, [winnerId]);
    }
    if (d.mode === 'bet') await c.query(`UPDATE bets SET status='matched' WHERE id=$1`, [d.bet_id]);
    return true;
  });
}

export async function duelParticipants(duelId: string) {
  const { rows } = await pool.query(
    `SELECT d.*, u1.username n1, u2.username n2, u1.avatar_url a1, u2.avatar_url a2 FROM duels d JOIN users u1 ON u1.id=d.p1_id JOIN users u2 ON u2.id=d.p2_id WHERE d.id=$1`, [duelId]);
  return rows[0] ?? null;
}
export async function tazoById(id: string | null) {
  if (!id) return null;
  const r = (await pool.query(`${TAZO_SELECT} WHERE t.id=$1`, [id])).rows[0];
  return r ? tazoView(r) : null;
}
export async function userTrophies(id: string) {
  return (await pool.query('SELECT username, gold_trophies FROM users WHERE id=$1', [id])).rows[0] as { username: string; gold_trophies: number };
}
