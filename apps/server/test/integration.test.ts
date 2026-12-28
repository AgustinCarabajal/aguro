// Requiere Postgres: TEST_DATABASE_URL=postgres://... npx vitest run apps/server/test/integration
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
const URL_ = process.env.TEST_DATABASE_URL;
if (URL_) process.env.DATABASE_URL = URL_;
process.env.AD_SSV_SECRET = 'ad-secret';
const d = URL_ ? describe : describe.skip;

d('integración (Postgres)', () => {
  let db: typeof import('../src/db');
  let auth: typeof import('../src/services/auth');
  let packs: typeof import('../src/services/packs');
  let duels: typeof import('../src/services/duels');
  let ads: typeof import('../src/services/ads');
  let wh: typeof import('../src/services/webhooks');
  let lo: typeof import('../src/services/loadout');
  const RAR = ['common', 'uncommon', 'rare', 'epic', 'legendary', 'mythic'];

  beforeAll(async () => {
    db = await import('../src/db'); auth = await import('../src/services/auth'); packs = await import('../src/services/packs');
    duels = await import('../src/services/duels'); ads = await import('../src/services/ads'); wh = await import('../src/services/webhooks'); lo = await import('../src/services/loadout');
  });
  afterAll(async () => { await db.pool.end(); });
  beforeEach(async () => {
    await db.pool.query(`TRUNCATE users, tazo_defs, store_items, seasons, webhook_events, ad_receipts, guest_demos CASCADE`);
    for (const r of RAR) for (const n of [1, 2]) await db.pool.query(`INSERT INTO tazo_defs(id,name,series,rarity,image_url) VALUES ($1,$1,'x',$2,'/x.png')`, [`${r}${n}`, r]);
    await db.pool.query(`INSERT INTO store_items(id,kind,name,price_cents) VALUES ('frame_gold','tazo_frame','Marco',299)`);
  });

  const mkUser = async (id: string, casual = 10) => {
    const uid = await auth.upsertUser({ discordId: id, username: id, avatar: null });
    await db.pool.query('UPDATE users SET casual_completed=$2 WHERE id=$1', [uid, casual]);
    return uid;
  };
  const giveTazo = async (uid: string, def = 'rare1', main = false) =>
    (await db.pool.query('INSERT INTO tazos(owner_id,def_id,is_main) VALUES ($1,$2,$3) RETURNING id', [uid, def, main])).rows[0].id as string;

  it('sobres de bienvenida: idempotentes por discord_id', async () => {
    const a = await mkUser('d1'); await mkUser('d1'); await mkUser('d1');
    expect((await db.pool.query('SELECT packs FROM users WHERE id=$1', [a])).rows[0].packs).toBe(3);
  });

  it('abrir sobre: misma Idempotency-Key en paralelo gasta UN sobre y devuelve lo mismo', async () => {
    const u = await mkUser('d2');
    const [x, y, z] = await Promise.all([1, 2, 3].map(() => packs.openPack(u, 'key-12345678')));
    expect(x!.drops.map((t) => t.id)).toEqual(y!.drops.map((t) => t.id));
    expect(z!.drops).toHaveLength(5);
    expect((await db.pool.query('SELECT packs FROM users WHERE id=$1', [u])).rows[0].packs).toBe(2);
    expect((await db.pool.query('SELECT count(*)::int n FROM tazos WHERE owner_id=$1', [u])).rows[0].n).toBe(5);
  });

  it('sin sobres => 409, y 4 aperturas con keys distintas con 3 sobres => 1 falla', async () => {
    const u = await mkUser('d3');
    const r = await Promise.allSettled([1, 2, 3, 4].map((i) => packs.openPack(u, `key-aaaa000${i}`)));
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(3);
    expect((r.find((x) => x.status === 'rejected') as PromiseRejectedResult).reason.code).toBe('no_packs');
  });

  it('sobre legendario: gasta de legendary_packs (no de los normales), siempre trae legendario o mítico y es idempotente', async () => {
    const u = await mkUser('d2l');
    await expect(packs.openPack(u, 'key-leg00000', 'legendary')).rejects.toMatchObject({ code: 'no_legendary_packs' });
    await db.pool.query('UPDATE users SET legendary_packs=3 WHERE id=$1', [u]);
    for (let i = 0; i < 3; i++) {
      const r = await packs.openPack(u, `key-leg0000${i}`, 'legendary');
      expect(r.drops).toHaveLength(5);
      expect(r.drops.some((t) => t.rarity === 'legendary' || t.rarity === 'mythic')).toBe(true);
      expect(r.legendaryLeft).toBe(2 - i);
    }
    const again = await packs.openPack(u, 'key-leg00000', 'legendary'); // reintento: mismo resultado, sin gastar otro
    expect(again.drops).toHaveLength(5);
    const row = (await db.pool.query('SELECT packs, legendary_packs FROM users WHERE id=$1', [u])).rows[0];
    expect(row.legendary_packs).toBe(0); expect(row.packs).toBe(3);
    await expect(packs.openPack(u, 'key-leg99999', 'legendary')).rejects.toMatchObject({ code: 'no_legendary_packs' });
  });

  it('apertura múltiple: N sobres en una transacción, todo o nada e idempotente', async () => {
    const u = await mkUser('d2b');
    await db.pool.query('UPDATE users SET legendary_packs=4 WHERE id=$1', [u]);
    await expect(packs.openPack(u, 'key-bulk0001', 'legendary', 5)).rejects.toMatchObject({ code: 'no_legendary_packs' }); // pide más de los que hay: no gasta ninguno
    expect((await db.pool.query('SELECT legendary_packs n FROM users WHERE id=$1', [u])).rows[0].n).toBe(4);
    const r = await packs.openPack(u, 'key-bulk0002', 'legendary', 4);
    expect(r.drops).toHaveLength(20); expect(r.opened).toBe(4); expect(r.legendaryLeft).toBe(0);
    expect(r.drops.filter((t) => t.rarity === 'legendary' || t.rarity === 'mythic').length).toBeGreaterThanOrEqual(4);
    const again = await packs.openPack(u, 'key-bulk0002', 'legendary', 4);
    expect(again.drops.map((t) => t.id).sort()).toEqual(r.drops.map((t) => t.id).sort());
    expect((await db.pool.query('SELECT count(*)::int n FROM tazos WHERE owner_id=$1', [u])).rows[0].n).toBe(20);
  });

  it('torre elegida: 5 tazos propios, sin el principal; se completa sola con los mejores y se congela en el duelo', async () => {
    const u = await mkUser('tw1'), v = await mkUser('tw2');
    const main = await giveTazo(u, 'mythic1', true);
    const owned = [await giveTazo(u, 'common1'), await giveTazo(u, 'rare1'), await giveTazo(u, 'epic1'), await giveTazo(u, 'common2'), await giveTazo(u, 'legendary1'), await giveTazo(u, 'rare2')];
    await expect(lo.setTower(u, [main])).rejects.toMatchObject({ code: 'main_in_tower' });
    await expect(lo.setTower(u, [owned[0]!, owned[0]!])).rejects.toMatchObject({ code: 'bad_tower' });
    await expect(lo.setTower(v, [owned[0]!])).rejects.toMatchObject({ code: 'tazo_not_found' }); // ajeno
    await lo.setTower(u, [owned[2]!, owned[0]!]);
    let l = await lo.buildLoadout(db.pool, u);
    expect(l.slammer?.defId).toBe('mythic1');
    expect(l.tower.map((t) => t?.defId).slice(0, 2)).toEqual(['epic1', 'common1']);   // lo elegido va primero, en orden
    expect(l.tower).toHaveLength(5); expect(l.tower.every(Boolean)).toBe(true);        // lo que falta se completa
    expect(l.tower.some((t) => t?.id === main)).toBe(false);
    expect(l.tower[2]!.defId).toBe('legendary1');                                      // completa con los mejores primero
    const w = await lo.buildLoadout(db.pool, v); expect(w.slammer).toBeNull(); expect(w.tower).toEqual([null, null, null, null, null]);
    // congelado: el duelo guarda el loadout aunque después cambie la torre
    const duelId = (await db.pool.query(`INSERT INTO duels(mode,status,p1_id,p2_id) VALUES ('casual','active',$1,$2) RETURNING id`, [u, v])).rows[0].id;
    const [a1] = await lo.ensureLoadouts(duelId);
    await lo.setTower(u, [owned[5]!]);
    const [a2] = await lo.ensureLoadouts(duelId);
    expect(a2.tower.map((t) => t?.id)).toEqual(a1.tower.map((t) => t?.id));
    // el principal sale de la torre al elegirlo
    await packs.setMain(u, owned[5]!);
    expect((await db.pool.query('SELECT count(*)::int n FROM user_tower WHERE user_id=$1', [u])).rows[0].n).toBe(0);
  });

  it('demo invitado: solo una vez', async () => {
    expect(await packs.openGuestDemo('g1')).toHaveLength(5);
    await expect(packs.openGuestDemo('g1')).rejects.toMatchObject({ code: 'demo_used' });
  });

  it('apuestas: requiere 10 casuales, no se apuesta el principal ni un tazo ya bloqueado', async () => {
    const low = await mkUser('lo', 9); const t = await giveTazo(low);
    await expect(duels.postBet(low, t)).rejects.toMatchObject({ code: 'needs_casual' });
    const u = await mkUser('hi'); const m = await giveTazo(u, 'rare1', true); const t2 = await giveTazo(u);
    await expect(duels.postBet(u, m)).rejects.toMatchObject({ code: 'main_not_bettable' });
    await duels.postBet(u, t2);
    await expect(duels.postBet(u, t2)).rejects.toMatchObject({ code: 'tazo_locked' });
  });

  it('carrera al aceptar: exactamente UN aceptante gana; los demás quedan sin lock', async () => {
    const owner = await mkUser('own'); const bet = await duels.postBet(owner, await giveTazo(owner));
    const rivals = await Promise.all(['r1', 'r2', 'r3', 'r4'].map((n) => mkUser(n)));
    const tz = await Promise.all(rivals.map((r) => giveTazo(r)));
    const res = await Promise.allSettled(rivals.map((r, i) => duels.acceptBet(r, bet, tz[i]!)));
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const locked = (await db.pool.query('SELECT count(*)::int n FROM tazos WHERE locked_in_duel IS NOT NULL')).rows[0].n;
    expect(locked).toBe(2);
  });

  it('rango distinto => 422', async () => {
    const o = await mkUser('o2'); const bet = await duels.postBet(o, await giveTazo(o, 'rare1'));
    const r = await mkUser('r9');
    await expect(duels.acceptBet(r, bet, await giveTazo(r, 'epic1'))).rejects.toMatchObject({ code: 'rarity_mismatch' });
  });

  async function activeBetDuel() {
    const a = await mkUser('pa'), b = await mkUser('pb');
    const ta = await giveTazo(a), tb = await giveTazo(b);
    const bet = await duels.postBet(a, ta);
    const { duelId } = await duels.acceptBet(b, bet, tb);
    expect(await duels.confirmDuel(a, duelId)).toBe('waiting');
    expect(await duels.confirmDuel(b, duelId)).toBe('active');
    return { a, b, ta, tb, duelId };
  }

  it('resolución atómica e idempotente: ganador recibe ambos tazos + 1 trofeo dorado', async () => {
    const { a, b, ta, tb, duelId } = await activeBetDuel();
    const s = { duelId, winner: 1 as const, reason: 'score' as const, scores: [9, 15] as [number, number], throws: 20 };
    const [r1, r2] = await Promise.all([duels.settleDuel(s), duels.settleDuel(s)]);
    expect([r1, r2].sort()).toEqual([false, true]);
    const owners = (await db.pool.query('SELECT owner_id, locked_in_duel FROM tazos WHERE id = ANY($1)', [[ta, tb]])).rows;
    expect(owners.every((o) => o.owner_id === b && o.locked_in_duel === null)).toBe(true);
    expect((await db.pool.query('SELECT gold_trophies g FROM users WHERE id=$1', [b])).rows[0].g).toBe(1);
    expect((await db.pool.query('SELECT gold_trophies g FROM users WHERE id=$1', [a])).rows[0].g).toBe(0);
  });

  it('revancha: tras duelo + revancha, el tercero entra en cooldown', async () => {
    const { a, b, duelId } = await activeBetDuel();
    await duels.settleDuel({ duelId, winner: 0, reason: 'score', scores: [15, 3], throws: 12 });
    // revancha (con tazos nuevos)
    const bet2 = await duels.postBet(a, await giveTazo(a)); const { duelId: d2 } = await duels.acceptBet(b, bet2, await giveTazo(b));
    await duels.confirmDuel(a, d2); await duels.confirmDuel(b, d2);
    const bet3 = await duels.postBet(a, await giveTazo(a));
    await expect(duels.acceptBet(b, bet3, await giveTazo(b))).rejects.toMatchObject({ code: 'rematch_cooldown' });
  });

  it('declinar/vencer confirmación libera locks y reabre la apuesta', async () => {
    const a = await mkUser('xa'), b = await mkUser('xb');
    const bet = await duels.postBet(a, await giveTazo(a)); const { duelId } = await duels.acceptBet(b, bet, await giveTazo(b));
    expect(await duels.cancelPending(duelId, b, 'declined')).toBe(true);
    expect((await db.pool.query(`SELECT status FROM bets WHERE id=$1`, [bet])).rows[0].status).toBe('open');
    expect((await db.pool.query('SELECT count(*)::int n FROM tazos WHERE locked_in_duel IS NOT NULL')).rows[0].n).toBe(1);
  });

  it('límite diario: cupo atómico + bonus por anuncio', async () => {
    const a = await mkUser('la'); await db.pool.query(`INSERT INTO daily_bet_usage(user_id,day,used) VALUES ($1,(now() at time zone 'utc')::date,10)`, [a]);
    await expect(duels.postBet(a, await giveTazo(a))).rejects.toMatchObject({ code: 'daily_limit' });
    await db.pool.query(`UPDATE daily_bet_usage SET bonus=1 WHERE user_id=$1`, [a]);
    await expect(duels.postBet(a, await giveTazo(a))).resolves.toBeTruthy();
  });

  it('anuncios: firma, un solo uso y anti-replay', async () => {
    const u = await mkUser('ad'); const { intentId, nonce } = await ads.createIntent(u, 'pack');
    const base = { provider: 'p', intentId, nonce, transactionId: 'tx1' };
    await expect(ads.grantFromSsv({ ...base, signature: 'x'.repeat(64) })).rejects.toMatchObject({ code: 'bad_signature' });
    const sig = ads.adSignature(intentId, nonce, 'tx1');
    const res = await Promise.allSettled([ads.grantFromSsv({ ...base, signature: sig }), ads.grantFromSsv({ ...base, signature: sig })]);
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect((await db.pool.query('SELECT packs FROM users WHERE id=$1', [u])).rows[0].packs).toBe(4);
    const other = await ads.createIntent(u, 'pack'); // mismo transaction_id en otro intent => replay
    await expect(ads.grantFromSsv({ provider: 'p', intentId: other.intentId, nonce: other.nonce, transactionId: 'tx1', signature: ads.adSignature(other.intentId, other.nonce, 'tx1') }))
      .rejects.toMatchObject({ code: 'replay' });
    expect((await db.pool.query('SELECT status FROM ad_intents WHERE id=$1', [other.intentId])).rows[0].status).toBe('pending'); // tx revertida
  });

  it('webhooks: replay no duplica efectos; efectos fallidos no consumen el event_id', async () => {
    const u = await mkUser('wb');
    const ev = { id: 'evt_1', type: 'payment.succeeded', userId: u, itemId: 'frame_gold', orderRef: 'ord_1' };
    const r = await Promise.all([wh.processWebhook('stripe', ev), wh.processWebhook('stripe', ev), wh.processWebhook('stripe', ev)]);
    expect(r.filter((x) => x === 'applied')).toHaveLength(1);
    expect((await db.pool.query('SELECT count(*)::int n FROM user_cosmetics WHERE user_id=$1', [u])).rows[0].n).toBe(1);
    await expect(wh.processWebhook('stripe', { ...ev, id: 'evt_2', itemId: 'nope' })).rejects.toMatchObject({ code: 'unknown_item' });
    expect((await db.pool.query(`SELECT count(*)::int n FROM webhook_events WHERE event_id='evt_2'`)).rows[0].n).toBe(0);
  });

  it('firma de webhook: válida, alterada y vencida', async () => {
    const { createHmac } = await import('node:crypto');
    const { env } = await import('../src/env'); env.webhookSecrets.stripe = 'whsec';
    const body = Buffer.from('{"a":1}'); const t = Math.floor(Date.now() / 1000);
    const hdr = (ts: number, b = body) => `t=${ts},v1=${createHmac('sha256', 'whsec').update(`${ts}.`).update(b).digest('hex')}`;
    expect(() => wh.verifySignature('stripe', body, hdr(t))).not.toThrow();
    expect(() => wh.verifySignature('stripe', Buffer.from('{"a":2}'), hdr(t))).toThrow();
    expect(() => wh.verifySignature('stripe', body, hdr(t - 3600))).toThrow();
    expect(() => wh.verifySignature('stripe', body, undefined)).toThrow();
  });

  it('Pase: reclamo idempotente, premium exige suscripción y es retroactivo', async () => {
    const prog = await import('../src/services/progress');
    const u = await mkUser('bp');
    const s = (await db.pool.query(`INSERT INTO seasons(name,starts_at,ends_at) VALUES ('S1', now()-interval '1 day', now()+interval '30 days') RETURNING id`)).rows[0].id;
    await db.pool.query(`INSERT INTO pass_tiers VALUES ($1,1,'free',2,'packs','2'), ($1,1,'premium',2,'packs','5')`, [s]);
    await expect(prog.claimPass(u, 1, 'free')).rejects.toMatchObject({ code: 'not_enough_wins' });
    await db.pool.query('INSERT INTO season_wins VALUES ($1,$2,3)', [u, s]);
    const rs = await Promise.all([prog.claimPass(u, 1, 'free'), prog.claimPass(u, 1, 'free')]);
    expect(rs.filter((r: any) => r.alreadyClaimed)).toHaveLength(1);
    await expect(prog.claimPass(u, 1, 'premium')).rejects.toMatchObject({ code: 'premium_required' });
    await wh.processWebhook('stripe', { id: 'sub1', type: 'subscription.updated', userId: u, subscription: { id: 's', tier: 'pass', status: 'active', periodEnd: Date.now() / 1000 + 3600 } });
    await expect(prog.claimPass(u, 1, 'premium')).resolves.toMatchObject({ alreadyClaimed: false });
    expect((await db.pool.query('SELECT packs FROM users WHERE id=$1', [u])).rows[0].packs).toBe(3 + 2 + 5);
  });
});
