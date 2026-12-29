import { describe, it, expect } from 'vitest';
import { ARENA, INPUT_LIMITS, slammerPath, pathImpact, launchPoint, projectArena as toScreen } from '@aguro/shared';
import { MAX_PULL, MIN_PULL, aimAtPoint, tiltName } from '../src/arena/aim';

describe('aimAtPoint (el tazo viaja hacia el puntero)', () => {
  const from = { x: 370, y: 300 };
  it('arrastre muy corto = cancelar (null)', () => {
    expect(aimAtPoint(from, { x: 370, y: 500 }, 0, 0)).toBeNull(); expect(aimAtPoint(from, { x: 370, y: 500 }, MIN_PULL - 1, 0)).toBeNull(); expect(aimAtPoint(from, { x: 370, y: 500 }, NaN, 5)).toBeNull();
  });
  it('puntero justo debajo del tazo (hacia la torre) = ángulo 0', () => {
    expect(aimAtPoint(from, { x: 370, y: 500 }, 0, 80)!.angle).toBeCloseTo(0, 6);
  });
  it('puntero a la derecha dispara hacia la derecha y a la izquierda hacia la izquierda', () => {
    expect(aimAtPoint(from, { x: 450, y: 500 }, 40, 80)!.angle).toBeGreaterThan(0); expect(aimAtPoint(from, { x: 290, y: 500 }, -40, 80)!.angle).toBeLessThan(0);
  });
  it('la potencia crece con el largo del arrastre y se acota', () => {
    const p = (len: number) => aimAtPoint(from, { x: 370, y: 500 }, 0, len)!.power;
    expect(p(MIN_PULL)).toBeCloseTo(INPUT_LIMITS.minPower, 6);
    expect(p(60)).toBeLessThan(p(100)); expect(p(MAX_PULL)).toBeCloseTo(INPUT_LIMITS.maxPower, 6); expect(p(MAX_PULL * 3)).toBeCloseTo(INPUT_LIMITS.maxPower, 6);
  });
  it('el ángulo se acota a ±maxAngle', () => {
    expect(aimAtPoint(from, { x: 5000, y: 310 }, 100, 100)!.angle).toBeCloseTo(INPUT_LIMITS.maxAngle, 6);
  });
  it('apuntar a la torre desde el centro pega en la torre', () => {
    const lp = launchPoint(0, 0), tower = toScreen(0, ARENA.cy, 0.5), a = aimAtPoint(toScreen(lp.x, lp.y, lp.z), tower, 0, MAX_PULL)!;
    expect(pathImpact(slammerPath(lp.x, lp.y, a.angle, a.power))).not.toBeNull();
  });
});
describe('tiltName', () => { it('nombra los extremos', () => { expect(tiltName(0)).toBe('De base'); expect(tiltName(0.5)).toBe('Inclinado'); expect(tiltName(1)).toBe('De canto'); }); });
