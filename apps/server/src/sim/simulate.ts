import { addContainment, DECK_SEGMENTS, combatGroups, incomingGroups } from './containment.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { APRON, ARENA, FLIGHT_VOLUME, deckOutline, CFG, COIN, INPUT_LIMITS, RELEASE, THROW, launchPoint, launchMotion, powerProgress, towerPose, type DuelFlight, type Keyframe, type SimEvent, type SimResult, type ThrowInput } from '@aguro/shared';

export const SIM = { dt: THROW.dt, keyEvery: 8, maxTicks: 4800, towerSize: CFG.match.towerSize } as const;
export const TIMEOUT_INPUT: ThrowInput = { x: 0, y: 0, tilt: 0, angle: 0, power: INPUT_LIMITS.minPower };
const FLIGHT_CHUNKS = [96, 240, 480];
const ENTRY_RADIUS = Math.hypot(COIN.radius, COIN.thickness / 2);
const CONTACT = {
  strikerDensity: 3.12, towerLinearDamping: 1.0, towerAngularDamping: 1.48, strikerRestitution: 0.46,
  impactLift: 0.83, lateralTransfer: 0.42, spreadCurve: 1.7, maxTransfer: 46, momentumShare: 0.96, armRatio: 0.96,
  chainWindowMs: 200, chainTransfer: 0.43, chainLift: 0.72,
} as const;
let rapierReady: Promise<void> | undefined;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const r3 = (n: number) => Math.round(n * 1000) / 1000;
type CoinBody = { id: string; body: RAPIER.RigidBody; collider: RAPIER.Collider; frames: Keyframe[] };

export class InvalidInput extends Error {}
export function validateInput(i: unknown): ThrowInput {
  const o = i as Partial<ThrowInput> | null;
  if (!o || typeof o !== 'object') throw new InvalidInput('input');
  const f = (v: unknown, lo: number, hi: number, name: string) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new InvalidInput(name);
    return clamp(v, lo, hi);
  };
  const r = o.release;
  if (r !== undefined && (!r || typeof r !== 'object')) throw new InvalidInput('release');
  const release = r ? {
    lift: f(r.lift, -RELEASE.lift, RELEASE.lift, 'lift'),
    pitch: f(r.pitch, -RELEASE.pitch, RELEASE.pitch, 'pitch'),
    roll: f(r.roll, -RELEASE.roll, RELEASE.roll, 'roll'),
  } : undefined;
  return { ...(release ? { release } : {}), x: f(o.x, -1, 1, 'x'), y: f(o.y, -1, 1, 'y'), tilt: f(o.tilt, 0, 1, 'tilt'), angle: f(o.angle, -INPUT_LIMITS.maxAngle, INPUT_LIMITS.maxAngle, 'angle'), power: f(o.power, INPUT_LIMITS.minPower, INPUT_LIMITS.maxPower, 'power') };
}

/** Boca arriba solo si la normal final de la cara supera 0.72 respecto del eje vertical del tablero. */
export function countFaceUpNormals(normals: number[]): number { return normals.reduce((n, up) => n + (up >= 0.72 ? 1 : 0), 0); }
const faceNormalY = (q: { x: number; y: number; z: number; w: number }) => 1 - 2 * (q.x * q.x + q.z * q.z);

// La cara superior sigue la misma elipse que la guía. Las uniones no son obstáculos.
function boardShape() {
  const vertices = [0, 0, ARENA.cy], indices: number[] = [];
  const segments = DECK_SEGMENTS;
  for (let i = 0; i < segments; i++) {
    const a = i * 2 * Math.PI / segments;
    const { x, y: z } = deckOutline(a);
    vertices.push(x, 0, z, x, APRON.z - 0.02, z);
    const j = i * 2 + 1, k = ((i + 1) % segments) * 2 + 1;
    indices.push(0, k, j, j, k, j + 1, k, k + 1, j + 1);
  }
  return RAPIER.ColliderDesc.trimesh(new Float32Array(vertices), new Uint32Array(indices), RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES);
}

