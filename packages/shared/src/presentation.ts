import type { SimResult } from './protocol.js';

export const PVP_PRESENTATION = {
  versusMs: 2200,
  tossMs: 2900,
  turnMs: 750,
} as const;

export const RESULT_CELEBRATIONS = [
  { duration: 400, points: [], lift: 0, accentAt: 0, label: 'Sin puntos', rings: 0, stars: 0, zoom: 1, chime: [] },
  { duration: 800, points: [230], lift: 230, accentAt: 240, label: '+1', rings: 0, stars: 1, zoom: 1, chime: [] },
  { duration: 1100, points: [230, 490], lift: 225, accentAt: 500, label: '+2', rings: 1, stars: 2, zoom: 1, chime: [] },
  { duration: 1500, points: [225, 460, 695], lift: 220, accentAt: 735, label: 'NICE SHOT!', rings: 1, stars: 4, zoom: 1.024, chime: [659.25, 880] },
  { duration: 1900, points: [215, 425, 635, 845], lift: 210, accentAt: 900, label: 'EXCELLENT!', rings: 2, stars: 6, zoom: 1.044, chime: [659.25, 880, 1108.73] },
  { duration: 2600, points: [190, 351, 512, 673, 834], lift: 188, accentAt: 1080, label: 'SMASH!', rings: 3, stars: 8, zoom: 1.066, chime: [523.25, 659.25, 783.99, 1046.5] },
] as const;

export const resultCelebration = (faceUpCount: number) => RESULT_CELEBRATIONS[faceUpCount] ?? RESULT_CELEBRATIONS[0];

export function replayTimeMs(sim: SimResult) {
  return sim.durationMs;
}

export function resultTimeMs(sim: SimResult) {
  return replayTimeMs(sim) + resultCelebration(sim.faceUpCount).duration;
}
/** An elapsed time from the server's result timestamp; -1 means the coins are still moving. */
export function scoreCountAt(sim: SimResult, elapsed: number) {
  const sinceRest = elapsed - replayTimeMs(sim);
  if (sinceRest < 0) return -1;
  let count = 0;
  for (const point of resultCelebration(sim.faceUpCount).points) {
    if (point > sinceRest) break;
    count++;
  }
  return count;
}
