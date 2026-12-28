import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { CFG, utcDay } from '@aguro/shared';
import { HttpError, pool, tx } from '../db.js';
import { env } from '../env.js';

export type AdPurpose = 'pack' | 'bet_slot';

export async function createIntent(userId: string, purpose: AdPurpose) {
  const n = (await pool.query(`SELECT count(*)::int n FROM ad_intents WHERE user_id=$1 AND created_at > now() - interval '24 hours'`, [userId])).rows[0].n;
  if (n >= CFG.ads.maxPerDay) throw new HttpError(429, 'ad_limit');
  const nonce = randomBytes(16).toString('hex');
  const { rows } = await pool.query(
    `INSERT INTO ad_intents(user_id,purpose,nonce,expires_at) VALUES ($1,$2,$3, now() + $4::int * interval '1 millisecond') RETURNING id`,
    [userId, purpose, nonce, CFG.ads.intentTtlMs]);
  return { intentId: rows[0].id as string, nonce }; // el SDK de anuncios recibe nonce como "custom data" para el SSV
}

export const adSignature = (intentId: string, nonce: string, txId: string) =>
  createHmac('sha256', env.adSecret).update(`${intentId}|${nonce}|${txId}`).digest('hex');

/**
 * Callback server-to-server del proveedor (SSV). Seguridad:
 *  1) firma HMAC  2) intent pendiente y no vencido (UPDATE condicional = single-use)  3) transaction_id único (anti-replay).
 * Si cualquier paso falla la tx completa se revierte, incluida la marca de `granted`.
 */
export async function grantFromSsv(o: { provider: string; intentId: string; nonce: string; transactionId: string; signature: string }) {
  const want = Buffer.from(adSignature(o.intentId, o.nonce, o.transactionId));
  const got = Buffer.from(o.signature);
  if (!env.adSecret || want.length !== got.length || !timingSafeEqual(want, got)) throw new HttpError(401, 'bad_signature');
  return tx(async (c) => {
    const i = (await c.query(
      `UPDATE ad_intents SET status='granted', granted_at=now()
       WHERE id=$1 AND nonce=$2 AND status='pending' AND expires_at > now() RETURNING user_id, purpose`, [o.intentId, o.nonce])).rows[0];
    if (!i) throw new HttpError(409, 'intent_invalid_or_used');
    const r = await c.query(`INSERT INTO ad_receipts(provider, transaction_id, intent_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING 1`, [o.provider, o.transactionId, o.intentId]);
    if (!r.rows[0]) throw new HttpError(409, 'replay');
    if (i.purpose === 'pack') {
      await c.query(`INSERT INTO pack_ledger(user_id,delta,reason,ref) VALUES ($1,1,'ad',$2)`, [i.user_id, o.intentId]);
      await c.query('UPDATE users SET packs = packs + 1 WHERE id=$1', [i.user_id]); // bono: puede exceder el tope de recarga
    } else {
      await c.query(
        `INSERT INTO daily_bet_usage(user_id, day, bonus) VALUES ($1,$2,1) ON CONFLICT (user_id, day) DO UPDATE SET bonus = daily_bet_usage.bonus + 1`,
        [i.user_id, utcDay(Date.now())]);
    }
    return { userId: i.user_id as string, purpose: i.purpose as AdPurpose };
  });
}
