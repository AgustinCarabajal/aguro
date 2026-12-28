import type { Server, Socket } from 'socket.io';
import { CFG, INPUT_LIMITS, applyThrow, createMatch, forfeit, type DuelSnapshot, type MatchState, type Side, type SimResult, type ThrowInput, type ThrowPreview } from '@aguro/shared';
import { pool } from '../db.js';
import { settleDuel, tazoById, duelParticipants } from '../services/duels.js';
import { ensureLoadouts } from '../services/loadout.js';
import { secureSeed } from '../services/common.js';
import { InvalidInput, simulate, TIMEOUT_INPUT, validateInput } from '../sim/simulate.js';

// Se guarda la PROMESA, no la sala: si dos jugadores entran a la vez (el caso normal) ambos esperan a la misma creación.
// Con `await` entre el get y el set se creaban dos salas, cada una con un solo jugador, otro primer turno al azar y sin timer.
interface ThrowRow { seq: number; player_id: string; face_up: number }
const rooms = new Map<string, Promise<DuelRoom | null>>();
export function getRoom(io: Server, duelId: string): Promise<DuelRoom | null> {
  let p = rooms.get(duelId);
  if (!p) {
    p = (async () => {
      const row = await duelParticipants(duelId);
      if (!row || row.status !== 'active') return null;
      // Las salas viven en memoria: tras un reinicio hay que reconstruir el estado desde las tiradas ya guardadas.
      const history = (await pool.query('SELECT seq, player_id, face_up FROM duel_throws WHERE duel_id=$1 ORDER BY seq', [duelId])).rows as ThrowRow[];
      return new DuelRoom(io, row, () => rooms.delete(duelId), history);
    })();
    rooms.set(duelId, p);
    void p.then((r) => { if (!r && rooms.get(duelId) === p) rooms.delete(duelId); }, () => { if (rooms.get(duelId) === p) rooms.delete(duelId); }); // no cachear fallos
  }
  return p;
}

/**
 * Sala autoritativa. Todo lo que decide el resultado (seed, física, puntaje, turnos, timers) ocurre aquí;
 * el cliente solo envía el input de cada tirada y reproduce los keyframes que recibe.
 */
export class DuelRoom {
  private state: MatchState;
  private seq = 0;
  private sockets: [Socket | null, Socket | null] = [null, null];
  private timer?: NodeJS.Timeout;
  private grace: [NodeJS.Timeout | undefined, NodeJS.Timeout | undefined] = [undefined, undefined];
  private timeouts: [number, number] = [0, 0];
  private deadline = 0;
  private busy = false;
  private ended = false;
  private players: [string, string];

  constructor(private io: Server, private row: any, private dispose: () => void, history: ThrowRow[] = []) {
    this.players = [row.p1_id, row.p2_id];
    const sideOf = (id: string) => this.players.indexOf(id) as Side;
    // quién abrió se deduce de la primera tirada guardada; si no hubo ninguna, se sortea
    this.state = createMatch(history.length ? sideOf(history[0]!.player_id) : Math.random() < 0.5 ? 0 : 1);
    for (const h of history) {
      try { this.state = applyThrow(this.state, sideOf(h.player_id), h.face_up).state; }
      catch (e) { console.error('[duel] no se pudo reproducir la tirada', this.row.id, h.seq, e); break; }
    }
    this.seq = history.length; // el próximo INSERT usa seq+1: sin esto chocaba con la clave primaria (duel_id, seq)
    if (history.length) console.warn('[duel] sala restaurada desde la base', { duel: this.row.id, tiradas: history.length, marcador: this.state.scores });
    if (this.state.winner !== null) queueMicrotask(() => void this.finish(this.state.winner as Side, 'score').catch((e) => console.error('[duel] finish', e)));
  }
  private emit = <E extends string>(ev: E, payload: unknown) => this.io.to(`duel:${this.row.id}`).emit(ev, payload);

  async snapshot(you: Side): Promise<DuelSnapshot> {
    const [l1, l2] = await ensureLoadouts(this.row.id);
    return {
      duelId: this.row.id, mode: this.row.mode, you, names: [this.row.n1, this.row.n2],
      tazos: [await tazoById(this.row.p1_tazo_id), await tazoById(this.row.p2_tazo_id)],
      slammers: [l1.slammer, l2.slammer], towers: [l1.tower, l2.tower],
      scores: this.state.scores, turn: this.state.turn, phase: this.state.phase, turnDeadline: this.deadline, seq: this.seq,
    };
  }

  /** Reconexión idempotente: reemplaza el socket anterior, cancela la gracia y manda snapshot. */
  join(userId: string, socket: Socket): Side | null {
    const side = this.players.indexOf(userId) as -1 | Side;
    if (side === -1 || this.ended) return null;
    const prev = this.sockets[side];
    // Un mismo socket puede unirse más de una vez (StrictMode, o el `join()` explícito + el handler de 'connect'): es idempotente.
    // Antes se desconectaba "al socket anterior" aunque fuera el mismo, y el servidor echaba al propio jugador.
    if (prev && prev !== socket) prev.disconnect(true);
    this.sockets[side] = socket;
    socket.join(`duel:${this.row.id}`);
    clearTimeout(this.grace[side]); this.grace[side] = undefined;
    socket.to(`duel:${this.row.id}`).emit('duel:opponent', { connected: true });
    if (prev !== socket) socket.once('disconnect', () => this.onDisconnect(side, socket));
    if (this.sockets[0] && this.sockets[1] && !this.timer && !this.ended) this.startTurn(0);
    return side;
  }

