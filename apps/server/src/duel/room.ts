import { randomInt } from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import { CFG, INPUT_LIMITS, applyThrow, createMatch, resultTimeMs, PVP_PRESENTATION, type DuelFlight, type DuelPresentation, forfeit, type DuelActionState, type DuelResult, type DuelSnapshot, type MatchState, type Side, type SimResult, type ThrowInput, type ThrowPreview } from '@aguro/shared';
import { pool } from '../db.js';
import { settleDuel, tazoById, duelParticipants } from '../services/duels.js';
import { ensureLoadouts } from '../services/loadout.js';
import { secureSeed } from '../services/common.js';
import { InvalidInput, simulate, TIMEOUT_INPUT, validateInput } from '../sim/simulate.js';

// Se guarda la PROMESA, no la sala: si dos jugadores entran a la vez (el caso normal) ambos esperan a la misma creación.
// Con `await` entre el get y el set se creaban dos salas, cada una con un solo jugador, otro primer turno al azar y sin timer.
interface ThrowRow { seq: number; player_id: string; face_up: number; auto?: boolean }
const rooms = new Map<string, Promise<DuelRoom | null>>();
export function getRoom(io: Server, duelId: string): Promise<DuelRoom | null> {
  let p = rooms.get(duelId);
  if (!p) {
    p = (async () => {
      const row = await duelParticipants(duelId);
      if (!row || row.status !== 'active') return null;
      // Las salas viven en memoria: tras un reinicio hay que reconstruir el estado desde las tiradas ya guardadas.
      const history = (await pool.query('SELECT seq, player_id, face_up, auto FROM duel_throws WHERE duel_id=$1 ORDER BY seq', [duelId])).rows as ThrowRow[];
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
  private transitionTimer?: NodeJS.Timeout;
  private grace: [NodeJS.Timeout | undefined, NodeJS.Timeout | undefined] = [undefined, undefined];
  private timeouts: [number, number] = [0, 0];
  private deadline = 0;
  private busy = false;
  private ended = false;
  private started = false;
  private actionState: DuelActionState = 'waiting_for_players';
  private presentation?: DuelPresentation;
  private lastResult?: DuelResult;
  private previousScores?: MatchState['scores'];
  private players: [string, string];

  constructor(private io: Server, private row: any, private dispose: () => void, history: ThrowRow[] = []) {
    this.players = [row.p1_id, row.p2_id];
    const sideOf = (id: string) => this.players.indexOf(id) as Side;
    // quién abrió se deduce de la primera tirada guardada; si no hubo ninguna, se sortea
    this.state = createMatch(history.length ? sideOf(history[0]!.player_id) : randomInt(2) as Side);
    for (const h of history) {
      const side = sideOf(h.player_id);
      try {
        this.state = applyThrow(this.state, side, h.face_up).state;
        this.timeouts[side] = h.auto ? this.timeouts[side] + 1 : 0;
      }
      catch (e) { console.error('[duel] no se pudo reproducir la tirada', this.row.id, h.seq, e); break; }
    }
    this.seq = history.length; // el próximo INSERT usa seq+1: sin esto chocaba con la clave primaria (duel_id, seq)
    if (history.length) console.warn('[duel] sala restaurada desde la base', { duel: this.row.id, tiradas: history.length, marcador: this.state.scores });
    if (this.state.winner !== null) queueMicrotask(() => void this.finish(this.state.winner as Side, 'score').catch((e) => console.error('[duel] finish', e)));
  }
  private emit = <E extends string>(ev: E, payload: unknown) => this.io.to(`duel:${this.row.id}`).emit(ev, payload);

  async snapshot(you: Side): Promise<DuelSnapshot> {
    const [l1, l2] = await ensureLoadouts(this.row.id);
    const tazos: DuelSnapshot['tazos'] = [await tazoById(this.row.p1_tazo_id), await tazoById(this.row.p2_tazo_id)];
    const replay = this.actionState === 'turn_transition' ? this.lastResult : undefined;
    return {
      duelId: this.row.id, mode: this.row.mode, you, names: [this.row.n1, this.row.n2], avatars: [this.row.a1 ?? null, this.row.a2 ?? null],
      presentation: this.presentation,
      tazos,
      slammers: [l1.slammer, l2.slammer], towers: [l1.tower, l2.tower],
      towerFrames: [l1.frame ?? null, l2.frame ?? null],
      scores: this.previousScores ?? this.state.scores, turn: replay?.side ?? this.state.turn, phase: this.state.phase, turnDeadline: this.deadline, seq: this.seq,
      actionState: this.actionState, serverNow: Date.now(), result: replay,
    };
  }

  /** Reconexión idempotente: reemplaza el socket anterior, cancela la gracia y manda snapshot. */
  join(userId: string, socket: Socket): Side | null {
    const side = this.players.indexOf(userId) as -1 | Side;
    if (side === -1 || this.ended) return null;
    const prev = this.sockets[side];
    // Un mismo socket puede unirse más de una vez (StrictMode, o el `join()` explícito + el handler de 'connect'): es idempotente.
    // Antes se desconectaba "al socket anterior" aunque fuera el mismo, y el servidor echaba al propio jugador.
    if (prev && prev !== socket) {
      prev.emit('duel:replaced', { duelId: this.row.id });
      prev.leave(`duel:${this.row.id}`);
    }
    this.sockets[side] = socket;
    socket.join(`duel:${this.row.id}`);
    clearTimeout(this.grace[side]); this.grace[side] = undefined;
    socket.to(`duel:${this.row.id}`).emit('duel:opponent', { duelId: this.row.id, connected: true });
    if (prev !== socket) socket.once('disconnect', () => this.onDisconnect(side, socket));
    if (this.sockets[0] && this.sockets[1] && !this.started && !this.ended) this.present(this.seq === 0 ? 'intro' : 'turn');
    return side;
  }

  private onDisconnect(side: Side, socket: Socket) {
    if (this.sockets[side] !== socket || this.ended) return;
    this.sockets[side] = null;
    const graceUntil = Date.now() + CFG.turn.reconnectGraceMs;
    this.io.to(`duel:${this.row.id}`).emit('duel:opponent', { duelId: this.row.id, connected: false, graceUntil });
    const expire = () => {
      if (this.ended || this.sockets[side]) return;
      if (this.busy || this.transitionTimer) { this.grace[side] = setTimeout(expire, 250); return; }
      void this.finish(forfeit(this.state, side).winner as Side, 'disconnect');
    };
    this.grace[side] = setTimeout(expire, CFG.turn.reconnectGraceMs);
  }

  private present(kind: DuelPresentation['kind']) {
    if (this.ended) return;
    this.started = true;
    this.actionState = 'presentation';
    this.deadline = 0;
    this.lastResult = undefined;
    this.previousScores = undefined;
    const startedAt = Date.now();
    const duration = kind === 'intro' ? PVP_PRESENTATION.versusMs + PVP_PRESENTATION.tossMs : PVP_PRESENTATION.turnMs;
    this.presentation = { duelId: this.row.id, kind, side: this.state.turn, seq: this.seq + 1,
      startedAt, endsAt: startedAt + duration, serverNow: startedAt };
    this.emit('duel:presentation', this.presentation);
    this.transitionTimer = setTimeout(() => this.startTurn(), duration);
  }

  private startTurn() {
    if (this.ended) return;
    this.started = true;
    clearTimeout(this.timer);
    clearTimeout(this.transitionTimer); this.transitionTimer = undefined;
    this.presentation = undefined;
    this.lastResult = undefined; this.previousScores = undefined;
    this.busy = false; this.actionState = 'waiting_for_player';
    this.deadline = Date.now() + CFG.turn.timeoutMs;
    this.emit('duel:turn', { duelId: this.row.id, seq: this.seq + 1, turn: this.state.turn, deadline: this.deadline,
      serverNow: Date.now(), scores: this.state.scores, phase: this.state.phase });
    const deadline = this.deadline;
    this.timer = setTimeout(() => {
      if (deadline === this.deadline) void this.onTimeout().catch((e) => this.fail('timeout', e));
    }, CFG.turn.timeoutMs);
  }

  /** Un fallo en una sala (p.ej. base caída) se registra y reabre el turno; nunca debe tumbar el proceso con las demás salas. */
  fail(where: string, e: unknown) {
    console.error(`[duel ${this.row.id}] error en ${where}`, e);
    this.busy = false;
    if (!this.ended) this.startTurn();
  }

  private async onTimeout() {
    if (this.ended || this.busy || this.actionState !== 'waiting_for_player') return;
    const side = this.state.turn;
    if (this.timeouts[side] + 1 >= CFG.turn.maxConsecutiveTimeouts) return this.finish(forfeit(this.state, side).winner as Side, 'timeout');
    await this.resolve(side, TIMEOUT_INPUT, true);
  }

  /**
   * El tirador manda lo que está armando (posición, inclinación, dirección) y el servidor se lo retransmite al rival.
   * Es solo visual: se acepta únicamente del jugador al que le toca, se sanea y se limita la frecuencia.
   */
  private lastPreview = 0;
  onPreview(userId: string, raw: ThrowPreview, seq: number, socket: Socket) {
    const side = this.players.indexOf(userId) as -1 | Side;
    if (side === -1 || this.ended || this.busy || this.actionState !== 'waiting_for_player' || side !== this.state.turn || seq !== this.seq + 1 || socket !== this.sockets[side] || Date.now() >= this.deadline) return;
    const now = Date.now(); if (now - this.lastPreview < 40) return; this.lastPreview = now;
    const n = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : null);
    const x = n(raw?.x, -1, 1), y = n(raw?.y, -1, 1), tilt = n(raw?.tilt, 0, 1);
    if (x === null || y === null || tilt === null) return;
    const angle = raw.angle === null ? null : n(raw.angle, -INPUT_LIMITS.maxAngle, INPUT_LIMITS.maxAngle);
    this.sockets[side === 0 ? 1 : 0]?.emit('duel:preview', { duelId: this.row.id, seq, x, y, tilt, angle });
  }

  async onThrow(userId: string, seq: number, raw: ThrowInput, socket?: Socket) {
    const side = this.players.indexOf(userId) as -1 | Side;
    if (side === -1 || this.ended || !this.started || (socket && socket !== this.sockets[side])) return;
    if (this.busy || this.actionState !== 'waiting_for_player') return;
    if (side !== this.state.turn || seq !== this.seq + 1) {
      this.sockets[side]?.emit('duel:turn', { duelId: this.row.id, seq: this.seq + 1, turn: this.state.turn,
        deadline: this.deadline, serverNow: Date.now(), scores: this.state.scores, phase: this.state.phase });
      return;
    }
    if (Date.now() >= this.deadline) { await this.onTimeout().catch((e) => this.fail('timeout', e)); return; }
    let input: ThrowInput;
    try { input = validateInput(raw); } catch (e) {
      if (e instanceof InvalidInput) return this.sockets[side]?.emit('error:msg', { code: 'bad_input', message: 'Tirada inválida' });
      throw e;
    }
    try { await this.resolve(side, input, false); } catch (e) { this.fail('throw', e); }
  }

  private async resolve(side: Side, input: ThrowInput, auto: boolean) {
    this.busy = true; clearTimeout(this.timer); this.timer = undefined;
    this.actionState = 'physics_resolving'; this.deadline = 0;
    this.emit('duel:state', { duelId: this.row.id, state: this.actionState, seq: this.seq + 1, turn: side, deadline: 0 });
    try {
      const seed = secureSeed();
      let replayStartedAt = 0;
      const sim: SimResult = await simulate(seed, input, flight => {
        replayStartedAt ||= Date.now();
        const preview: DuelFlight = { duelId: this.row.id, seq: this.seq + 1, startedAt: replayStartedAt, flight };
        this.emit('duel:flight', preview);
      });
      this.actionState = 'result_calculation';
      this.emit('duel:state', { duelId: this.row.id, state: this.actionState, seq: this.seq + 1, turn: side, deadline: 0 });
      const out = applyThrow(this.state, side, sim.faceUpCount), nextSeq = this.seq + 1;
      await pool.query(
        `INSERT INTO duel_throws(duel_id,seq,player_id,seed,input,auto,face_up,points) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [this.row.id, nextSeq, this.players[side], seed, input, auto, sim.faceUpCount, out.points]);
      this.previousScores = this.state.scores;
      this.state = out.state; this.seq = nextSeq; // el estado en memoria solo avanza si la tirada quedó guardada
      this.timeouts[side] = auto ? this.timeouts[side] + 1 : 0;
      this.actionState = 'turn_transition';
      const confirmedAt = Date.now(), startedAt = replayStartedAt || confirmedAt;
      const revealAt = Math.max(confirmedAt, startedAt + sim.durationMs);
      this.lastResult = { duelId: this.row.id, startedAt, revealAt, seq: this.seq, side, points: out.points, previousScores: this.previousScores,
        scores: this.state.scores, sim, auto, tiebreakRepeated: out.tiebreakRepeated };
      this.emit('duel:result', this.lastResult);
      this.transitionTimer = setTimeout(() => {
        this.transitionTimer = undefined;
        if (this.ended || this.actionState !== 'turn_transition' || this.seq !== nextSeq) return;
        if (this.state.winner !== null) void this.finish(this.state.winner, 'score');
        else this.present('turn');
      }, Math.max(0, revealAt + resultTimeMs(sim) - sim.durationMs - Date.now()));
    } finally { this.busy = false; }
  }

  private async finish(winner: Side, reason: 'score' | 'forfeit' | 'disconnect' | 'timeout') {
    if (this.ended) return;
    this.ended = true; this.presentation = undefined; this.actionState = 'match_finished'; this.deadline = 0;
    clearTimeout(this.timer); clearTimeout(this.transitionTimer); this.transitionTimer = undefined; this.grace.forEach(clearTimeout);
    this.state = { ...this.state, winner };
    try {
      await settleDuel({ duelId: this.row.id, winner, reason, scores: this.state.scores, throws: this.state.throws });
    } catch (e) { console.error('settle failed', this.row.id, e); } // el estado 'active' permite reintento por job de reconciliación
    this.emit('duel:end', { duelId: this.row.id, seq: this.seq, winner, reason, scores: this.state.scores });
    this.dispose();
  }
}
