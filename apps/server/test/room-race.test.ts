import { afterEach, describe, it, expect, vi } from 'vitest';
import { CFG, PVP_PRESENTATION, resultTimeMs } from '@aguro/shared';

// Sin base de datos: la consulta de participantes se simula con latencia, que es lo que abre la carrera.
vi.mock('node:crypto', async importOriginal => ({
  ...await importOriginal<typeof import('node:crypto')>(), randomInt: () => 0,
}));
const introMs = PVP_PRESENTATION.versusMs + PVP_PRESENTATION.tossMs;
let calls = 0;
vi.mock('../src/services/duels', () => ({
  duelParticipants: vi.fn(async (id: string) => { calls++; await new Promise((r) => setTimeout(r, 20)); return id === 'gone' ? null : { id, status: 'active', p1_id: 'u1', p2_id: 'u2', n1: 'A', n2: 'B', mode: 'casual' }; }),
  settleDuel: vi.fn(), tazoById: vi.fn(),
}));
const db = vi.hoisted(() => ({ history: [] as { seq: number; player_id: string; face_up: number }[] }));
const simulation = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('../src/services/loadout', () => ({ ensureLoadouts: vi.fn(async () => [{ slammer: null, tower: [] }, { slammer: null, tower: [] }]) }));
vi.mock('../src/db', () => ({ pool: { query: vi.fn(async () => ({ rows: db.history })) } }));
vi.mock('../src/sim/simulate', () => ({
  InvalidInput: class InvalidInput extends Error {},
  simulate: (...args: unknown[]) => simulation.run(...args),
  TIMEOUT_INPUT: { x: 0, y: 0, tilt: 0, angle: 0, power: 0.15 },
  validateInput: (input: unknown) => input,
}));

import { DuelRoom, getRoom } from '../src/duel/room';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); simulation.run.mockReset(); });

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
  const sock = () => ({ emit: vi.fn(), join: vi.fn(), to: () => ({ emit: vi.fn() }), once: vi.fn(), leave: vi.fn(), disconnect: vi.fn() }) as any;
  it('unirse dos veces con el MISMO socket no lo desconecta (el bug echaba al propio jugador)', async () => {
    db.history = [];
    const r = (await getRoom(io, 'idem1')) as any, s = sock();
    expect(r.join('u1', s)).toBe(0); expect(r.join('u1', s)).toBe(0);
    expect(s.disconnect).not.toHaveBeenCalled();
    expect(s.once).toHaveBeenCalledTimes(1);   // y no acumula listeners de 'disconnect'
  });
  it('un socket NUEVO del mismo jugador reemplaza al anterior en la sala', async () => {
    db.history = [];
    const r = (await getRoom(io, 'idem2')) as any, a = sock(), b = sock();
    r.join('u1', a); r.join('u1', b);
    expect(a.leave).toHaveBeenCalledTimes(1); expect(b.disconnect).not.toHaveBeenCalled();
  });
});

