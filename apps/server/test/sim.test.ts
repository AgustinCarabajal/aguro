import { describe, it, expect } from 'vitest';
import { ARENA, angleToTower, launchPoint, pathImpact, slammerPath } from '@aguro/shared';
import { simulate, validateInput, InvalidInput } from '../src/sim/simulate';

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
type In = Parameters<typeof simulate>[1];
const run = (n: number, input: In) => Array.from({ length: n }, (_, i) => simulate(1000 + i, input));
/** Tirada apuntada al centro de la torre desde (x,y). */
const aimed = (x: number, y: number, power: number, tilt = 0): In => { const p = launchPoint(x, y); return { x, y, tilt, angle: angleToTower(p.x, p.y), power }; };

describe('simulate', () => {
  const input = aimed(0, 0, 0.9);
  it('es determinista (misma seed+input => mismo resultado)', () => {
    expect(simulate(42, input)).toEqual(simulate(42, input));
  });
  it('seeds distintas => resultados variados', () => {
    expect(new Set(run(60, input).map((r) => r.faceUpCount)).size).toBeGreaterThan(2);
  });
  it('más potencia voltea más', () => {
    const hi = mean(run(200, input).map((r) => r.faceUpCount)), mid = mean(run(200, aimed(0, 0, 0.55)).map((r) => r.faceUpCount));
    console.log('faceUp medio p0.9/p0.55:', hi.toFixed(2), mid.toFixed(2));
    expect(hi).toBeGreaterThan(mid); expect(hi).toBeGreaterThan(0.8); expect(hi).toBeLessThan(4.5);
  });
  it('tirar muy desviado falla la torre (no hay impacto)', () => {
    const rs = run(50, { ...input, angle: 0.9 });
    expect(rs.every((r) => r.faceUpCount === 0 && !r.events.some((e) => e.type === 'impact'))).toBe(true);
  });
  it('potencia mínima desde lejos no llega a la torre', () => {
    expect(run(20, { ...aimed(0, -1, 0.15) }).every((r) => r.faceUpCount === 0)).toBe(true);
  });
  it('lanzar desde más cerca necesita menos potencia', () => {
    const cerca = mean(run(150, aimed(0, 1, 0.4)).map((r) => r.faceUpCount)), lejos = mean(run(150, aimed(0, -1, 0.4)).map((r) => r.faceUpCount));
    expect(cerca).toBeGreaterThan(lejos);
  });
  it('la posición elegida es el punto de partida del tazo', () => {
    const r = simulate(3, aimed(0.5, 0.25, 0.8)), p = launchPoint(0.5, 0.25), f = r.entities[0]!.frames[0]!;
    expect(f.x).toBeCloseTo(p.x, 2); expect(f.y).toBeCloseTo(p.y, 2);
  });
  it('desde distintas posiciones apuntando a la torre también pega', () => {
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]] as const)
      expect(run(5, aimed(x, y, 1)).every((r) => r.events.some((e) => e.type === 'impact')), `${x},${y}`).toBe(true);
  });
  it('inclinación: de canto es más parejo y rinde más con poca potencia; de base tiene más techo (más varianza)', () => {
    const sd = (xs: number[]) => Math.sqrt(mean(xs.map((x) => (x - mean(xs)) ** 2)));
    const faces = (power: number, tilt: number) => run(400, aimed(0, 0.3, power, tilt)).map((r) => r.faceUpCount);
    console.log('poca potencia base/canto:', mean(faces(0.55, 0)).toFixed(2), mean(faces(0.55, 1)).toFixed(2), '| sd a full:', sd(faces(1, 0)).toFixed(2), sd(faces(1, 1)).toFixed(2));
    expect(mean(faces(0.55, 1))).toBeGreaterThan(mean(faces(0.55, 0)) + 0.1);   // con poca fuerza conviene de canto
    expect(sd(faces(1, 1))).toBeLessThan(sd(faces(1, 0)) - 0.15);                // de canto es más consistente
    expect(Math.max(...faces(1, 0))).toBeGreaterThanOrEqual(4);                  // de base puede llegar a 4-5
    expect(run(1, aimed(0, 0, 0.9, 0.6))[0]!.tilt).toBe(0.6);
  });
  it('ningún tazo sale de la plataforma: rebotan en el borde', () => {
    for (const r of run(120, aimed(0, 0, 1)))
      for (const e of r.entities) for (const f of e.frames.slice(r.entities[0]!.frames.findIndex((k) => Math.hypot(k.x, k.y) < 1.5))) {
        const d = Math.hypot(f.x / ARENA.rx, (f.y - ARENA.cy) / ARENA.ry);
        expect(d, `${e.id} ${f.x},${f.y}`).toBeLessThanOrEqual(1.001);
      }
  });
  it('keyframes: alineados, tiempos crecientes, termina asentado en suelo', () => {
    const r = simulate(7, input);
    const n = r.entities[0]!.frames.length;
    for (const e of r.entities) {
      expect(e.frames).toHaveLength(n);
      e.frames.forEach((f, i) => { if (i) expect(f.t).toBeGreaterThan(e.frames[i - 1]!.t); expect(f.z).toBeGreaterThanOrEqual(0); });
    }
    for (const e of r.entities.slice(1)) expect(e.frames.at(-1)!.z).toBe(0);
    expect(r.durationMs).toBeLessThanOrEqual(5000);
  });
  it('faceUp coincide con el último flip', () => {
    const r = simulate(9, input);
    r.entities.slice(1).forEach((e, i) => expect(Math.abs(Math.round(e.frames.at(-1)!.flip / Math.PI)) % 2 === 1).toBe(r.faceUp[i]));
  });
});

