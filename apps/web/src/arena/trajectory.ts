import { COMBAT, COIN, combatDistance, pathImpact, slammerPath, type ReleasePose, type PathPoint } from '@aguro/shared';

const safeRx = COMBAT.rx - COIN.radius, safeRy = COMBAT.ry - COIN.radius;

export interface ArenaPathPrediction {
  points: PathPoint[];
  edge: PathPoint | null;
  enteredArena: boolean;
  exitedArena: boolean;
}

const boundaryDistance = (p: PathPoint) => combatDistance(p.x, p.y, COIN.radius);
const at = (a: PathPoint, b: PathPoint, t: number): PathPoint => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
  z: a.z + (b.z - a.z) * t,
  t: a.t + (b.t - a.t) * t,
});

/** Intersects one sampled flight segment with the same outline as the board collider. */
function boundaryCrossing(a: PathPoint, b: PathPoint): PathPoint {
  const startInside = boundaryDistance(a) <= 1;
  let lo = 0, hi = 1;
  for (let i = 0; i < 23; i++) {
    const t = (lo + hi) / 2;
    if ((boundaryDistance(at(a, b, t)) <= 1) === startInside) lo = t;
    else hi = t;
  }
  return at(a, b, (lo + hi) / 2);
}

function projectToEdge(p: PathPoint): PathPoint {
  const nx = p.x / safeRx, ny = (p.y - COMBAT.cy) / safeRy, d = boundaryDistance(p) || 1;
  return { ...p, x: nx / d * safeRx, y: COMBAT.cy + ny / d * safeRy };
}

/** Keep the ground trace inside the board and return its first outgoing boundary contact. */
export function clipPathToArena(path: PathPoint[]): ArenaPathPrediction {
  if (!path.length) return { points: [], edge: null, enteredArena: false, exitedArena: false };
  const points = [path[0]!];
  let enteredArena = boundaryDistance(path[0]!) <= 1;
  for (let i = 1; i < path.length; i++) {
    const prev = path[i - 1]!, current = path[i]!, wasInside = boundaryDistance(prev) <= 1, isInside = boundaryDistance(current) <= 1;
    if (!enteredArena && !wasInside && isInside) {
      const edge = boundaryCrossing(prev, current);
      if (edge) points.push(edge);
      enteredArena = true;
      points.push(current);
      continue;
    }
    if (enteredArena && wasInside && !isInside) {
      const edge = boundaryCrossing(prev, current) ?? projectToEdge(current);
      points.push(edge);
      return { points, edge, enteredArena, exitedArena: true };
    }
    points.push(current);
  }
  if (!enteredArena) {
    let nearestIndex = 0;
    for (let i = 1; i < path.length; i++) if (Math.abs(boundaryDistance(path[i]!) - 1) < Math.abs(boundaryDistance(path[nearestIndex]!) - 1)) nearestIndex = i;
    const edge = projectToEdge(path[nearestIndex]!);
    return { points: [...path.slice(0, nearestIndex + 1)], edge, enteredArena: false, exitedArena: false };
  }
  return { points, edge: null, enteredArena, exitedArena: false };
}

export function predictShot(lp: { x: number; y: number; z: number }, angle: number, power: number, tilt: number, release?: ReleasePose) {
  const path = slammerPath(lp.x, lp.y, angle, power, 12, 720, tilt, release, lp.z);
  const hit = pathImpact(path, tilt);
  if (hit) return { points: [...path.filter(p => p.t < hit.t), hit], marker: hit, status: 'IMPACTO' };
  const clipped = clipPathToArena(path);
  const landing = path.at(-1)!;
  const outside = combatDistance(landing.x, landing.y) > 1;
  const status = outside ? 'SALE' : clipped.edge ? 'BORDE' : 'EN ARENA';
  // Un tiro desviado no se dobla hacia el borde. La marca de salida es independiente.
  const marker = clipped.edge ?? landing;
  return { points: clipped.points, marker: { ...marker, z: 0 }, status };
}
