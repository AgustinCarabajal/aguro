import type { PoolClient } from 'pg';
import { CFG, packCap, refill, msToNextPack, rollPack, rollLegendaryPack, type TazoDef, type TazoView } from '@aguro/shared';
import { HttpError, pool, tx } from '../db.js';
import { activeTier, secureRng, tazoView, TAZO_SELECT } from './common.js';

type Def = TazoDef & { name: string; series: string; image_url: string; meta: Record<string, unknown> };
let defsCache: { at: number; defs: Def[] } | null = null;
async function defs(q: { query: PoolClient['query'] }): Promise<Def[]> {
  if (defsCache && Date.now() - defsCache.at < 60_000) return defsCache.defs;
  const { rows } = await q.query('SELECT id, name, series, rarity, weight, image_url, meta FROM tazo_defs');
  defsCache = { at: Date.now(), defs: rows };
  return rows;
}

/** Estado de sobres con recarga aplicada. Bloquea la fila del usuario (FOR UPDATE) si se pide escritura. */
export async function walletFor(c: PoolClient, userId: string, now = Date.now()) {
  const { rows } = await c.query('SELECT packs, packs_anchor FROM users WHERE id=$1 FOR UPDATE', [userId]);
  if (!rows[0]) throw new HttpError(404, 'user_not_found');
  const cap = packCap(await activeTier(c, userId));
  const w = refill({ packs: rows[0].packs, anchor: new Date(rows[0].packs_anchor).getTime() }, now, cap);
  await c.query('UPDATE users SET packs=$2, packs_anchor=$3 WHERE id=$1', [userId, w.packs, new Date(w.anchor)]);
  return { wallet: w, cap, nextInMs: msToNextPack(w, now, cap) };
}

export async function getWallet(userId: string) {
  return tx(async (c) => {
    const { wallet, cap, nextInMs } = await walletFor(c, userId);
    const legendaryPacks = (await c.query('SELECT legendary_packs FROM users WHERE id=$1', [userId])).rows[0].legendary_packs as number;
    return { packs: wallet.packs, cap, nextInMs, legendaryPacks };
  });
}