describe('estado autoritativo de una jugada', () => {
  const socket = () => ({ leave: vi.fn(), join: vi.fn(), to: () => ({ emit: vi.fn() }), once: vi.fn(), emit: vi.fn(), disconnect: vi.fn() }) as any;
  const result = { seed: 9, dtMs: 1000 / 30, durationMs: 100, entities: [], faceUp: [false, false, false, false, false], faceUpCount: 0, events: [], tilt: 0 };
  const input = { x: 0, y: 0, tilt: 0, angle: 0, power: 0.5 };
  const room = (events: { name: string; payload: any }[]) => new DuelRoom(
    { to: () => ({ emit: (name: string, payload: any) => events.push({ name, payload }) }) } as any,
    { id: `state-${Math.random()}`, status: 'active', p1_id: 'u1', p2_id: 'u2', n1: 'A', n2: 'B', mode: 'casual' },
    () => {},
  );

  it('publica un único sorteo para los dos jugadores y el temporizador arranca al terminar', async () => {
    vi.useFakeTimers();
    const events: { name: string; payload: any }[] = [], r = room(events);
    r.join('u1', socket()); r.join('u2', socket());
    const first = await r.snapshot(0), second = await r.snapshot(1);
    expect(first.presentation).toEqual(second.presentation);
    expect(first.presentation?.side).toBe(first.turn);
    expect(first.turnDeadline).toBe(0);
    await r.onThrow('u1', 1, input);
    expect(simulation.run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(introMs - 1);
    expect(events.filter(e => e.name === 'duel:turn')).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(events.filter(e => e.name === 'duel:turn')).toHaveLength(1);
    expect((await r.snapshot(0)).turnDeadline - Date.now()).toBe(CFG.turn.timeoutMs);
  });

  it('bloquea tiros fuera de turno y durante resolución; habilita al siguiente solo tras el rearme', async () => {
    vi.useFakeTimers();
    const events: { name: string; payload: any }[] = [], r = room(events);
    r.join('u1', socket()); r.join('u2', socket());
    await vi.advanceTimersByTimeAsync(introMs);
    let finish!: (value: typeof result) => void;
    simulation.run.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));

    await r.onThrow('u2', 1, input as any);
    expect(simulation.run).not.toHaveBeenCalled();
    const first = r.onThrow('u1', 1, input as any);
    await r.onThrow('u1', 1, input as any);
    expect(events.filter((e) => e.name === 'duel:state').at(-1)?.payload.state).toBe('physics_resolving');
    finish(result); await first;
    expect((await r.snapshot(1)).actionState).toBe('turn_transition');
    await r.onThrow('u2', 2, input as any);
    expect(simulation.run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(resultTimeMs(result as any) - 1);
    expect(events.filter((e) => e.name === 'duel:turn')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1 + PVP_PRESENTATION.turnMs);
    expect(events.filter((e) => e.name === 'duel:turn')).toHaveLength(2);
    expect((await r.snapshot(1)).actionState).toBe('waiting_for_player');
  });

  it('el temporizador de acción no corre durante la transición y timeout genera una sola tirada autoritativa', async () => {
    vi.useFakeTimers();
    const events: { name: string; payload: any }[] = [], r = room(events);
    r.join('u1', socket()); r.join('u2', socket());
    simulation.run.mockResolvedValue(result);
    await vi.advanceTimersByTimeAsync(introMs + CFG.turn.timeoutMs);
    expect(events.filter((e) => e.name === 'duel:result')).toHaveLength(1);
    expect(events.find((e) => e.name === 'duel:result')?.payload.auto).toBe(true);
    expect(events.filter((e) => e.name === 'duel:turn')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(resultTimeMs(result as any) - 1);
    expect(events.filter((e) => e.name === 'duel:result')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1 + PVP_PRESENTATION.turnMs);
    expect(events.filter((e) => e.name === 'duel:turn')).toHaveLength(2);
  });

  it('envía la misma ventana de revelación a ambos lados incluso si el resultado se confirma tarde', async () => {
    vi.useFakeTimers();
    const events: { name: string; payload: any }[] = [], r = room(events);
    r.join('u1', socket()); r.join('u2', socket());
    await vi.advanceTimersByTimeAsync(introMs);
    simulation.run.mockImplementation(async (_seed, _input, publishFlight) => {
      publishFlight(result);
      await new Promise(resolve => setTimeout(resolve, 300));
      return result;
    });
    const throwStarted = Date.now();
    const pending = r.onThrow('u1', 1, input);
    await vi.advanceTimersByTimeAsync(300);
    await pending;
    const first = await r.snapshot(0), second = await r.snapshot(1);
    expect(first.result).toEqual(second.result);
    expect(first.result?.startedAt).toBe(throwStarted);
    expect(first.result?.revealAt).toBe(throwStarted + 300);
    expect(first.turnDeadline).toBe(0);
    await vi.advanceTimersByTimeAsync(resultTimeMs(result) - result.durationMs - 1);
    expect((await r.snapshot(1)).actionState).toBe('turn_transition');
    await vi.advanceTimersByTimeAsync(1 + PVP_PRESENTATION.turnMs);
    expect((await r.snapshot(1)).actionState).toBe('waiting_for_player');
  });

  it('no acepta tiros sin rival ni desde un socket reemplazado y reanuda la misma jugada', async () => {
    vi.useFakeTimers();
    const events: { name: string; payload: any }[] = [], r = room(events);
    const old = socket(), current = socket();
    r.join('u1', old);
    await r.onThrow('u1', 1, input, old);
    expect(simulation.run).not.toHaveBeenCalled();
    r.join('u2', socket()); r.join('u1', current);
    await vi.advanceTimersByTimeAsync(introMs);
    await r.onThrow('u1', 1, input, old);
    expect(simulation.run).not.toHaveBeenCalled();
    simulation.run.mockResolvedValue(result);
    await r.onThrow('u1', 1, input, current);
    const first = await r.snapshot(0);
    r.join('u2', socket());
    expect((await r.snapshot(1)).result).toEqual(first.result);
    expect(first.turnDeadline).toBe(0);
    expect(first.turn).toBe(0);
    await vi.advanceTimersByTimeAsync(resultTimeMs(result as any) + PVP_PRESENTATION.turnMs);
    const next = await r.snapshot(1);
    expect(next.turn).toBe(1);
    expect(next.result).toBeUndefined();
    await r.onThrow('u1', 1, input, current);
    expect(simulation.run).toHaveBeenCalledTimes(1);
    expect(events.filter(e => e.name === 'duel:result')).toHaveLength(1);
  });
});