describe('slammerPath (línea de tiro del cliente) coincide con el simulador', () => {
  it('misma trayectoria del tazo hasta el impacto', () => {
    for (const inp of [aimed(0, 0, 1), aimed(-0.7, 0.4, 0.8), aimed(0.9, -0.6, 0.95)]) {
      const path = slammerPath(launchPoint(inp.x, inp.y).x, launchPoint(inp.x, inp.y).y, inp.angle, inp.power);
      const hit = pathImpact(path)!; expect(hit).not.toBeNull();
      const frames = simulate(5, inp).entities[0]!.frames;
      let compared = 0;
      for (const p of path) {
        if (p.t * 1000 >= hit.t * 1000 - 40) break; // hasta justo antes del impacto
        const f = frames.find((q) => Math.abs(q.t - p.t * 1000) < 9)!;
        expect(f.x).toBeCloseTo(p.x, 1); expect(f.y).toBeCloseTo(p.y, 1); expect(f.z).toBeCloseTo(p.z, 1); compared++;
      }
      expect(compared).toBeGreaterThan(3);
    }
  });
  it('pathImpact es null si falla la torre', () => {
    expect(pathImpact(slammerPath(0, -7, 1.0, 1))).toBeNull();
  });
});

describe('validateInput', () => {
  it('clampa y rechaza NaN/no numéricos', () => {
    expect(validateInput({ x: 9, y: -9, tilt: 5, angle: 9, power: 9 })).toEqual({ x: 1, y: -1, tilt: 1, angle: 1.4, power: 1 });
    expect(validateInput({ x: 0, y: 0, tilt: -3, angle: -9, power: 0 })).toEqual({ x: 0, y: 0, tilt: 0, angle: -1.4, power: 0.15 });
    expect(() => validateInput({ x: NaN, y: 0, tilt: 0, angle: 0, power: 1 })).toThrow(InvalidInput);
    expect(() => validateInput({ x: '1', y: 0, tilt: 0, angle: 0, power: 1 })).toThrow(InvalidInput);
    expect(() => validateInput({ x: 0, y: 0, angle: 0, power: 1 })).toThrow(InvalidInput); // falta tilt
    expect(() => validateInput(null)).toThrow(InvalidInput);
  });
});
