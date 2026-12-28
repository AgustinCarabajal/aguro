import { describe, it, expect } from 'vitest';
import { refill, betEligibility, pairCheck, pairRecord, packCap, msToNextPack } from '../src/economy';
import { rollPack, rollLegendaryPack, RARITIES, type TazoDef } from '../src/rarity';

const M = 60_000;
describe('refill', () => {
  it('+1 cada 10 min, conserva el resto del intervalo', () => {
    const r = refill({ packs: 0, anchor: 0 }, 25 * M, 10);
    expect(r).toEqual({ packs: 2, anchor: 20 * M });
    expect(msToNextPack(r, 25 * M, 10)).toBe(5 * M);
  });
  it('respeta el tope y no acumula crédito oculto', () => {
    expect(refill({ packs: 9, anchor: 0 }, 600 * M, 10)).toEqual({ packs: 10, anchor: 600 * M });
    expect(refill({ packs: 10, anchor: 0 }, 600 * M, 10)).toEqual({ packs: 10, anchor: 600 * M });
  });
  it('tope por tier y nunca quita sobres si el tope baja', () => {
    expect([packCap('free'), packCap('pass'), packCap('pass_plus')]).toEqual([10, 15, 20]);
    expect(refill({ packs: 18, anchor: 0 }, 99 * M, 10).packs).toBe(18);
  });
  it('reloj hacia atrás no rompe nada', () => { expect(refill({ packs: 1, anchor: 100 }, 50, 10)).toEqual({ packs: 1, anchor: 100 }); });
});

describe('apuestas', () => {
  it('requiere 10 casuales y respeta límite diario + bonus de ads', () => {
    expect(betEligibility({ casualCompleted: 9, usedToday: 0, bonusToday: 0 })).toBe('needs_casual');
    expect(betEligibility({ casualCompleted: 10, usedToday: 10, bonusToday: 0 })).toBe('daily_limit');
    expect(betEligibility({ casualCompleted: 10, usedToday: 10, bonusToday: 1 })).toBeNull();
  });
});

describe('revancha', () => {
  it('1 duelo + 1 revancha, luego cooldown, luego ventana nueva', () => {
    const t0 = 1_000_000;
    let s = { windowDuels: 0, cooldownUntil: null as number | null };
    expect(pairCheck(s, t0).allowed).toBe(true);
    s = pairRecord(s, t0, 12); expect(pairCheck(s, t0).allowed).toBe(true);
    s = pairRecord(s, t0, 12);
    const c = pairCheck(s, t0 + 1); expect(c.allowed).toBe(false); expect(c.retryAt).toBe(t0 + 12 * 3_600_000);
    expect(pairCheck(s, t0 + 12 * 3_600_000).allowed).toBe(true);
  });
});

describe('rollPack', () => {
  const defs: TazoDef[] = RARITIES.flatMap((r) => [{ id: r + '1', rarity: r, weight: 1 }, { id: r + '2', rarity: r, weight: 3 }]);
  it('entrega 5 y es determinista con el mismo rng', () => {
    const mk = () => { let i = 0; return () => ((i++ * 0.37) % 1); };
    expect(rollPack(defs, mk()).map((d) => d.id)).toEqual(rollPack(defs, mk()).map((d) => d.id));
    expect(rollPack(defs, mk())).toHaveLength(5);
  });
  it('distribución aproximada a los pesos', () => {
    let s = 12345; const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const n = 20000; const c: Record<string, number> = {};
    for (const d of rollPack(defs, rng, n)) c[d.rarity] = (c[d.rarity] ?? 0) + 1;
    expect(c.common! / n).toBeGreaterThan(0.55); expect(c.common! / n).toBeLessThan(0.61);
    expect(c.mythic! / n).toBeLessThan(0.006);
  });
});

describe('rollLegendaryPack', () => {
  const defs: TazoDef[] = RARITIES.flatMap((r) => [{ id: r + '1', rarity: r, weight: 1 }, { id: r + '2', rarity: r, weight: 3 }]);
  it('siempre trae al menos un legendario o mítico y tiene 5 tazos', () => {
    let s = 777; const rng = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    for (let i = 0; i < 3000; i++) {
      const p = rollLegendaryPack(defs, rng);
      expect(p).toHaveLength(5);
      expect(p.some((d) => d.rarity === 'legendary' || d.rarity === 'mythic')).toBe(true);
    }
  });
  it('falla claro si el catálogo no tiene legendarios', () => {
    expect(() => rollLegendaryPack(defs.filter((d) => d.rarity === 'common'), () => 0.5)).toThrow(/legendarios/);
  });
});
