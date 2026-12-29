import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { env } from '../env.js';
import { HttpError, pool } from '../db.js';
import * as auth from '../services/auth.js';
import * as packs from '../services/packs.js';
import * as duels from '../services/duels.js';
import * as progress from '../services/progress.js';
import { setTower } from '../services/loadout.js';
import * as ads from '../services/ads.js';
import { broadcastBets, notifyPending } from '../realtime.js';
import { simulate, validateInput } from '../sim/simulate.js';

declare module 'fastify' { interface FastifyRequest { user: any | null } }

export async function apiRoutes(app: FastifyInstance) {
  app.decorateRequest('user', null);
  app.addHook('preHandler', async (req) => { req.user = await auth.userFromToken(req.cookies[auth.SESSION_COOKIE]); });
  const need = (req: { user: any }) => { if (!req.user) throw new HttpError(401, 'login_required', 'Iniciá sesión con Discord'); return req.user.id as string; };
  const uuid = z.string().uuid();

  // Arena local de desarrollo: usa la misma simulación Rapier autoritativa del duelo.
  app.post('/dev/simulate', async (req) => {
    if (env.prod) throw new HttpError(404, 'not_found');
    const body = z.object({ seed: z.number().int().min(0).max(0xffffffff), input: z.object({ x: z.number(), y: z.number(), tilt: z.number(), angle: z.number(), power: z.number() }) }).parse(req.body);
    return { sim: await simulate(body.seed, validateInput(body.input)) };
  });

  // ── Auth ──
  app.get('/auth/discord', async (_req, reply) => {
    const state = randomBytes(16).toString('hex');
    reply.setCookie('aguro_oauth', auth.sign(state), { httpOnly: true, sameSite: 'lax', secure: env.prod, path: '/', maxAge: 600 });
    return reply.redirect(auth.discordAuthUrl(state));
  });
  app.get('/auth/discord/callback', async (req, reply) => {
    const q = z.object({ code: z.string(), state: z.string() }).parse(req.query);
    if (auth.unsign(req.cookies.aguro_oauth) !== q.state) throw new HttpError(400, 'bad_state');
    const userId = await auth.upsertUser(await auth.discordProfile(q.code));
    reply.setCookie(auth.SESSION_COOKIE, await auth.createSession(userId), auth.sessionCookieOpts).clearCookie('aguro_oauth', { path: '/' });
    return reply.redirect(env.webOrigin + '/');
  });
  app.get('/auth/dev', async (_req, reply) => {
    if (env.prod || !env.devLoginEnabled) throw new HttpError(404, 'not_found');
    const { player } = z.object({ player: z.enum(['1', '2']).default('1') }).parse(_req.query);
    const profile = { discordId: `aguro-local-test-${player}`, username: `Jugador ${player}`, avatar: null };
    const userId = await auth.upsertUser(profile);
    await pool.query('UPDATE users SET casual_completed=GREATEST(casual_completed,$2) WHERE id=$1', [userId, 10]);
    reply.setCookie(auth.SESSION_COOKIE, await auth.createSession(userId), auth.sessionCookieOpts);
    return reply.redirect(env.webOrigin + '/');
  });
  app.post('/auth/logout', async (req, reply) => {
    const t = req.cookies[auth.SESSION_COOKIE]; if (t) await auth.destroySession(t);
    return reply.clearCookie(auth.SESSION_COOKIE, { path: '/' }).send({ ok: true });
  });
  app.get('/me', async (req) => {
    if (!req.user) return { user: null };
    const u = req.user, w = await packs.getWallet(u.id);
    const main = (await pool.query('SELECT 1 FROM tazos WHERE owner_id=$1 AND is_main', [u.id])).rows[0];
    return { user: { id: u.id, name: u.username, avatar: u.avatar_url, silver: u.silver_trophies, gold: u.gold_trophies, casualCompleted: u.casual_completed, needsMain: !main, ...w } };
  });

  // ── Sobres ──
  app.post('/packs/open', async (req, reply) => {
    if (!req.user) { // invitado: 1 demo, id firmado en cookie
      let g = auth.unsign(req.cookies.aguro_guest);
      if (!g) { g = randomBytes(12).toString('hex'); reply.setCookie('aguro_guest', auth.sign(g), { httpOnly: true, sameSite: 'lax', secure: env.prod, path: '/', maxAge: 365 * 86400 }); }
      return { demo: true, drops: await packs.openGuestDemo(g) };
    }
    const idem = z.string().min(8).max(80).parse(req.headers['idempotency-key']);
    const kind = z.enum(['normal', 'legendary']).default('normal').parse((req.body as any)?.kind);
    const count = z.coerce.number().int().min(1).max(packs.MAX_BULK).default(1).parse((req.body as any)?.count);
    return { demo: false, ...(await packs.openPack(req.user.id, idem, kind, count)) };
  });
  app.post('/packs/main', async (req) => { await packs.setMain(need(req), uuid.parse((req.body as any)?.tazoId)); return { ok: true }; });
  app.delete('/packs/main', async (req) => { await packs.clearMain(need(req)); return { ok: true }; });
  app.put('/tower', async (req) => setTower(need(req), z.object({ tazoIds: z.array(uuid).max(5) }).parse(req.body).tazoIds));
  app.get('/collection', async (req) => ({ tazos: await progress.collection(need(req)) }));

  // ── Home ──
  app.get('/leaderboard', async (req) => ({ rows: await progress.leaderboard(z.enum(['gold', 'silver']).parse((req.query as any).kind ?? 'gold')) }));
  app.get('/feed/drops', async () => ({ drops: await progress.recentDrops() }));
  app.get('/pass', async (req) => ({ pass: await progress.passStatus(req.user?.id ?? null) }));
  app.post('/pass/claim', async (req) => {
    const b = z.object({ tier: z.number().int().positive(), track: z.enum(['free', 'premium']) }).parse(req.body);
    return progress.claimPass(need(req), b.tier, b.track);
  });

  // ── Apuestas ──
  app.get('/bets', async () => ({ open: await duels.openBets() }));
  app.post('/bets', async (req) => { const id = await duels.postBet(need(req), uuid.parse((req.body as any)?.tazoId)); void broadcastBets(); return { id }; });
  app.delete('/bets/:id', async (req) => { await duels.cancelBet(need(req), uuid.parse((req.params as any).id)); void broadcastBets(); return { ok: true }; });
  app.post('/bets/:id/accept', async (req) => {
    const r = await duels.acceptBet(need(req), uuid.parse((req.params as any).id), uuid.parse((req.body as any)?.tazoId));
    void notifyPending(r.duelId); void broadcastBets();
    return { duelId: r.duelId };
  });

  // ── Anuncios recompensados ──
  app.post('/ads/intent', async (req) => ads.createIntent(need(req), z.enum(['pack', 'bet_slot']).parse((req.body as any)?.purpose)));
  app.get('/ads/intent/:id', async (req) => {
    const { rows } = await pool.query('SELECT status FROM ad_intents WHERE id=$1 AND user_id=$2', [uuid.parse((req.params as any).id), need(req)]);
    if (!rows[0]) throw new HttpError(404, 'not_found'); return rows[0];
  });
  // Callback server-to-server del proveedor de anuncios (SSV). Sin cookie: se autentica por firma.
  app.get('/ads/ssv', async (req) => {
    const q = z.object({ provider: z.string().default('generic'), intent_id: z.string().uuid(), nonce: z.string(), transaction_id: z.string(), signature: z.string() }).parse(req.query);
    await ads.grantFromSsv({ provider: q.provider, intentId: q.intent_id, nonce: q.nonce, transactionId: q.transaction_id, signature: q.signature });
    return { ok: true };
  });

  // ── Tienda ──
  app.get('/store', async (req) => {
    const items = (await pool.query('SELECT * FROM store_items ORDER BY kind, price_cents')).rows;
    const owned = req.user ? (await pool.query('SELECT item_id FROM user_cosmetics WHERE user_id=$1', [req.user.id])).rows.map((r) => r.item_id) : [];
    return { items, owned };
  });
  app.post('/store/equip', async (req) => {
    const b = z.object({ itemId: z.string() }).parse(req.body), uid = need(req);
    const it = (await pool.query(`SELECT s.kind FROM user_cosmetics c JOIN store_items s ON s.id=c.item_id WHERE c.user_id=$1 AND c.item_id=$2`, [uid, b.itemId])).rows[0];
    if (!it) throw new HttpError(403, 'not_owned');
    await pool.query(`UPDATE users SET ${it.kind === 'tazo_frame' ? 'tazo_frame' : 'profile_bg'}=$2 WHERE id=$1`, [uid, b.itemId]);
    return { ok: true };
  });
}
