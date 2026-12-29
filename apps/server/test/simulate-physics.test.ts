import { describe, expect, it } from 'vitest';
import { APRON, ARENA, COIN, FLIGHT_VOLUME, LAUNCH, towerHeight, isOnApron, isOnDeck, angleToTower, towerPose, freeFlightFrame, launchMotion, launchPoint, type ThrowInput } from '@aguro/shared';
import { countFaceUpNormals, simulate } from '../src/sim/simulate.js';

const scenarios: Array<[string, ThrowInput]> = [
  ['lanzamiento suave', { x: 0, y: 0, tilt: 0, angle: 0, power: 0.2 }],
  ['lanzamiento fuerte', { x: 0, y: 0, tilt: 0.25, angle: 0, power: 1 }],
  ['impacto lateral', { x: 0.12, y: 0, tilt: 0.5, angle: -0.025, power: 0.8 }],
  ['impacto central', { x: 0, y: 0, tilt: 0, angle: 0, power: 0.9 }],
  ['impacto oblicuo', { x: 0.2, y: 0, tilt: 0.75, angle: -0.045, power: 0.88 }],
  ['caída y aterrizaje', { x: 0, y: 0, tilt: 1, angle: 0, power: 0.65 }],
  ['contactos encadenados', { x: -0.12, y: 0, tilt: 0.35, angle: 0.025, power: 1 }],
  ['borde de arena', { x: 0.45, y: -0.15, tilt: 0.4, angle: -0.1, power: 1 }],
];

describe('física Rapier autoritativa del combate', () => {
  it.each(scenarios)('%s conserva cilindros y keyframes finitos', async (_name, input) => {
    const result = await simulate(0x5a17, input);
    expect(result.entities).toHaveLength(6);
    expect(result.durationMs).toBeGreaterThan(0);
    expect(result.durationMs).toBeLessThanOrEqual(8000);
    expect(result.faceUpCount).toBeGreaterThanOrEqual(0);
    expect(result.faceUpCount).toBeLessThanOrEqual(5);
    for (const entity of result.entities) {
      expect(entity.frames.length).toBeGreaterThan(2);
      expect(entity.frames.every((f) => [f.x, f.y, f.z, f.qx, f.qy, f.qz, f.qw].every((n) => Number.isFinite(n)))).toBe(true);
      const final = entity.frames.at(-1)!;
      // Una moneda en pista puede quedar sobre otra ficha; ninguna debe terminar suspendida a altura de vuelo.
      expect(final.z).toBeLessThanOrEqual(COIN.thickness * 7 + 0.03);
    }
  });

  it('mantiene espesor inicial y resultados reproducibles', async () => {
    const input = scenarios[1]![1], a = await simulate(9137, input), b = await simulate(9137, input);
    expect(a).toEqual(b);
    const initial = a.entities.filter((e) => e.id.startsWith('t')).map((e) => e.frames[0]!.z);
    for (let i = 1; i < initial.length; i++) expect(initial[i]! - initial[i - 1]!).toBeCloseTo(COIN.thickness, 3);
  });

  it('un lanzamiento fuerte transfiere más energía que uno suave', async () => {
    const maxLift = async (input: ThrowInput) => (await simulate(203, input)).entities.filter((e) => e.id.startsWith('t')).reduce((best, e) => Math.max(best, ...e.frames.map((f) => f.z - e.frames[0]!.z)), 0);
    expect(await maxLift(scenarios[1]![1])).toBeGreaterThan(await maxLift(scenarios[0]![1]));
  });

  it('registra contactos de moneda, giros, saltos y aterrizajes', async () => {
    const result = await simulate(77, scenarios[1]![1]);
    expect(result.events.some((e) => e.type === 'impact')).toBe(true);
    expect(result.events.some((e) => e.type === 'land')).toBe(true);
    const tower = result.entities.filter((e) => e.id.startsWith('t'));
    expect(tower.some((e) => e.frames.some((f) => f.z > e.frames[0]!.z + 0.04))).toBe(true);
    expect(tower.some((e) => e.frames.some((f) => Math.abs(f.qx ?? 0) > 0.04 || Math.abs(f.qz ?? 0) > 0.04))).toBe(true);
  });

  it('contiene un disparo lateral fuerte desde la zona de lanzamiento', async () => {
    const result = await simulate(0x65, { x: -1, y: 0, tilt: 0.5, angle: -0.8, power: 1 });
    const frames = result.entities[0]!.frames;
    expect(frames.some((f, i) => i > 0 && f.x > frames[i - 1]!.x + 0.05)).toBe(true);
    expect(frames.every(f => Math.abs(f.x) <= FLIGHT_VOLUME.width + 0.05 && f.z > APRON.z && f.z < LAUNCH.maxZ + 2)).toBe(true);
  });

  it('un lanzamiento suave y uno fuerte mantienen el eje descendente desde la altura de salida', async () => {
    for (const power of [0.15, 1]) {
      const input = { x: 0, y: 0, tilt: 0, angle: 0, power };
      const pose = launchPoint(0, 0);
      const result = await simulate(9, input);
      const hit = result.events.find(e => e.type === 'impact');
      expect(hit).toBeDefined();
      expect(result.entities[0]!.frames[0]!.z).toBeCloseTo(pose.z, 3);
      for (const f of result.entities[0]!.frames.filter(f => f.t < hit!.t)) {
        expect(f.y).toBeCloseTo(pose.y, 3);
        expect(f.x).toBeCloseTo(0, 3);
      }
    }
  });

  it('sobrevuela la plataforma hacia la cámara y aterriza en el piso exterior', async () => {
    const result = await simulate(71, { x: -1, y: -1, tilt: 0, angle: 0.0894551520684264, power: 1,
      release: { lift: 0.04207354924039483, roll: 0.04, pitch: 0 } });
    const frames = result.entities.find(e => e.id === 't4')!.frames;
    expect(frames.some(f => !isOnDeck(f.x, f.y) && f.z > 0)).toBe(true);
    const landing = frames.at(-1)!;
    expect(landing.y).toBeGreaterThan(8.35);
    expect(landing.z).toBeCloseTo(APRON.z + COIN.thickness / 2, 2);
    for (const entity of result.entities) {
      expect(entity.frames.every(f => f.z > APRON.z && f.z < (entity.id === 'slammer' ? LAUNCH.maxZ + 2 : FLIGHT_VOLUME.ceiling))).toBe(true);
      const final = entity.frames.at(-1)!;
      expect(isOnApron(final.x, final.y)).toBe(true);
    }
  });

  it('un tiro preciso a máxima potencia puede voltear varias fichas', async () => {
    const release = { lift: -0.05378543140392055, pitch: -0.1397973398394957, roll: 0.15935481212986846 };
    const lp = launchPoint(0, 0.6), base = angleToTower(lp.x, lp.y, lp.z);
    let best = 0;
    for (const da of [-0.03, -0.015, 0, 0.015, 0.03]) {
      const sim = await simulate(9, { x: 0, y: 0.6, tilt: 0, power: 1, angle: base + da, release });
      expect(sim.events.some(e => e.type === 'impact')).toBe(true);
      expect(sim.entities.slice(1).every(e => e.frames.every(f => f.z >= APRON.z && f.z < FLIGHT_VOLUME.ceiling))).toBe(true);
      best = Math.max(best, sim.faceUp.filter(Boolean).length);
    }
    expect(best).toBeGreaterThanOrEqual(2);
  });

  it('continúa desde la posición y orientación física de suelta', async () => {
    const input = { x: 0.16, y: -0.2, tilt: 1, power: 0.8, angle: -0.018,
      release: { lift: 0.046, pitch: -0.024, roll: 0.038 } };
    const p = launchPoint(input.x, input.y);
    const motion = launchMotion(p.x, p.y, input.angle, input.power, input.tilt, input.release, p.z);
    const result = await simulate(77, input);
    for (const frame of result.entities[0]!.frames.slice(0, 5)) {
      const predicted = freeFlightFrame(motion, frame.t / 1000);
      expect(Math.hypot(frame.x - predicted.x, frame.y - predicted.y, frame.z - predicted.z)).toBeLessThan(0.035);
      const dot = frame.qx! * predicted.qx + frame.qy! * predicted.qy + frame.qz! * predicted.qz + frame.qw! * predicted.qw;
      expect(Math.abs(dot)).toBeGreaterThan(0.998);
    }
  });

  it('clasifica de cero a cinco caras boca arriba desde la normal final', () => {
    for (let n = 0; n <= 5; n++) expect(countFaceUpNormals(Array.from({ length: 5 }, (_, i) => i < n ? 1 : -1))).toBe(n);
    expect(countFaceUpNormals([0.71, 0.72, -0.9, 0.2, 1])).toBe(2);
  });
});

