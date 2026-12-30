import type { PoolClient } from 'pg';
import { RARITIES, type TazoView } from '@aguro/shared';
import { HttpError, pool, tx } from '../db.js';
import { TAZO_SELECT, tazoView } from './common.js';

export const TOWER_SIZE = 5;
export interface Loadout { slammer: TazoView | null; tower: (TazoView | null)[]; frame?: string | null }
type Q = { query: PoolClient['query'] };

/** Torre elegida (ids de tazos, en orden de slot). */
export async function towerIds(q: Q, userId: string): Promise<string[]> {
  return (await q.query('SELECT tazo_id FROM user_tower WHERE user_id=$1 ORDER BY slot', [userId])).rows.map((r) => r.tazo_id as string);
}

/** Guarda la torre: hasta 5 tazos propios, distintos, que no sean el principal ni estén en una apuesta. */
export async function setTower(userId: string, ids: string[]) {
  if (ids.length > TOWER_SIZE || new Set(ids).size !== ids.length) throw new HttpError(400, 'bad_tower', `Elegí hasta ${TOWER_SIZE} tazos distintos`);
  return tx(async (c) => {
    if (ids.length) {
      const { rows } = await c.query('SELECT id, is_main, locked_in_duel FROM tazos WHERE id = ANY($1) AND owner_id=$2 FOR UPDATE', [ids, userId]);
      if (rows.length !== ids.length) throw new HttpError(404, 'tazo_not_found');
      if (rows.some((r) => r.is_main)) throw new HttpError(409, 'main_in_tower', 'El tazo principal no puede estar en la torre');
      if (rows.some((r) => r.locked_in_duel)) throw new HttpError(409, 'tazo_locked', 'Hay un tazo en una apuesta');
    }
    await c.query('DELETE FROM user_tower WHERE user_id=$1', [userId]);
    for (const [slot, id] of ids.entries()) await c.query('INSERT INTO user_tower(user_id, slot, tazo_id) VALUES ($1,$2,$3)', [userId, slot, id]);
    return { tower: ids };
  });
}

/**
 * Lo que se ve en un duelo: el tazo principal (slammer) y la torre de 5. Se usan los elegidos; lo que falte se completa solo con
 * los mejores tazos libres (primero personajes distintos). Si no alcanzan, quedan `null` y el cliente muestra un tazo genérico.
 */
export async function buildLoadout(q: Q, userId: string): Promise<Loadout> {
  const main = (await q.query(`${TAZO_SELECT} WHERE t.owner_id=$1 AND t.is_main`, [userId])).rows[0];
  const chosen = (await q.query(`${TAZO_SELECT} JOIN user_tower ut ON ut.tazo_id=t.id WHERE ut.user_id=$1 AND NOT t.is_main ORDER BY ut.slot`, [userId])).rows;
  const tower = chosen.slice(0, TOWER_SIZE);
  if (tower.length < TOWER_SIZE) {
    const used = new Set(tower.map((r) => r.id as string));
    const pool_ = (await q.query(`${TAZO_SELECT} WHERE t.owner_id=$1 AND NOT t.is_main AND t.locked_in_duel IS NULL`, [userId])).rows
      .filter((r) => !used.has(r.id)).sort((a, b) => RARITIES.indexOf(b.rarity) - RARITIES.indexOf(a.rarity) || String(a.name).localeCompare(b.name));
    const defs = new Set(tower.map((r) => r.def_id as string));
    for (const pass of [0, 1]) for (const r of pool_) {
      if (tower.length >= TOWER_SIZE) break;
      if (used.has(r.id) || (pass === 0 && defs.has(r.def_id))) continue;
      tower.push(r); used.add(r.id); defs.add(r.def_id);
    }
  }
  const { rows } = await q.query('SELECT tazo_frame FROM users WHERE id=$1', [userId]);
  return { slammer: main ? tazoView(main) : null, tower: [...tower.map(tazoView), ...Array(Math.max(0, TOWER_SIZE - tower.length)).fill(null)], frame: rows[0]?.tazo_frame ?? null };
}

/** Loadout de ambos jugadores, congelado en la fila del duelo la primera vez (así no cambia si reconectan o editan su torre a mitad). */
export async function ensureLoadouts(duelId: string): Promise<[Loadout, Loadout]> {
  const d = (await pool.query('SELECT p1_id, p2_id, p1_loadout, p2_loadout FROM duels WHERE id=$1', [duelId])).rows[0];
  if (!d) throw new HttpError(404, 'duel_not_found');
  if (d.p1_loadout && d.p2_loadout) return [d.p1_loadout, d.p2_loadout];
  const [a, b] = await Promise.all([buildLoadout(pool, d.p1_id), buildLoadout(pool, d.p2_id)]);
  const r = (await pool.query(
    'UPDATE duels SET p1_loadout=COALESCE(p1_loadout,$2::jsonb), p2_loadout=COALESCE(p2_loadout,$3::jsonb) WHERE id=$1 RETURNING p1_loadout, p2_loadout',
    [duelId, JSON.stringify(a), JSON.stringify(b)])).rows[0];
  return [r.p1_loadout, r.p2_loadout];
}