/** Rapier corre una sola vez en el servidor: ambos clientes reciben los mismos keyframes y conteo final. */
export async function simulate(seed: number, rawInput: ThrowInput, publishFlight?: (flight: DuelFlight['flight']) => void): Promise<SimResult> {
  rapierReady ??= RAPIER.init();
  await rapierReady;
  const input = validateInput(rawInput), { dt } = SIM;
  const world = new RAPIER.World({ x: 0, y: -THROW.g, z: 0 });
  const queue = new RAPIER.EventQueue(true);
  try {
    world.timestep = dt;
    world.numSolverIterations = 8;
    world.maxCcdSubsteps = 1;
    world.integrationParameters.numInternalPgsIterations = 4;
    world.integrationParameters.contact_natural_frequency = 120;
    const floor = world.createCollider(boardShape().setFriction(0.92).setRestitution(0.42));
    const apron = addContainment(world);
    const lp = launchPoint(input.x, input.y);
    const motion = launchMotion(lp.x, lp.y, input.angle, input.power, input.tilt, input.release, lp.z);
    const power = powerProgress(input.power), spread = power ** CONTACT.spreadCurve;
    const makeCoin = (id: string, desc: RAPIER.RigidBodyDesc): CoinBody => {
      const body = world.createRigidBody(desc.setCcdEnabled(true).setCanSleep(true).setAngularDamping(id === 'slammer' ? THROW.angularDamping : CONTACT.towerAngularDamping).setLinearDamping(id === 'slammer' ? 0 : CONTACT.towerLinearDamping));
      const collider = RAPIER.ColliderDesc.cylinder(COIN.thickness / 2, COIN.radius)
        .setDensity(id === 'slammer' ? CONTACT.strikerDensity : 1).setFriction(COIN.friction).setRestitution(id === 'slammer' ? CONTACT.strikerRestitution : COIN.restitution)
        .setCollisionGroups(id === 'slammer' ? incomingGroups : combatGroups)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS | RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS);
      return { id, body, collider: world.createCollider(collider, body), frames: [] };
    };
    const tower = Array.from({ length: SIM.towerSize }, (_, i) => {
      const pose = towerPose(i);
      return makeCoin(`t${i}`, RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(pose.x, pose.z, pose.y).setRotation({ x: pose.qx, y: pose.qy, z: pose.qz, w: pose.qw }).setGravityScale(0));
    });
    const slam = makeCoin('slammer', RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(motion.x, motion.z, motion.y).setRotation(motion.rotation)
      .setLinvel(motion.vx, motion.vz, motion.vy).setAngvel(motion.angular).setGravityScale(0));
    const all = [slam, ...tower], events: SimEvent[] = [];
    const coins = new Map(all.map(c => [c.collider.handle, c]));
    const struck = new Set<CoinBody>(), redirected = new Set<CoinBody>();
    const energized = new Set<CoinBody>();
    let impactAt = -Infinity;
    const collisionSpeed = new Map<CoinBody, number>();
    let tick = 0, quiet = 0, entered = false, descending = true, lastClink = -Infinity, nextChunk = 0;
    const record = () => {
      const t = Math.round(tick * dt * 1000);
      for (const c of all) {
        const p = c.body.translation(), q = c.body.rotation();
        c.frames.push({ t, x: r3(p.x), y: r3(p.z), z: r3(p.y), flip: r3(2 * Math.atan2(q.x, q.w)),
          qx: r3(q.x), qy: r3(q.y), qz: r3(q.z), qw: r3(q.w) });
      }
    };
    record();
    while (tick < SIM.maxTicks) {
      const before = struck.size < tower.length ? slam.body.linvel() : undefined;
      world.step(queue);
      if (!entered) {
        const p = slam.body.translation();
        if (p.y + ENTRY_RADIUS < FLIGHT_VOLUME.ceiling) {
          slam.collider.setCollisionGroups(combatGroups);
          entered = true;
        }
      }
      const t = Math.round(++tick * dt * 1000);
      queue.drainCollisionEvents((h1, h2, started) => {
        if (!started) return;
        const c = coins.get(h1), d = coins.get(h2);
        if (descending && (c === slam || d === slam)) {
          slam.body.setGravityScale(1, true);
          descending = false;
        }
        const target = c === slam ? d : d === slam ? c : undefined;
        const coin = c ?? d;
        if (!coin || (!struck.size && !target && coin !== slam)) return;
        if (target && before && !struck.has(target)) {
          // La pila nace equilibrada. La primera colisión real libera las cinco capas.
          const first = struck.size === 0;
          if (first) {
            impactAt = t;
            for (const c of tower) c.body.setGravityScale(1, true);
          }
          struck.add(target);
          energized.add(target);
          const pos = slam.body.translation();
          let closing = Math.abs(before.y);
          let contact = pos;
          world.contactPair(slam.collider, target.collider, manifold => {
            if (!manifold.numSolverContacts()) return;
            const n = manifold.normal();
            closing = Math.max(closing, Math.abs(before.x * n.x + before.y * n.y + before.z * n.z));
            contact = manifold.solverContactPoint(0) ?? pos;
          });
          collisionSpeed.set(target, closing);
          const strength = clamp(closing / THROW.vMax, 0, 1);
          if (first) events.push({ t, type: 'impact', strength, x: pos.x, y: pos.z, z: pos.y, contact: { x: contact.x, y: contact.z, z: contact.y } });
        } else if (events.length < 48 && (h1 === floor.handle || h2 === floor.handle || h1 === apron.handle || h2 === apron.handle)) {
          const p = coin.body.translation();
          const v = coin.body.linvel();
          events.push({ t, type: 'land', strength: clamp(Math.abs(v.y) / 8, 0, 1), x: p.x, y: p.z, z: p.y });
        }
      });
      queue.drainContactForceEvents(e => {
        const a = coins.get(e.collider1()), b = coins.get(e.collider2());
        if (!a || !b || !struck.size) return;
        if (a === slam || b === slam) {
          const target = a === slam ? b : a;
          if (redirected.has(target)) return;
          const measured = e.totalForceMagnitude() * dt, mass = target.body.mass();
          if (measured < 1.5 * mass) return;
          const p = slam.body.translation(), c = target.body.translation();
          const dx = c.x - p.x, dy = c.z - p.z, distance = Math.hypot(dx, dy);
          if (distance < 0.015) return;
          redirected.add(target);
          // Estimate the momentum available for the edge of the coin using the
          // measured force and incoming normal speed of this same contact.
          const normalBudget = mass * (collisionSpeed.get(target) ?? 0) * CONTACT.momentumShare;
          const transfer = Math.min(Math.max(measured, normalBudget), mass * CONTACT.maxTransfer) * clamp(distance / COIN.radius, 0, 1);
          const lateral = transfer * CONTACT.lateralTransfer * spread;
          const lift = transfer * CONTACT.impactLift * (0.08 + 0.92 * spread);
          const nx = dx / distance, ny = dy / distance, arm = COIN.radius * CONTACT.armRatio;
          target.body.applyImpulseAtPoint({ x: nx * lateral, y: lift, z: ny * lateral },
            { x: c.x - nx * arm, y: c.y + COIN.thickness * 0.48, z: c.z - ny * arm }, true);
          slam.body.applyImpulse({ x: -nx * lateral, y: 0, z: -ny * lateral }, true);
          return;
        }
        // Side pressure propagates only through actual coin-to-coin contacts.
        // Recoil is reciprocal and the correction is limited to the impact window.
        if (input.power > 0.68 && t - impactAt < CONTACT.chainWindowMs) {
          const source = energized.has(a) ? a : energized.has(b) ? b : undefined;
          const target = source === a ? b : a;
          if (source && !energized.has(target)) {
            const p = source.body.translation(), c = target.body.translation();
            const dx = c.x - p.x, dz = c.z - p.z, separation = Math.hypot(dx, dz);
            const impulse = e.totalForceMagnitude() * dt;
            if (separation > 0.045 && impulse > target.body.mass() * 1.4) {
              energized.add(target);
              const strength = CONTACT.chainTransfer * power ** 2;
              const push = Math.min(impulse * strength, target.body.mass() * 8);
              const nx = dx / separation, nz = dz / separation;
              const lift = push * CONTACT.chainLift;
              target.body.applyImpulseAtPoint({ x: nx * push, y: lift, z: nz * push },
                { x: c.x - nx * COIN.radius * 0.72, y: c.y + COIN.thickness * 0.43, z: c.z - nz * COIN.radius * 0.72 }, true);
              source.body.applyImpulse({ x: -nx * push, y: -lift, z: -nz * push }, true);
            }
          }
        }
        if (t - lastClink < 72 || events.length >= 48) return;
        const strength = clamp(e.totalForceMagnitude() * dt / (a.body.mass() * 12), 0, 1);
        if (strength < 0.19) return;
        const p = a.body.translation(), q = b.body.translation();
        events.push({ t, type: 'clink', strength, x: (p.x + q.x) / 2, y: (p.z + q.z) / 2, z: (p.y + q.y) / 2 });
        lastClink = t;
      });
      // Se comprueba el grupo completo. Dormir una sola capa en una isla activa
      // puede quitarle soporte al resto mientras Rapier todavía resuelve contactos.
      let still = true;
      for (const c of all) {
        const b = c.body;
        if (b.isSleeping()) continue;
        const v = b.linvel(), w = b.angvel();
        // Disipar el bamboleo residual solo en contacto y con poca energía.
        if (tick > 1.2 / dt && b.angularDamping() < 22 && Math.hypot(v.x, v.y, v.z) < 1.5) {
          let contact = false;
          world.contactPairsWith(c.collider, () => { contact = true; });
          if (contact) {
            b.setAngularDamping(22);
            b.setLinearDamping(10);
            c.collider.setRestitution(0);
          }
        }
        if (still && (b.translation().y < APRON.z || Math.hypot(v.x, v.y, v.z) > 0.25 || Math.hypot(w.x, w.y, w.z) > 1)) still = false;
      }
      quiet = still ? quiet + 1 : 0;
      if (tick % SIM.keyEvery === 0) record();
      if (publishFlight && tick === FLIGHT_CHUNKS[nextChunk]) {
        nextChunk++;
        publishFlight({ durationMs: t, tilt: input.tilt, dtMs: dt * 1000 * SIM.keyEvery,
          events: events.slice(), entities: all.map(c => ({ id: c.id, frames: c.frames.slice() })) });
        await new Promise<void>(resolve => setImmediate(resolve));
      }
      if (tick % SIM.keyEvery || (quiet < 30 && t < 1500)) continue;
      // Los contactos apilados producen pequeños picos de velocidad del solver.
      // Para ese caso comprobar toda una ventana de poses, con apoyo hasta el piso.
      const supported = new Set([floor.handle, apron.handle]);
      for (let pass = 0; pass < all.length; pass++) {
        const size = supported.size;
        for (const c of all) {
          if (supported.has(c.collider.handle)) continue;
          world.contactPairsWith(c.collider, other => {
            if (!supported.has(other.handle)) return;
            world.contactPair(c.collider, other, m => {
              if (m.numContacts() > 0) supported.add(c.collider.handle);
            });
          });
        }
        if (size === supported.size) break;
      }
      const tolerance = quiet >= 30 ? 0.012 : t > 5000 ? 0.036 : 0.024;
      const settled = all.every(c => {
        if (!supported.has(c.collider.handle)) return false;
        if (c.body.isSleeping()) return true;
        const last = c.frames.at(-1)!;
        for (let i = Math.max(0, c.frames.length - (quiet >= 30 ? 9 : 23)); i < c.frames.length; i++) {
          const prev = c.frames[i]!;
          const dot = last.qx! * prev.qx! + last.qy! * prev.qy! + last.qz! * prev.qz! + last.qw! * prev.qw!;
          if (Math.hypot(last.x - prev.x, last.y - prev.y, last.z - prev.z) >= tolerance || Math.abs(dot) <= 0.998) return false;
        }
        return true;
      });
      if (settled) break;
    }
    if (tick >= SIM.maxTicks) throw new Error('La tirada no llegó al reposo', {
      cause: all.map(c => ({ id: c.id, position: c.body.translation(), velocity: c.body.linvel() })),
    });
    const normals = tower.map(c => -faceNormalY(c.body.rotation()));
    const faceUp = normals.map(n => n >= 0.72);
    return { seed, dtMs: dt * 1000 * SIM.keyEvery, durationMs: Math.round(tick * dt * 1000), entities: all.map(({ id, frames }) => ({ id, frames })), faceUp, faceUpCount: countFaceUpNormals(normals), events, tilt: input.tilt };
  } finally { queue.free(); world.free(); }
}
