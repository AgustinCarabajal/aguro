import { describe, it, expect } from 'vitest';
import { APRON, ARENA, ARENA_CAMERA, COIN, isOnApron, towerHeight, angleToTower, launchPoint, pathImpact, slammerPath } from '@aguro/shared';
import { simulate, validateInput, InvalidInput } from '../src/sim/simulate';

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
type In = Parameters<typeof simulate>[1];
const run = (n: number, input: In) => Promise.all(Array.from({ length: n }, (_, i) => simulate(1000 + i, input)));
/** Tirada apuntada al centro de la torre desde (x,y). */
const aimed = (x: number, y: number, power: number, tilt = 0): In => { const p = launchPoint(x, y); return { x, y, tilt, angle: angleToTower(p.x, p.y, p.z), power }; };

describe('simulate', () => {
  const input = aimed(0, 0, 0.9);
  it('es determinista (misma seed+input => mismo resultado)', async () => {
    expect(await simulate(42, input)).toEqual(await simulate(42, input));
  });
  it('la semilla no altera el impulso ni agrega fuerzas aleatorias', async () => {
    const a = await simulate(1000, input), b = await simulate(1001, input);
    expect(a.entities).toEqual(b.entities);
    expect(a.faceUp).toEqual(b.faceUp);
  });
  it('mÃ¡s potencia aplica mayor desplazamiento e impulso', async () => {
    const high = await simulate(207, input), mid = await simulate(207, aimed(0, 0, 0.55));
    const travel = (r: Awaited<ReturnType<typeof simulate>>) => { const f = r.entities[0]!.frames.find((k) => k.t >= 100)!; const o = r.entities[0]!.frames[0]!; return o.z - f.z; };
    expect(travel(high)).toBeGreaterThan(travel(mid));
  });
  it('tirar muy desviado falla la torre (no hay impacto)', async () => {
    const rs = await run(3, { x: 1, y: 0, tilt: 1, angle: 0.03, power: 0.15 });
    expect(rs.every((r) => r.faceUpCount === 0 && !r.events.some((e) => e.type === 'impact'))).toBe(true);
  });
  it('un tiro suave centrado alcanza la parte superior de la pila', async () => {
    const shot = aimed(0, -1, 0.15);
    const result = await simulate(9, shot);
    const impact = result.events.find(e => e.type === 'impact');
    expect(impact?.contact?.z).toBeGreaterThan(towerHeight - COIN.thickness);
    expect(impact?.strength).toBeLessThan(0.5);
  });
  it('lanzar desde mÃ¡s cerca cambia la trayectoria fÃ­sica', async () => {
    const cerca = await simulate(150, aimed(0, 1, 0.4)), lejos = await simulate(150, aimed(0, -1, 0.4));
    expect(cerca.entities[0]!.frames[0]!.z).toBeLessThan(lejos.entities[0]!.frames[0]!.z);
    expect(cerca.entities[0]!.frames[0]!.y).toBe(lejos.entities[0]!.frames[0]!.y);
  });
  it('la posiciÃ³n elegida es el punto de partida del tazo', async () => {
    const r = await simulate(3, aimed(0.5, 0.25, 0.8)), p = launchPoint(0.5, 0.25), f = r.entities[0]!.frames[0]!;
    expect(f.x).toBeCloseTo(p.x, 2); expect(f.y).toBeCloseTo(p.y, 2);
  });
  it('desde distintas posiciones la guÃ­a apunta a una zona de impacto vÃ¡lida', () => {
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]] as const) {
      const p = launchPoint(x, y), path = slammerPath(p.x, p.y, angleToTower(p.x, p.y, p.z), 1, 2, 720, 0, undefined, p.z);
      expect(pathImpact(path), `${x},${y}`).not.toBeNull();
    }
  });
  it('inclinaciÃ³n: horizontal y vertical aportan orientaciÃ³n y giro distintos', async () => {
    const horizontal = await simulate(100, aimed(0, 0.3, 0.8, 0)), vertical = await simulate(100, aimed(0, 0.3, 0.8, 1)), middle = await simulate(1, aimed(0, 0, 0.9, 0.6));
    const h = horizontal.entities[0]!.frames[0]!;
    const elevation = Math.atan2(ARENA_CAMERA.distance * ARENA_CAMERA.tilt - h.z,
      ARENA.cy + Math.sqrt(1 - ARENA_CAMERA.tilt ** 2) * ARENA_CAMERA.distance - h.y);
    const faceToCamera = Math.sin(elevation + 2 * Math.atan2(h.qx!, h.qw!));
    expect(Math.acos(faceToCamera) * 180 / Math.PI).toBeCloseTo(74, 0);
    expect(Math.abs(vertical.entities[0]!.frames[0]!.qx ?? 0)).toBeGreaterThan(0.55);
    expect(middle.tilt).toBe(0.6);
  });

  it('keyframes: alineados, tiempos crecientes y monedas apoyadas al finalizar', async () => {
    const r = await simulate(7, input), n = r.entities[0]!.frames.length;
    for (const e of r.entities) {
      expect(e.frames).toHaveLength(n);
      e.frames.forEach((f, i) => { if (i) expect(f.t).toBeGreaterThan(e.frames[i - 1]!.t); expect(Number.isFinite(f.z)).toBe(true); });
    }
    for (const e of r.entities.slice(1)) {
      const final = e.frames.at(-1)!;
      expect(isOnApron(final.x, final.y) && final.z >= APRON.z + COIN.thickness / 2 - 0.02, `${e.id}: ${JSON.stringify(final)}`).toBe(true);
    }
    expect(r.durationMs).toBeLessThanOrEqual(30_000);
  });
  it('faceUp coincide con la normal final, no con la textura', async () => {
    const r = await simulate(9, input);
    r.entities.slice(1).forEach((e, i) => { const f = e.frames.at(-1)!; const characterNormalY = -(1 - 2 * ((f.qx ?? 0) ** 2 + (f.qz ?? 0) ** 2)); expect(characterNormalY >= 0.72).toBe(r.faceUp[i]); });
  });
});

