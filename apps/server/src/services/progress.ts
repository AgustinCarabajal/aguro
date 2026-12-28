import type { PoolClient } from 'pg';
import { HttpError, pool, tx } from '../db.js';
import { activeTier, tazoView, TAZO_SELECT, weekStart } from './common.js';

export async function leaderboard(kind: 'gold' | 'silver') {
  const col = kind === 'gold' ? 'gold_wins' : 'silver_wins';
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.avatar_url, w.${col} AS wins FROM weekly_stats w JOIN users u ON u.id=w.user_id
     WHERE w.week_start=$1 AND w.${col} > 0 ORDER BY w.${col} DESC, u.username LIMIT 20`, [weekStart()]);
  return rows.map((r, i) => ({ rank: i + 1, id: r.id, name: r.username, avatar: r.avatar_url, wins: r.wins }));
}

export async function recentDrops() {
  const { rows } = await pool.query(
    `SELECT u.username, p.rarity, d.name, d.image_url, o.opened_at FROM pack_drops p
     JOIN pack_opens o ON o.id=p.pack_open_id JOIN users u ON u.id=o.user_id JOIN tazos t ON t.id=p.tazo_id JOIN tazo_defs d ON d.id=t.def_id
     WHERE p.rarity IN ('epic','legendary','mythic') ORDER BY o.opened_at DESC LIMIT 20`);
  return rows.map((r) => ({ user: r.username, rarity: r.rarity, name: r.name, imageUrl: r.image_url, at: r.opened_at }));
}

export async function collection(userId: string) {
  const { rows } = await pool.query(`${TAZO_SELECT} WHERE t.owner_id=$1 ORDER BY d.rarity DESC, d.name`, [userId]);
  const full = await pool.query('SELECT id, is_main, locked_in_duel FROM tazos WHERE owner_id=$1', [userId]);
  const meta = new Map(full.rows.map((r) => [r.id, r]));
  const slots = new Map((await pool.query('SELECT tazo_id, slot FROM user_tower WHERE user_id=$1', [userId])).rows.map((r) => [r.tazo_id as string, r.slot as number]));
  return rows.map((r) => ({ ...tazoView(r), isMain: meta.get(r.id)!.is_main, locked: !!meta.get(r.id)!.locked_in_duel, towerSlot: slots.get(r.id) ?? null }));
}

export async function passStatus(userId: string | null) {
  const season = (await pool.query(`SELECT * FROM seasons WHERE starts_at <= now() AND ends_at > now() LIMIT 1`)).rows[0];
  if (!season) return null;
  const tiers = (await pool.query('SELECT * FROM pass_tiers WHERE season_id=$1 ORDER BY tier_no, track', [season.id])).rows;
  let wins = 0, claimed: string[] = [], premium = false;
  if (userId) {
    wins = (await pool.query('SELECT wins FROM season_wins WHERE user_id=$1 AND season_id=$2', [userId, season.id])).rows[0]?.wins ?? 0;
    claimed = (await pool.query('SELECT tier_no, track FROM pass_claims WHERE user_id=$1 AND season_id=$2', [userId, season.id])).rows.map((r) => `${r.tier_no}:${r.track}`);
    premium = (await tx((c) => activeTier(c, userId))) !== 'free';
  }
  return { season: { id: season.id, name: season.name, endsAt: season.ends_at }, wins, premium, claimed, tiers };
}

/**
 * Reclamo idempotente: PK(user,season,tier,track) en pass_claims. Retroactivo: el premium se evalúa contra
 * las wins ya acumuladas, así que al activar la suscripción se pueden reclamar los hitos pasados.
 */
export async function claimPass(userId: string, tierNo: number, track: 'free' | 'premium') {
  return tx(async (c: PoolClient) => {
    const season = (await c.query(`SELECT id FROM seasons WHERE starts_at <= now() AND ends_at > now() LIMIT 1`)).rows[0];
    if (!season) throw new HttpError(404, 'no_season');
    const t = (await c.query('SELECT * FROM pass_tiers WHERE season_id=$1 AND tier_no=$2 AND track=$3', [season.id, tierNo, track])).rows[0];
    if (!t) throw new HttpError(404, 'tier_not_found');
    if (track === 'premium' && (await activeTier(c, userId)) === 'free') throw new HttpError(403, 'premium_required');
    await c.query('SELECT 1 FROM users WHERE id=$1 FOR UPDATE', [userId]);
    const wins = (await c.query('SELECT wins FROM season_wins WHERE user_id=$1 AND season_id=$2', [userId, season.id])).rows[0]?.wins ?? 0;
    if (wins < t.wins_needed) throw new HttpError(403, 'not_enough_wins');
    const ins = await c.query('INSERT INTO pass_claims(user_id,season_id,tier_no,track) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING 1', [userId, season.id, tierNo, track]);
    if (!ins.rows[0]) return { alreadyClaimed: true };
    if (t.reward_type === 'packs') {
      const n = Number(t.reward_ref);
      await c.query(`INSERT INTO pack_ledger(user_id,delta,reason,ref) VALUES ($1,$2,'pass_reward',$3)`, [userId, n, `${season.id}:${tierNo}:${track}`]);
      await c.query('UPDATE users SET packs = packs + $2 WHERE id=$1', [userId, n]);
    } else if (t.reward_type === 'tazo') await c.query('INSERT INTO tazos(owner_id, def_id) VALUES ($1,$2)', [userId, t.reward_ref]);
    else await c.query('INSERT INTO user_cosmetics(user_id,item_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [userId, t.reward_ref]);
    return { alreadyClaimed: false, reward: { type: t.reward_type, ref: t.reward_ref } };
  });
}
