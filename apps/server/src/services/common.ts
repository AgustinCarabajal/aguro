import { randomInt } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { Rarity, TazoView } from '@aguro/shared';

export const secureRng = () => randomInt(0, 2 ** 32) / 2 ** 32;
export const secureSeed = () => randomInt(0, 2 ** 32);

export const tazoView = (r: { id: string; def_id: string; name: string; rarity: Rarity; image_url: string; series?: string; meta?: Record<string, unknown> }): TazoView =>
  ({ id: r.id, defId: r.def_id, name: r.name, rarity: r.rarity, imageUrl: r.image_url, ...(r.series ? { series: r.series } : {}), ...(r.meta && Object.keys(r.meta).length ? { meta: r.meta as TazoView['meta'] } : {}) });

export const TAZO_SELECT = `SELECT t.id, t.def_id, d.name, d.series, d.meta, d.rarity, d.image_url FROM tazos t JOIN tazo_defs d ON d.id = t.def_id`;

/** Tier activo (tope de sobres y track premium). */
export async function activeTier(c: PoolClient, userId: string): Promise<string> {
  const { rows } = await c.query(
    `SELECT tier FROM subscriptions WHERE user_id=$1 AND status='active' AND current_period_end > now()
     ORDER BY (tier='pass_plus') DESC LIMIT 1`, [userId]);
  return rows[0]?.tier ?? 'free';
}

export const weekStart = (d = new Date()) => {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7)); // lunes
  return x.toISOString().slice(0, 10);
};
