import { describe, expect, it } from 'vitest';
import { replayTimeMs, resultTimeMs, scoreCountAt, scoreThrow, type SimResult } from '../src/index.js';

describe('PVP result timeline', () => {
  it.each([0, 1, 2, 3, 4, 5])('revela %i monedas después del reposo y antes de la transición', faceUpCount => {
    const sim: SimResult = {
      seed: 0, tilt: 0, dtMs: 1000 / 30, durationMs: 1700, entities: [],
      events: [{ type: 'impact', t: 600, strength: 0.9, x: 0, y: 1 }],
      faceUp: Array.from({ length: 5 }, (_, i) => i < faceUpCount), faceUpCount,
    };
    const rest = replayTimeMs(sim);
    expect(scoreCountAt(sim, rest - 1)).toBe(-1);
    expect(scoreCountAt(sim, rest)).toBe(0);
    for (let i = 0; i < faceUpCount; i++) {
      const reveal = rest + 180 + i * 300;
      expect(scoreCountAt(sim, reveal - 1)).toBe(i);
      expect(scoreCountAt(sim, reveal + 1)).toBe(i + 1);
      expect(reveal).toBeLessThan(resultTimeMs(sim) - 300);
    }
    expect(scoreCountAt(sim, resultTimeMs(sim))).toBe(faceUpCount);
    expect(scoreThrow(faceUpCount)).toBe(faceUpCount === 5 ? 7 : faceUpCount);
  });
});
