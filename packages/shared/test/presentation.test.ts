import { describe, expect, it } from 'vitest';
import { replayTimeMs, resultCelebration, resultTimeMs, scoreCountAt, scoreThrow, type SimResult } from '../src/index.js';

describe('PVP result timeline', () => {
  it.each([0, 1, 2, 3, 4, 5])('revela %i monedas después del reposo y antes de la transición', faceUpCount => {
    const sim: SimResult = {
      seed: 0, tilt: 0, dtMs: 1000 / 30, durationMs: 1700, entities: [],
      events: [{ type: 'impact', t: 600, strength: 0.9, x: 0, y: 1 }],
      faceUp: Array.from({ length: 5 }, (_, i) => i < faceUpCount), faceUpCount,
    };
    const rest = replayTimeMs(sim);
    const tier = resultCelebration(faceUpCount);
    expect(tier.points).toHaveLength(faceUpCount);
    expect(resultTimeMs(sim) - rest).toBe([400, 800, 1100, 1500, 1900, 2600][faceUpCount]);
    expect(scoreCountAt(sim, rest - 1)).toBe(-1);
    expect(scoreCountAt(sim, rest)).toBe(0);
    for (let i = 0; i < faceUpCount; i++) {
      const reveal = rest + tier.points[i]!;
      expect(scoreCountAt(sim, reveal - 1)).toBe(i);
      expect(scoreCountAt(sim, reveal + 1)).toBe(i + 1);
      expect(reveal).toBeLessThan(resultTimeMs(sim) - 300);
    }
    expect(tier.accentAt).toBeGreaterThanOrEqual(tier.points.at(-1) ?? 0);
    expect(tier.accentAt).toBeLessThan(tier.duration);
    expect(scoreCountAt(sim, resultTimeMs(sim))).toBe(faceUpCount);
    expect(scoreThrow(faceUpCount)).toBe(faceUpCount === 5 ? 7 : faceUpCount);
  });
});
