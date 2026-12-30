import type { Rarity } from './rarity.js';

/**
 * Tirada estilo billar, en 3 pasos. Rangos autoritativos (el server clampa/rechaza):
 *  1) x,y   -1..1: desde dónde lanzar, dentro de la zona de lanzamiento (ver LAUNCH);
 *  2) tilt   0..1: 0 = golpea con la base (plano), 1 = de canto (borde), en medio = inclinado;
 *  3) angle  rad, dirección absoluta (0 = derecho hacia la torre, + = hacia la derecha) y power 0..1.
 */
export interface ReleasePose { lift: number; pitch: number; roll: number }
export interface ThrowInput { x: number; y: number; tilt: number; angle: number; power: number; release?: ReleasePose }
export const INPUT_LIMITS = { minPower: 0.15, maxPower: 1, maxAngle: 1.4 } as const;
/** Lo que el tirador está armando: el rival lo ve en vivo durante el turno (sin efecto en el juego). */
export interface ThrowPreview { x: number; y: number; tilt: number; angle: number | null }

export interface Keyframe { t: number /* ms */; x: number; y: number; z: number; flip: number /* rad */; pitch?: number /* rad */; roll?: number /* rad */; qx?: number; qy?: number; qz?: number; qw?: number }
export interface SimEvent { t: number; type: 'impact' | 'land' | 'clink'; strength: number; x: number; y: number; z?: number; contact?: { x: number; y: number; z: number } }
export interface SimResult {
  seed: number; dtMs: number; durationMs: number;
  entities: { id: string; frames: Keyframe[] }[];
  faceUp: boolean[]; faceUpCount: number; events: SimEvent[];
  tilt: number; // inclinación con la que se lanzó (para dibujar el tazo igual en ambos clientes)
}

/** Info extra del personaje (viene del dataset importado; puede faltar en tazos de muestra). */
export interface TazoMeta { kanji?: string; favorites?: number; about?: string; appearances?: string[]; url?: string }
export interface TazoView { id: string; defId: string; name: string; rarity: Rarity; imageUrl: string; series?: string; meta?: TazoMeta }

// ---- Cliente -> Servidor ----
export interface ClientToServer {
  'casual:queue': () => void;
  'casual:leave': () => void;
  'lobby:watch': () => void;
  'duel:confirm': (p: { duelId: string }) => void;
  'duel:decline': (p: { duelId: string }) => void;
  'duel:join': (p: { duelId: string }, ack: (r: { ok: boolean; snapshot?: DuelSnapshot; error?: string }) => void) => void;
  'duel:throw': (p: { duelId: string; seq: number; input: ThrowInput }) => void;
  'duel:preview': (p: { duelId: string; seq: number; preview: ThrowPreview }) => void;
}

// ---- Servidor -> Cliente ----
export interface DuelSnapshot {
  duelId: string; mode: 'casual' | 'bet'; you: 0 | 1; names: [string, string]; avatars: [string | null, string | null]; presentation?: DuelPresentation;
  tazos: [TazoView | null, TazoView | null];                  // tazos en juego en una apuesta
  slammers: [TazoView | null, TazoView | null];               // tazo principal de cada jugador (con el que golpea)
  towers: [(TazoView | null)[], (TazoView | null)[]];         // torre de 5 de cada jugador (la que golpea el rival)
  towerFrames?: [string | null, string | null];
  scores: [number, number]; turn: 0 | 1; phase: 'normal' | 'tiebreak'; turnDeadline: number; seq: number; actionState: DuelActionState; serverNow: number; result?: DuelResult;
}
/** Estado autoritativo del turno; la puntería/arrastre permanece local al cliente. */
export interface DuelPresentation {
  duelId: string; kind: 'intro' | 'turn'; side: 0 | 1; seq: number;
  startedAt: number; endsAt: number; serverNow: number;
}
export type DuelActionState = 'waiting_for_players' | 'presentation' | 'waiting_for_player' | 'physics_resolving' | 'result_calculation' | 'turn_transition' | 'match_finished';
export interface DuelFlight {
  duelId: string; seq: number; startedAt: number; flight: Pick<SimResult, 'entities' | 'events' | 'durationMs' | 'tilt' | 'dtMs'>;
}
export interface DuelResult { duelId: string; startedAt: number; revealAt?: number; seq: number; side: 0 | 1; points: number; previousScores: [number, number]; scores: [number, number]; sim: SimResult; auto: boolean; tiebreakRepeated: boolean }
export interface ServerToClient {
  'bets:update': (p: { open: BetCard[] }) => void;
  'duel:pending': (p: { duelId: string; mode: 'casual' | 'bet'; deadline: number; opponent: { name: string; trophies: number }; yours: TazoView | null; theirs: TazoView | null }) => void;
  'duel:cancelled': (p: { duelId: string; reason: string }) => void;
  'duel:room': (p: { duelId: string }) => void;
  'duel:presentation': (p: DuelPresentation) => void;
  'duel:turn': (p: { duelId: string; serverNow: number; scores: [number, number]; seq: number; turn: 0 | 1; deadline: number; phase: 'normal' | 'tiebreak' }) => void;
  'duel:state': (p: { duelId: string; state: DuelActionState; seq: number; turn: 0 | 1; deadline: number }) => void;
  'duel:flight': (p: DuelFlight) => void;
  'duel:result': (p: DuelResult) => void;
  'duel:end': (p: { duelId: string; seq: number; winner: 0 | 1; reason: 'score' | 'forfeit' | 'disconnect' | 'timeout'; scores: [number, number] }) => void;
  'duel:preview': (p: ThrowPreview & { duelId: string; seq: number }) => void;
  'duel:replaced': (p: { duelId: string }) => void;
  'duel:opponent': (p: { duelId: string; connected: boolean; graceUntil?: number }) => void;
  'error:msg': (p: { code: string; message: string }) => void;
}

export interface BetCard {
  id: string; owner: { id: string; name: string; avatar: string | null; goldTrophies: number };
  tazo: TazoView; expiresAt: number;
}