describe('regresiones de la arena', () => {
  it.each([[0, 0, 1, 0], [1, 1, 1, 1], [-1, -1, 1, 0], [0.45, -0.2, 0.65, 0], [0, -1, 0.4, 0], [0, 0, 0.7, 1]])(
    'impacto superior y reposo desde (%s, %s) con potencia %s e inclinación %s', async (x, y, power, tilt) => {
      const lp = launchPoint(x, y), angle = angleToTower(lp.x, lp.y, lp.z);
      const sim = await simulate(77, { x, y, power, angle, tilt });
      const first = sim.events[0]!;
      expect(first.type).toBe('impact');
      expect(first.contact?.z ?? first.z).toBeGreaterThan(towerHeight - COIN.thickness * 1.5);
      for (const frame of sim.entities[0]!.frames.filter(f => f.t < first.t)) {
        expect(frame.y).toBeCloseTo(lp.y, 3);
      }
      expect(sim.events.filter(e => e.type === 'impact').length).toBeLessThanOrEqual(1);
      expect(sim.durationMs).toBeLessThan(10000);
      const impact = sim.events.find(e => e.type === 'impact');
      for (const [i, entity] of sim.entities.slice(1).entries()) {
        const start = entity.frames[0]!;
        expect(start.y).toBeCloseTo(towerPose(i).y, 3);
        for (const frame of entity.frames) {
          if (frame.t >= (impact?.t ?? Infinity)) break;
          expect(frame).toEqual({ ...start, t: frame.t });
        }
      }
    });

  it('un tiro corto no atraviesa la pared de la plataforma', async () => {
    const sim = await simulate(9, { x: 0, y: 0, power: 0.15, angle: 0, tilt: 0 });
    expect(sim.entities[0]!.frames.some(f => f.z < 0 && f.y > ARENA.cy - ARENA.ry)).toBe(false);
    expect(sim.faceUpCount).toBe(0);
  });
});
