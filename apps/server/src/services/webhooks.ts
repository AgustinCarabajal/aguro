import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpError, tx } from '../db.js';
import { env } from '../env.js';

/** Esquema tipo Stripe: header `t=<unix>,v1=<hmac_sha256(secret, `${t}.${rawBody}`)>`, tolerancia 5 min. */
export function verifySignature(provider: string, rawBody: Buffer, header: string | undefined, now = Date.now()) {
  const secret = env.webhookSecrets[provider];
  if (!secret || !header) throw new HttpError(401, 'bad_signature');
  const parts = Object.fromEntries(header.split(',').map((kv) => kv.split('=') as [string, string]));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(now / 1000 - t) > 300) throw new HttpError(401, 'stale_signature');
  const want = createHmac('sha256', secret).update(`${t}.`).update(rawBody).digest('hex');
  const got = parts.v1 ?? '';
  if (want.length !== got.length || !timingSafeEqual(Buffer.from(want), Buffer.from(got))) throw new HttpError(401, 'bad_signature');
}

interface NormalizedEvent { id: string; type: string; orderRef?: string; userId?: string; itemId?: string; subscription?: { id: string; tier: 'pass' | 'pass_plus'; status: 'active' | 'past_due' | 'canceled'; periodEnd: number } }

/** Adaptadores por proveedor -> evento normalizado. (Stripe/MP reales: mapear aquí sus payloads.) */
export function normalize(provider: string, body: any): NormalizedEvent {
  if (provider === 'stripe' || provider === 'mercadopago') return body as NormalizedEvent; // contrato interno de prueba
  throw new HttpError(404, 'unknown_provider');
}

/**
 * Idempotente: se inserta el event_id y se aplican efectos en UNA tx. Replay => ON CONFLICT no inserta => 200 sin efectos.
 * Si los efectos fallan, la tx revierte también el registro del evento y el proveedor reintenta.
 */
export async function processWebhook(provider: string, ev: NormalizedEvent): Promise<'applied' | 'duplicate'> {
  return tx(async (c) => {
    const ins = await c.query(`INSERT INTO webhook_events(provider,event_id,type) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING 1`, [provider, ev.id, ev.type]);
    if (!ins.rows[0]) return 'duplicate';

    if (ev.type === 'payment.succeeded' && ev.userId && ev.itemId) {
      const item = (await c.query('SELECT * FROM store_items WHERE id=$1', [ev.itemId])).rows[0];
      if (!item) throw new HttpError(422, 'unknown_item');
      const order = (await c.query(
        `INSERT INTO orders(user_id,item_id,provider,provider_ref,status) VALUES ($1,$2,$3,$4,'paid')
         ON CONFLICT (provider, provider_ref) DO UPDATE SET status='paid' RETURNING id`, [ev.userId, ev.itemId, provider, ev.orderRef ?? ev.id])).rows[0];
      if (item.kind === 'tazo_frame' || item.kind === 'profile_bg') {
        await c.query('INSERT INTO user_cosmetics(user_id,item_id,order_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [ev.userId, ev.itemId, order.id]);
      } else if (item.kind === 'pack_bundle') {
        const g = await c.query(`INSERT INTO pack_ledger(user_id,delta,reason,ref) VALUES ($1,$2,'purchase',$3) ON CONFLICT DO NOTHING RETURNING 1`, [ev.userId, item.payload.packs, order.id]);
        if (g.rows[0]) await c.query('UPDATE users SET packs = packs + $2 WHERE id=$1', [ev.userId, item.payload.packs]);
      }
    } else if (ev.type === 'subscription.updated' && ev.userId && ev.subscription) {
      const s = ev.subscription;
      await c.query(
        `INSERT INTO subscriptions(user_id,tier,provider,provider_sub_id,status,current_period_end) VALUES ($1,$2,$3,$4,$5,to_timestamp($6))
         ON CONFLICT (provider, provider_sub_id) DO UPDATE SET tier=EXCLUDED.tier, status=EXCLUDED.status, current_period_end=EXCLUDED.current_period_end`,
        [ev.userId, s.tier, provider, s.id, s.status, s.periodEnd]);
      // Reclamos premium retroactivos: no hay nada que backfillear; el track premium se evalúa al reclamar contra season_wins.
    } else if (ev.type === 'payment.refunded' && ev.orderRef) {
      await c.query(`UPDATE orders SET status='refunded' WHERE provider=$1 AND provider_ref=$2`, [provider, ev.orderRef]);
    }
    return 'applied';
  });
}