  private onDisconnect(side: Side, socket: Socket) {
    if (this.sockets[side] !== socket || this.ended) return;
    this.sockets[side] = null;
    const graceUntil = Date.now() + CFG.turn.reconnectGraceMs;
    this.io.to(`duel:${this.row.id}`).emit('duel:opponent', { connected: false, graceUntil });
    this.grace[side] = setTimeout(() => this.finish(forfeit(this.state, side).winner as Side, 'disconnect'), CFG.turn.reconnectGraceMs);
  }

  private startTurn(extraMs: number) {
    clearTimeout(this.timer);
    this.deadline = Date.now() + extraMs + CFG.turn.timeoutMs;
    this.emit('duel:turn', { seq: this.seq + 1, turn: this.state.turn, deadline: this.deadline, phase: this.state.phase });
    this.timer = setTimeout(() => void this.onTimeout().catch((e) => this.fail('timeout', e)), extraMs + CFG.turn.timeoutMs);
  }

  /** Un fallo en una sala (p.ej. base caída) se registra y reabre el turno; nunca debe tumbar el proceso con las demás salas. */
  fail(where: string, e: unknown) {
    console.error(`[duel ${this.row.id}] error en ${where}`, e);
    this.busy = false;
    if (!this.ended) this.startTurn(0);
  }

  private async onTimeout() {
    if (this.ended || this.busy) return;
    const side = this.state.turn;
    if (++this.timeouts[side] >= CFG.turn.maxConsecutiveTimeouts) return this.finish(forfeit(this.state, side).winner as Side, 'timeout');
    await this.resolve(side, TIMEOUT_INPUT, true);
  }

  /**
   * El tirador manda lo que está armando (posición, inclinación, dirección) y el servidor se lo retransmite al rival.
   * Es solo visual: se acepta únicamente del jugador al que le toca, se sanea y se limita la frecuencia.
   */
  private lastPreview = 0;
  onPreview(userId: string, raw: ThrowPreview) {
    const side = this.players.indexOf(userId) as -1 | Side;
    if (side === -1 || this.ended || this.busy || side !== this.state.turn) return;
    const now = Date.now(); if (now - this.lastPreview < 40) return; this.lastPreview = now;
    const n = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);
    const x = n(raw?.x, -1, 1), y = n(raw?.y, -1, 1), tilt = n(raw?.tilt, 0, 1);
    if (x === null || y === null || tilt === null) return;
    const angle = raw.angle === null ? null : n(raw.angle, -INPUT_LIMITS.maxAngle, INPUT_LIMITS.maxAngle);
    this.sockets[side === 0 ? 1 : 0]?.emit('duel:preview', { x, y, tilt, angle });
  }

  async onThrow(userId: string, seq: number, raw: ThrowInput) {
    const side = this.players.indexOf(userId) as -1 | Side;
    if (side === -1 || this.ended || this.busy) return;
    if (side !== this.state.turn || seq !== this.seq + 1) {
      console.warn('[duel:throw rechazada]', { duel: this.row.id, side, turnDelServer: this.state.turn, seqRecibido: seq, seqEsperado: this.seq + 1 });
      return this.sockets[side]?.emit('error:msg', { code: 'bad_turn', message: 'No es tu turno' });
    }
    let input: ThrowInput;
    try { input = validateInput(raw); } catch (e) {
      if (e instanceof InvalidInput) return this.sockets[side]?.emit('error:msg', { code: 'bad_input', message: 'Tirada inválida' });
      throw e;
    }
    this.timeouts[side] = 0;
    try { await this.resolve(side, input, false); } catch (e) { this.fail('throw', e); }
  }

  private async resolve(side: Side, input: ThrowInput, auto: boolean) {
    this.busy = true; clearTimeout(this.timer);
    try {
      const seed = secureSeed();
      const sim: SimResult = simulate(seed, input);
      const out = applyThrow(this.state, side, sim.faceUpCount), nextSeq = this.seq + 1;
      await pool.query(
        `INSERT INTO duel_throws(duel_id,seq,player_id,seed,input,auto,face_up,points) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [this.row.id, nextSeq, this.players[side], seed, input, auto, sim.faceUpCount, out.points]);
      this.state = out.state; this.seq = nextSeq; // el estado en memoria solo avanza si la tirada quedó guardada
      this.emit('duel:result', { seq: this.seq, side, points: out.points, scores: this.state.scores, sim, auto, tiebreakRepeated: out.tiebreakRepeated });
      if (this.state.winner !== null) return await this.finish(this.state.winner, 'score', sim.durationMs + 1200);
      this.startTurn(sim.durationMs + 800); // el timer del siguiente turno arranca tras la animación
    } finally { this.busy = false; }
  }

  private async finish(winner: Side, reason: 'score' | 'forfeit' | 'disconnect' | 'timeout', delayMs = 0) {
    if (this.ended) return;
    this.ended = true; clearTimeout(this.timer); this.grace.forEach(clearTimeout);
    this.state = { ...this.state, winner };
    try {
      await settleDuel({ duelId: this.row.id, winner, reason, scores: this.state.scores, throws: this.state.throws });
    } catch (e) { console.error('settle failed', this.row.id, e); } // el estado 'active' permite reintento por job de reconciliación
    setTimeout(() => {
      this.emit('duel:end', { winner, reason, scores: this.state.scores });
      this.dispose();
    }, delayMs);
  }
}