/** Abre `count` sobres del mismo tipo en una sola transacción (todo o nada). `idem` hace seguro el reintento: cada sobre guarda `idem#i`. */
export type PackKind = 'normal' | 'legendary';
export const MAX_BULK = 50;
export async function openPack(userId: string, idem: string, kind: PackKind = 'normal', count = 1): Promise<{ drops: TazoView[]; opened: number; needsMain: boolean; packsLeft: number; legendaryLeft: number }> {
  count = Math.max(1, Math.min(MAX_BULK, Math.floor(count)));
  return tx(async (c) => {
    const { wallet } = await walletFor(c, userId); // lock de usuario => serializa aperturas concurrentes
    const key = (i: number) => (count === 1 && i === 0 ? idem : `${idem}#${i}`);
    const prior = await c.query('SELECT id FROM pack_opens WHERE user_id=$1 AND idempotency_key=$2', [userId, key(0)]);
    const legendary = (await c.query('SELECT legendary_packs FROM users WHERE id=$1', [userId])).rows[0].legendary_packs as number;
    if (prior.rows[0]) {
      const ids = (await c.query(`SELECT id FROM pack_opens WHERE user_id=$1 AND (idempotency_key=$2 OR idempotency_key LIKE $3) ORDER BY idempotency_key`, [userId, idem, `${idem}#%`])).rows.map((r) => r.id as string);
      const drops: TazoView[] = []; for (const id of ids) drops.push(...(await loadOpen(c, id)).drops);
      return { drops, opened: ids.length, needsMain: await needsMain(c, userId), packsLeft: wallet.packs, legendaryLeft: legendary };
    }
    const have = kind === 'legendary' ? legendary : wallet.packs;
    if (have < count) throw new HttpError(409, kind === 'legendary' ? 'no_legendary_packs' : 'no_packs', kind === 'legendary' ? 'No tenés sobres legendarios suficientes' : 'No tenés sobres suficientes');

    const pool_ = await defs(c), drops: TazoView[] = [];
    const history = (await c.query(
      `SELECT DISTINCT d.id, d.rarity, d.weight, d.series FROM tazos t JOIN tazo_defs d ON d.id=t.def_id WHERE t.owner_id=$1`, [userId])).rows as TazoDef[];
    if (kind === 'legendary') await c.query('UPDATE users SET legendary_packs = legendary_packs - $2 WHERE id=$1', [userId, count]);
    else await c.query('UPDATE users SET packs = packs - $2 WHERE id=$1', [userId, count]);
    for (let i = 0; i < count; i++) {
      const rolled = (kind === 'legendary' ? rollLegendaryPack : rollPack)(pool_, secureRng, CFG.pack.size, history);
      history.push(...rolled);
      const open = (await c.query('INSERT INTO pack_opens(user_id, idempotency_key, kind) VALUES ($1,$2,$3) RETURNING id', [userId, key(i), kind])).rows[0].id;
      if (kind !== 'legendary') await c.query(`INSERT INTO pack_ledger(user_id, delta, reason, ref) VALUES ($1,-1,'open',$2)`, [userId, key(i)]);
      for (const [slot, d] of rolled.entries()) {
        const t = (await c.query('INSERT INTO tazos(owner_id, def_id) VALUES ($1,$2) RETURNING id', [userId, d.id])).rows[0].id;
        await c.query('INSERT INTO pack_drops(pack_open_id, slot, tazo_id, rarity) VALUES ($1,$2,$3,$4)', [open, slot, t, d.rarity]);
      }
      drops.push(...(await loadOpen(c, open)).drops);
    }
    return { drops, opened: count, needsMain: await needsMain(c, userId), packsLeft: wallet.packs - (kind === 'legendary' ? 0 : count), legendaryLeft: legendary - (kind === 'legendary' ? count : 0) };
  });
}
const needsMain = async (c: PoolClient, u: string) => !(await c.query('SELECT 1 FROM tazos WHERE owner_id=$1 AND is_main', [u])).rows[0];
async function loadOpen(c: PoolClient, openId: string) {
  const { rows } = await c.query(`${TAZO_SELECT} JOIN pack_drops p ON p.tazo_id=t.id WHERE p.pack_open_id=$1 ORDER BY p.slot`, [openId]);
  return { drops: rows.map(tazoView) };
}

/** Elegir tazo principal: solo si aún no hay uno (cambios posteriores, por tienda/ajustes). Libre y no bloqueado. */
export async function setMain(userId: string, tazoId: string) {
  return tx(async (c) => {
    const { rows } = await c.query('SELECT id, locked_in_duel FROM tazos WHERE id=$1 AND owner_id=$2 FOR UPDATE', [tazoId, userId]);
    if (!rows[0]) throw new HttpError(404, 'tazo_not_found');
    if (rows[0].locked_in_duel) throw new HttpError(409, 'tazo_locked');
    await c.query('UPDATE tazos SET is_main=false WHERE owner_id=$1 AND is_main', [userId]);
    await c.query('UPDATE tazos SET is_main=true WHERE id=$1', [tazoId]);
    await c.query('DELETE FROM user_tower WHERE tazo_id=$1', [tazoId]); // el principal no puede ser a la vez parte de la torre
  });
}

export async function clearMain(userId: string) {
  await pool.query('UPDATE tazos SET is_main=false WHERE owner_id=$1 AND is_main', [userId]);
}

/** Demo de invitado: 1 sobre, nada se persiste en inventario. */
export async function openGuestDemo(guestId: string): Promise<TazoView[]> {
  const ins = await pool.query('INSERT INTO guest_demos(guest_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING guest_id', [guestId]);
  if (!ins.rows[0]) throw new HttpError(403, 'demo_used', 'Ya usaste el sobre de prueba. Iniciá sesión con Discord.');
  const rolled = rollPack(await defs(pool), secureRng, CFG.pack.size);
  return rolled.map((d, i) => ({ id: `demo-${i}`, defId: d.id, name: d.name, rarity: d.rarity, imageUrl: d.image_url, series: d.series, ...(Object.keys(d.meta ?? {}).length ? { meta: d.meta as TazoView['meta'] } : {}) }));
}
