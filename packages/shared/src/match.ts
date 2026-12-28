import { CFG } from './config.js';

export type Side = 0 | 1;
export const other = (s: Side): Side => (s === 0 ? 1 : 0);

/** 1–4 tazos boca arriba = +1 c/u; 5 = +7 (regla fija). */
export function scoreThrow(faceUp: number): number {
  if (!Number.isInteger(faceUp) || faceUp < 0 || faceUp > CFG.match.towerSize) throw new RangeError(`faceUp inválido: ${faceUp}`);
  return faceUp === CFG.match.towerSize ? CFG.match.fullTowerPoints : faceUp;
}

export interface MatchState {
  scores: [number, number];
  turn: Side;
  phase: 'normal' | 'tiebreak';
  /** Ronda de desempate: quién tira primero y sus puntos (null hasta que tire). */
  tb: { first: Side; firstPoints: number | null } | null;
  winner: Side | null;
  throws: number;
}
export interface ThrowOutcome { state: MatchState; points: number; tiebreakRepeated: boolean }

export const createMatch = (first: Side = 0): MatchState =>
  ({ scores: [0, 0], turn: first, phase: 'normal', tb: null, winner: null, throws: 0 });

/**
 * Regla de fin: se evalúa tras CADA tirada (el primero en llegar a 15 gana).
 * Excepción 14-14: ronda de desempate (una tirada cada uno, gana el mayor puntaje de tirada,
 * los puntos del desempate NO suman al marcador; empate -> se repite).
 */
export function applyThrow(prev: MatchState, side: Side, faceUp: number): ThrowOutcome {
  if (prev.winner !== null) throw new Error('match finished');
  if (side !== prev.turn) throw new Error('not your turn');
  const points = scoreThrow(faceUp);
  const s: MatchState = { ...prev, scores: [...prev.scores] as [number, number], throws: prev.throws + 1 };

  if (s.phase === 'tiebreak') {
    const tb = s.tb!;
    if (tb.firstPoints === null) { s.tb = { ...tb, firstPoints: points }; s.turn = other(side); return { state: s, points, tiebreakRepeated: false }; }
    if (points === tb.firstPoints) { // empate: otra ronda, alterna quién abre
      const first = other(tb.first);
      s.tb = { first, firstPoints: null }; s.turn = first;
      return { state: s, points, tiebreakRepeated: true };
    }
    s.winner = points > tb.firstPoints ? side : tb.first;
    return { state: s, points, tiebreakRepeated: false };
  }

  s.scores[side] += points;
  const { winScore, tiebreakAt } = CFG.match;
  if (s.scores[0] === tiebreakAt && s.scores[1] === tiebreakAt) {
    const first = other(side);
    s.phase = 'tiebreak'; s.tb = { first, firstPoints: null }; s.turn = first;
  } else if (s.scores[side] >= winScore) {
    s.winner = side;
  } else s.turn = other(side);
  return { state: s, points, tiebreakRepeated: false };
}

export const forfeit = (s: MatchState, loser: Side): MatchState => ({ ...s, winner: other(loser) });
