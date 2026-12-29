import RAPIER from '@dimforge/rapier3d-compat';
import { APRON, ARENA, FLIGHT_VOLUME, LAUNCH, apronOutline } from '@aguro/shared';

export const DECK_SEGMENTS = 64;
const coin = 1, incoming = 2, roof = 4;
const groups = (membership: number, filter: number) => (membership << 16) | filter;
export const combatGroups = groups(coin, coin | incoming | roof);
export const incomingGroups = groups(incoming, coin);

/** Containment follows the outer landing surface, away from the raised deck. */
export function addContainment(world: RAPIER.World) {
  const vertices: number[] = [], indices: number[] = [];
  const ground: number[] = [0, APRON.z, ARENA.cy], faces: number[] = [];
  const top = LAUNCH.maxZ + 2;
  for (let i = 0; i < DECK_SEGMENTS; i++) {
    const a = i * 2 * Math.PI / DECK_SEGMENTS, next = (i + 1) % DECK_SEGMENTS;
    const lower = apronOutline(a), upper = apronOutline(a, top);
    ground.push(lower.x, APRON.z, lower.y);
    faces.push(0, next + 1, i + 1);
    vertices.push(lower.x, APRON.z - 0.12, lower.y, upper.x, top, upper.y);
    const j = i * 2, k = next * 2;
    indices.push(j, k, j + 1, k, k + 1, j + 1);
  }
  world.createCollider(RAPIER.ColliderDesc.trimesh(
    new Float32Array(vertices), new Uint32Array(indices), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES,
  ).setRestitution(0.28).setFriction(0.02).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min));
  world.createCollider(RAPIER.ColliderDesc.cuboid(FLIGHT_VOLUME.width + 1, 0.5, (FLIGHT_VOLUME.front - FLIGHT_VOLUME.back) / 2 + 1)
    .setTranslation(0, FLIGHT_VOLUME.ceiling + 0.5, (FLIGHT_VOLUME.front + FLIGHT_VOLUME.back) / 2)
    .setCollisionGroups(groups(roof, coin)).setRestitution(0.25));
  return world.createCollider(RAPIER.ColliderDesc.trimesh(
    new Float32Array(ground), new Uint32Array(faces), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES,
  ).setFriction(0.92).setRestitution(0.38));
}
