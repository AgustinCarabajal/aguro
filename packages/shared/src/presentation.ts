import type { SimResult } from './protocol.js';

export const PVP_PRESENTATION = {
  versusMs: 2200,
  tossMs: 2900,
  turnMs: 750,
  pointMs: 300,
  firstPointMs: 180,
  resultMs: [500, 850, 1150, 1750, 2200, 2850],
} as const;

export function replayTimeMs(sim: SimResult) {
  return sim.durationMs;
}

export function resultTimeMs(sim: SimResult) {
  return replayTimeMs(sim) + (PVP_PRESENTATION.resultMs[sim.faceUpCount] ?? 500);
}
/** An elapsed time from the server's result timestamp; -1 means the coins are still moving. */
export function scoreCountAt(sim: SimResult, elapsed: number) {
  const sinceRest = elapsed - replayTimeMs(sim);
  if (sinceRest < 0) return -1;
  const count = 1 + Math.floor((sinceRest - PVP_PRESENTATION.firstPointMs) / PVP_PRESENTATION.pointMs);
  return Math.min(sim.faceUpCount, Math.max(0, count));
}
