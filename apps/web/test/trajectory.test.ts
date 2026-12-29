import { describe, expect, it } from 'vitest';
import { ARENA_CAMERA, COMBAT, COIN, DECK, deckOutline, launchPoint, projectArena, unprojectArenaAtDepth, type PathPoint } from '@aguro/shared';
import { clipPathToArena } from '../src/arena/trajectory';

it('conserva la altura neutral original y la posición al invertir el arrastre', () => {
  const start = launchPoint(0, 0), screen = projectArena(start.x, start.y, start.z);
  expect(screen.x).toBeCloseTo(ARENA_CAMERA.w / 2);
  expect(screen.y / (1672 * 480 / 941)).toBeCloseTo(0.27, 5);
  const point = launchPoint(0.75, -0.65), projected = projectArena(point.x, point.y, point.z);
  const world = unprojectArenaAtDepth(projected.x, projected.y, point.y);
  expect(world.x).toBeCloseTo(point.x, 5);
  expect(world.z).toBeCloseTo(point.z, 5);
});

it('registra la superficie física sobre el contorno visible', () => {
  for (let i = 0; i < 32; i++) {
    const a = 2 * Math.PI * i / 32, p = deckOutline(a), screen = projectArena(p.x, p.y);
    expect(screen.x).toBeCloseTo(ARENA_CAMERA.cx + Math.cos(a) * DECK.radiusX, 5);
    expect(screen.y).toBeCloseTo(ARENA_CAMERA.cy + Math.sin(a) * DECK.radiusY, 5);
  }
});

describe('clipPathToArena', () => {
  it('recorta una trayectoria que entra desde la zona de lanzamiento y sale por el borde', () => {
    const path: PathPoint[] = [
      { x: 0, y: -17, z: 0, t: 0 },
      { x: 0, y: 0, z: 0, t: 1 },
      { x: 0, y: 7, z: 0, t: 2 },
    ];
    const prediction = clipPathToArena(path);
    expect(prediction.enteredArena).toBe(true);
    expect(prediction.exitedArena).toBe(true);
    expect(prediction.edge).not.toBeNull();
    expect(prediction.edge!.y).toBeCloseTo(COMBAT.cy + COMBAT.ry - COIN.radius, 5);
    expect(prediction.points.at(-1)).toEqual(prediction.edge);
  });

  it('marca como salida una trayectoria que no puede entrar en la plataforma', () => {
    const prediction = clipPathToArena([
      { x: 9, y: -17, z: 0, t: 0 },
      { x: 9, y: COMBAT.cy, z: 0, t: 1 },
    ]);
    expect(prediction.enteredArena).toBe(false);
    expect(prediction.edge!.x).toBeCloseTo(COMBAT.rx - COIN.radius, 5);
    expect(prediction.points.every(p => p.x === 9)).toBe(true);
  });

  it('conserva el punto final cuando la trayectoria se detiene dentro de la arena', () => {
    const path: PathPoint[] = [{ x: 0, y: -17, z: 0, t: 0 }, { x: 0.2, y: 0.8, z: 0, t: 1 }];
    const prediction = clipPathToArena(path);
    expect(prediction.enteredArena).toBe(true);
    expect(prediction.exitedArena).toBe(false);
    expect(prediction.points.at(-1)).toEqual(path.at(-1));
  });
});
