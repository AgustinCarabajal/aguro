import { describe, it, expect } from 'vitest';
import { INPUT_LIMITS, slammerPath, pathImpact, launchPoint } from '@aguro/shared';
import { MAX_PULL, MIN_PULL, aimFromPull, tiltName } from '../src/arena/aim';

describe('aimFromPull (tirar hacia atrás, como un taco)', () => {
  it('tirón muy corto = cancelar (null)', () => {
    expect(aimFromPull(0, 0)).toBeNull(); expect(aimFromPull(MIN_PULL - 1, 0)).toBeNull(); expect(aimFromPull(NaN, 5)).toBeNull();
  });
  it('tirar recto hacia arriba (atrás) dispara recto hacia la torre (ángulo 0)', () => {
    const a = aimFromPull(0, -80)!; expect(a.angle).toBeCloseTo(0, 6);
  });
  it('tirar hacia atrás-izquierda dispara hacia la derecha y viceversa', () => {
    expect(aimFromPull(-40, -80)!.angle).toBeGreaterThan(0); expect(aimFromPull(40, -80)!.angle).toBeLessThan(0);
  });
  it('la potencia crece con el largo del tirón y se acota', () => {
    const p = (len: number) => aimFromPull(0, -len)!.power;
    expect(p(MIN_PULL)).toBeCloseTo(INPUT_LIMITS.minPower, 6);
    expect(p(60)).toBeLessThan(p(100)); expect(p(MAX_PULL)).toBeCloseTo(INPUT_LIMITS.maxPower, 6); expect(p(MAX_PULL * 3)).toBeCloseTo(INPUT_LIMITS.maxPower, 6);
  });
  it('el ángulo se acota a ±maxAngle', () => {
    expect(aimFromPull(-100, 100)!.angle).toBeCloseTo(INPUT_LIMITS.maxAngle, 6); // tirar hacia abajo-izq = apuntar "hacia atrás": se acota
  });
  it('un tirón recto y largo desde el centro pega en la torre', () => {
    const lp = launchPoint(0, 0), a = aimFromPull(0, -MAX_PULL)!;
    expect(pathImpact(slammerPath(lp.x, lp.y, a.angle, a.power))).not.toBeNull();
  });
});
describe('tiltName', () => { it('nombra los extremos', () => { expect(tiltName(0)).toBe('De base'); expect(tiltName(0.5)).toBe('Inclinado'); expect(tiltName(1)).toBe('De canto'); }); });