describe('slammerPath (lÃ­nea de tiro del cliente)', () => {
  it('conserva la trayectoria de apuntado y zona de impacto', async () => {
    for (const inp of [aimed(0, 0, 1), aimed(-0.7, 0.4, 0.8), aimed(0.9, -0.6, 0.95)]) {
      const p = launchPoint(inp.x, inp.y), path = slammerPath(p.x, p.y, inp.angle, inp.power, 2, 720, inp.tilt, undefined, p.z), hit = pathImpact(path)!;
      expect(hit).not.toBeNull();
      const result = await simulate(5, inp), f = result.entities[0]!.frames[0]!;
      expect(f.x).toBeCloseTo(p.x, 1); expect(f.y).toBeCloseTo(p.y, 1);
    }
  });
  it('pathImpact es null si falla la torre', () => { expect(pathImpact(slammerPath(0, -7, 1, 1))).toBeNull(); });
});

describe('validateInput', () => {
  it('clampa y rechaza NaN/no numÃ©ricos', () => {
    expect(validateInput({ x: 9, y: -9, tilt: 5, angle: 9, power: 9 })).toEqual({ x: 1, y: -1, tilt: 1, angle: 1.4, power: 1 });
    expect(validateInput({ x: 0, y: 0, tilt: -3, angle: -9, power: 0 })).toEqual({ x: 0, y: 0, tilt: 0, angle: -1.4, power: 0.15 });
    expect(() => validateInput({ x: NaN, y: 0, tilt: 0, angle: 0, power: 1 })).toThrow(InvalidInput);
    expect(() => validateInput({ x: '1', y: 0, tilt: 0, angle: 0, power: 1 })).toThrow(InvalidInput);
    expect(() => validateInput({ x: 0, y: 0, angle: 0, power: 1 })).toThrow(InvalidInput);
    expect(() => validateInput(null)).toThrow(InvalidInput);
  });
});
