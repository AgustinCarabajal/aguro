// E2E: dos clientes socket.io juegan un duelo casual completo. Requiere TEST_DATABASE_URL.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { io as client, type Socket } from 'socket.io-client';
const URL_ = process.env.TEST_DATABASE_URL;
if (URL_) process.env.DATABASE_URL = URL_;
const d = URL_ ? describe : describe.skip;

d('realtime E2E', () => {
  let port = 0, http: ReturnType<typeof createServer>, pool: any;
  const users: { id: string; token: string }[] = [];
  beforeAll(async () => {
    ({ pool } = await import('../src/db'));
    await pool.query('TRUNCATE users CASCADE');
    for (const n of ['e2e-a', 'e2e-b']) {
      const u = (await pool.query(`INSERT INTO users(discord_id,username) VALUES ($1,$1) RETURNING id`, [n])).rows[0].id;
      const token = `tok-${n}`;
      await pool.query(`INSERT INTO sessions VALUES ($1,$2, now() + interval '1 day')`, [createHash('sha256').update(token).digest('hex'), u]);
      users.push({ id: u, token });
    }
    http = createServer(); (await import('../src/realtime')).attachRealtime(http);
    await new Promise<void>((r) => http.listen(0, r)); port = (http.address() as AddressInfo).port;
  });
  afterAll(async () => { http.close(); await pool.end(); });

  const connect = (token: string) => client(`http://localhost:${port}`, { extraHeaders: { cookie: `aguro_sid=${token}` }, transports: ['websocket'] });

  it('rechaza sockets sin sesión', async () => {
    const s = client(`http://localhost:${port}`, { transports: ['websocket'] });
    const e = await new Promise<Error>((r) => s.on('connect_error', r)); expect(e.message).toBe('unauthorized'); s.close();
  });

  it('duelo casual completo: servidor decide, se liquida y suma trofeo plateado', async () => {
    const [A, B] = users.map((u) => connect(u.token)) as [Socket, Socket];
    const roomIds = await Promise.all([A, B].map((s) => new Promise<string>((r) => s.once('duel:room', (p) => r(p.duelId)))).concat((async () => { A.emit('casual:queue'); await new Promise((r) => setTimeout(r, 100)); B.emit('casual:queue'); return ''; })()) as Promise<string>[]);
    const duelId = roomIds[0]!; expect(duelId).toBeTruthy();

    const sides: Record<string, 0 | 1> = {};
    const ended = new Promise<any>((resolve) => B.once('duel:end', resolve));
    let results = 0, lastSeq = 0;
    for (const [name, s] of [['A', A], ['B', B]] as const) {
      s.on('duel:turn', (t) => { lastSeq = t.seq; if (t.turn === sides[name]) s.emit('duel:throw', { duelId, seq: t.seq, input: { x: 0, y: 0, tilt: 0, angle: 0, power: 0.95 } }); });
      if (name === 'A') s.on('duel:result', (r) => { results++; expect(r.sim.faceUpCount).toBe(r.sim.faceUp.filter(Boolean).length); });
    }
    // un tiro fuera de turno / con input basura no altera nada
    for (const [name, s] of [['A', A], ['B', B]] as const) {
      const snap = await new Promise<any>((r) => s.emit('duel:join', { duelId }, r)); sides[name] = snap.snapshot.you;
    }
    const end = await Promise.race([ended, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout duel')), 30_000))]) as any;
    expect(results).toBeGreaterThan(3); expect(lastSeq).toBeGreaterThan(3);
    expect(Math.max(...end.scores)).toBeGreaterThanOrEqual(15);
    await new Promise((r) => setTimeout(r, 200));

    const row = (await pool.query('SELECT status, winner_id, valid, p1_score, p2_score FROM duels WHERE id=$1', [duelId])).rows[0];
    expect(row.status).toBe('settled'); expect(row.valid).toBe(true);
    const th = (await pool.query('SELECT count(*)::int n, bool_or(face_up > 5) bad FROM duel_throws WHERE duel_id=$1', [duelId])).rows[0];
    expect(th.n).toBe(results); expect(th.bad).toBe(false);
    const u = (await pool.query('SELECT id, silver_trophies s, casual_completed c FROM users ORDER BY id')).rows;
    expect(u.reduce((a: number, x: any) => a + x.s, 0)).toBe(1); expect(u.every((x: any) => x.c === 1)).toBe(true);
    expect(u.find((x: any) => x.id === row.winner_id).s).toBe(1);
    A.close(); B.close();
  }, 40_000);
});
