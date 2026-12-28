import { createHash, randomBytes, createHmac, timingSafeEqual } from 'node:crypto';
import { CFG } from '@aguro/shared';
import { env } from '../env.js';
import { HttpError, pool, tx } from '../db.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export const SESSION_COOKIE = 'aguro_sid';
export const sessionCookieOpts = { httpOnly: true, sameSite: 'lax' as const, secure: env.prod, path: '/', maxAge: 30 * 24 * 3600 };

export const sign = (v: string) => `${v}.${createHmac('sha256', env.secret).update(v).digest('base64url')}`;
export function unsign(s: string | undefined): string | null {
  if (!s) return null;
  const i = s.lastIndexOf('.'); if (i < 0) return null;
  const v = s.slice(0, i), want = sign(v);
  return s.length === want.length && timingSafeEqual(Buffer.from(s), Buffer.from(want)) ? v : null;
}

export async function userFromToken(token: string | undefined) {
  if (!token) return null;
  const { rows } = await pool.query(
    `SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at > now()`, [sha(token)]);
  return rows[0] ?? null;
}
export async function createSession(userId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await pool.query(`INSERT INTO sessions(token_hash,user_id,expires_at) VALUES ($1,$2, now() + interval '30 days')`, [sha(token), userId]);
  return token;
}
export const destroySession = (token: string) => pool.query('DELETE FROM sessions WHERE token_hash=$1', [sha(token)]);

export function discordAuthUrl(state: string) {
  const p = new URLSearchParams({ client_id: env.discord.id, redirect_uri: env.discord.redirect, response_type: 'code', scope: 'identify', state });
  return `https://discord.com/oauth2/authorize?${p}`;
}
export async function discordProfile(code: string) {
  const tok = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.discord.id, client_secret: env.discord.secret, grant_type: 'authorization_code', code, redirect_uri: env.discord.redirect }),
  });
  if (!tok.ok) {
    console.error('[discord_token]', tok.status, await tok.text().catch(() => ''));
    throw new HttpError(400, 'discord_token');
  }
  const { access_token } = (await tok.json()) as { access_token: string };
  const me = await fetch('https://discord.com/api/users/@me', { headers: { authorization: `Bearer ${access_token}` } });
  if (!me.ok) throw new HttpError(400, 'discord_profile');
  const u = (await me.json()) as { id: string; username: string; global_name?: string; avatar?: string };
  return { discordId: u.id, username: u.global_name ?? u.username, avatar: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png` : null };
}

/** Upsert + 3 sobres de bienvenida. Idempotente: UNIQUE(user,reason,ref) con ref=discord_id. */
export async function upsertUser(p: { discordId: string; username: string; avatar: string | null }) {
  return tx(async (c) => {
    const u = (await c.query(
      `INSERT INTO users(discord_id, username, avatar_url) VALUES ($1,$2,$3)
       ON CONFLICT (discord_id) DO UPDATE SET username=EXCLUDED.username, avatar_url=EXCLUDED.avatar_url RETURNING id`,
      [p.discordId, p.username, p.avatar])).rows[0];
    const g = await c.query(
      `INSERT INTO pack_ledger(user_id, delta, reason, ref) VALUES ($1,$2,'welcome',$3) ON CONFLICT DO NOTHING RETURNING id`,
      [u.id, CFG.pack.welcome, p.discordId]);
    if (g.rows[0]) await c.query('UPDATE users SET packs = packs + $2, packs_anchor = now() WHERE id=$1', [u.id, CFG.pack.welcome]);
    return u.id as string;
  });
}
