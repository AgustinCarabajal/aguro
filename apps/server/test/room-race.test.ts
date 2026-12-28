import { describe, it, expect, vi } from 'vitest';

// Sin base de datos: la consulta de participantes se simula con latencia, que es lo que abre la carrera.
let calls = 0;
vi.mock('../src/services/duels', () => ({
  duelParticipants: vi.fn(async (id: string) => { calls++; await new Promise((r) => setTimeout(r, 20)); return id === 'gone' ? null : { id, status: 'active', p1_id: 'u1', p2_id: 'u2', n1: 'A', n2: 'B', mode: 'casual' }; }),
  settleDuel: vi.fn(), tazoById: vi.fn(),
}));
const db = vi.hoisted(() => ({ history: [] as { seq: number; player_id: string; face_up: number }[] }));
vi.mock('../src/services/loadout', () => ({ ensureLoadouts: vi.fn(async () => [{ slammer: null, tower: [] }, { slammer: null, tower: [] }]) }));
vi.mock('../src/db', () => ({ pool: { query: vi.fn(async () => ({ rows: db.history })) } }));

import { getRoom } from '../src/duel/room';

describe('getRoom', () => {
  const io = {} as any;
  it('dos jugadores entrando a la vez comparten UNA sola sala (mismo primer turno, un solo timer)', async () => {
    calls = 0;
    const [a, b] = await Promise.all([getRoom(io, 'd1'), getRoom(io, 'd1')]);
    expect(a).not.toBeNull(); expect(a).toBe(b); expect(calls).toBe(1);
    expect(await getRoom(io, 'd1')).toBe(a); // y las siguientes también
  });
  it('salas distintas no se mezclan', async () => {
    expect(await getRoom(io, 'd2')).not.toBe(await getRoom(io, 'd3'));
  });
  it('duelo inexistente/terminado -> null y no queda cacheado', async () => {
    calls = 0;
    expect(await getRoom(io, 'gone')).toBeNull();
    await getRoom(io, 'gone'); expect(calls).toBe(2);
  });
});

describe('sala restaurada tras un reinicio del servidor', () => {
  const io = { to: () => ({ emit: () => {} }) } as any;
  it('recupera marcador, turno y seq desde las tiradas guardadas (evita el INSERT duplicado)', async () => {
    db.history = [{ seq: 1, player_id: 'u2', face_up: 2 }, { seq: 2, player_id: 'u1', face_up: 1 }, { seq: 3, player_id: 'u2', face_up: 3 }];
    const r = (await getRoom(io, 'rest1')) as any;
    expect(r.seq).toBe(3);                         // el próximo INSERT usa seq 4, no 1
    expect(r.state.scores).toEqual([1, 5]);        // u1 = lado 0, u2 = lado 1
    expect(r.state.turn).toBe(0);                  // abrió u2 (primera tirada guardada), así que después de 3 tiradas le toca a u1
    expect(r.state.winner).toBeNull();
  });
  it('sin tiradas guardadas arranca de cero', async () => {
    db.history = [];
    const r = (await getRoom(io, 'rest2')) as any;
    expect(r.seq).toBe(0); expect(r.state.scores).toEqual([0, 0]);
  });
});

describe('join idempotente', () => {
  const io = { to: () => ({ emit: () => {} }) } as any;
  const sock = () => ({ join: vi.fn(), to: () => ({ emit: vi.fn() }), once: vi.fn(), disconnect: vi.fn() }) as any;
  it('unirse dos veces con el MISMO socket no lo desconecta (el bug echaba al propio jugador)', async () => {
    db.history = [];
    const r = (await getRoom(io, 'idem1')) as any, s = sock();
    expect(r.join('u1', s)).toBe(0); expect(r.join('u1', s)).toBe(0);
    expect(s.disconnect).not.toHaveBeenCalled();
    expect(s.once).toHaveBeenCalledTimes(1);   // y no acumula listeners de 'disconnect'
  });
  it('un socket NUEVO del mismo jugador sí reemplaza (y desconecta) al anterior', async () => {
    db.history = [];
    const r = (await getRoom(io, 'idem2')) as any, a = sock(), b = sock();
    r.join('u1', a); r.join('u1', b);
    expect(a.disconnect).toHaveBeenCalledTimes(1); expect(b.disconnect).not.toHaveBeenCalled();
  });
});
