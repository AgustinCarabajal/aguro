import { INPUT_LIMITS, type ReleasePose } from './protocol.js';
import { CFG } from './config.js';

// Una unidad equivale al diámetro de la moneda. Coordenadas de juego (x, y, altura).
export const ARENA = { cy: 1, rx: 3.3, ry: 3.2 } as const;
// La superficie metálica marca el centro del combate. El piso y la contención
// se extienden hasta el metal exterior visible del mismo escenario.
export const COMBAT = { cy: -0.67, rx: 4.27, ry: 6.24, outlinePower: 2.75, ceiling: 9.25 } as const;
export function combatDistance(x: number, y: number, margin = 0) {
  const n = COMBAT.outlinePower;
  return (Math.abs(x / (COMBAT.rx - margin)) ** n + Math.abs((y - COMBAT.cy) / (COMBAT.ry - margin)) ** n) ** (1 / n);
}

export function combatOutline(angle: number) {
  const shape = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / COMBAT.outlinePower);
  return { x: COMBAT.rx * shape(Math.cos(angle)), y: COMBAT.cy + COMBAT.ry * shape(Math.sin(angle)) };
}

const dropDepth = -0.62;
export const THROW = { vMin: 26, vMax: 70, powerCurve: 1.8, targetDepth: dropDepth, angularDamping: 2.4, g: 30, dt: 1 / 480 } as const;
export const ARENA_CAMERA_TILT = 116 * ARENA.rx / (360 * ARENA.ry);
const cameraCos = Math.sqrt(1 - ARENA_CAMERA_TILT ** 2);
const artworkScale = 480 / 941;
export const ARENA_CAMERA = {
  w: 740, h: 1240, cx: 370, cy: 1508 * artworkScale,
  unit: 360 * artworkScale / ARENA.rx, distance: 48, tilt: ARENA_CAMERA_TILT,
} as const;

export function perspectiveScale(y: number, z: number) {
  return 1 / (1 - ((y - ARENA.cy) * cameraCos + z * ARENA_CAMERA_TILT) / ARENA_CAMERA.distance);
}

export function projectArena(x: number, y: number, z = 0) {
  const unit = ARENA_CAMERA.unit * perspectiveScale(y, z);
  return { x: ARENA_CAMERA.cx + x * unit, y: ARENA_CAMERA.cy + ((y - ARENA.cy) * ARENA_CAMERA_TILT - z * cameraCos) * unit };
}

export function unprojectArenaAtDepth(sx: number, sy: number, y: number) {
  const d = y - ARENA.cy, v = (sy - ARENA_CAMERA.cy) / ARENA_CAMERA.unit;
  const z = (d * ARENA_CAMERA_TILT - v * (1 - cameraCos * d / ARENA_CAMERA.distance))
    / (cameraCos - v * ARENA_CAMERA_TILT / ARENA_CAMERA.distance);
  return { x: (sx - ARENA_CAMERA.cx) / (ARENA_CAMERA.unit * perspectiveScale(y, z)), z };
}

// El contorno se mide en la imagen y se retroproyecta al piso físico.
export const DECK = { radiusX: 407 * artworkScale, radiusY: 127 * artworkScale } as const;
export function deckOutline(angle: number) {
  const screenY = DECK.radiusY * Math.sin(angle) / ARENA_CAMERA.unit;
  const y = ARENA.cy + screenY / (ARENA_CAMERA_TILT + screenY * cameraCos / ARENA_CAMERA.distance);
  return { x: DECK.radiusX * Math.cos(angle) / (ARENA_CAMERA.unit * perspectiveScale(y, 0)), y };
}

export function isOnDeck(x: number, y: number) {
  const p = projectArena(x, y);
  return Math.hypot((p.x - ARENA_CAMERA.cx) / DECK.radiusX, (p.y - ARENA_CAMERA.cy) / DECK.radiusY) <= 1;
}

export const APRON = { z: -0.68 } as const;
export const FLIGHT_VOLUME = { front: 15.7, back: -13.5, width: 7.648, ceiling: 9.5, edgePixels: 12, outlinePower: 2.65 } as const;

export function arenaSideLimit(y: number, z: number) {
  return Math.min(FLIGHT_VOLUME.width, (ARENA_CAMERA.w / 2 - FLIGHT_VOLUME.edgePixels) /
    (ARENA_CAMERA.unit * perspectiveScale(y, z)));
}

export function apronOutline(angle: number, z: number = APRON.z) {
  const shape = (v: number) => Math.sign(v) * Math.abs(v) ** (2 / FLIGHT_VOLUME.outlinePower);
  const s = shape(Math.sin(angle));
  const y = ARENA.cy + s * (s < 0 ? ARENA.cy - FLIGHT_VOLUME.back : FLIGHT_VOLUME.front - ARENA.cy);
  return { x: shape(Math.cos(angle)) * arenaSideLimit(y, z), y };
}

export function isOnApron(x: number, y: number) {
  const span = y < ARENA.cy ? ARENA.cy - FLIGHT_VOLUME.back : FLIGHT_VOLUME.front - ARENA.cy;
  const n = FLIGHT_VOLUME.outlinePower;
  return Math.abs(x / arenaSideLimit(y, APRON.z)) ** n + Math.abs((y - ARENA.cy) / span) ** n <= 1;
}
export const LAUNCH_SCREEN = { top: 0.094, start: 0.27, bottom: 0.641, depth: dropDepth } as const;
const hoverHeight = (v: number) => unprojectArenaAtDepth(ARENA_CAMERA.cx, v * 1672 * artworkScale, LAUNCH_SCREEN.depth).z;
export const LAUNCH = { halfW: 4.18, depth: LAUNCH_SCREEN.depth, z: hoverHeight(LAUNCH_SCREEN.start),
  minZ: hoverHeight(LAUNCH_SCREEN.bottom), maxZ: hoverHeight(LAUNCH_SCREEN.top), cornerPower: 12, softEdge: 0.07 } as const;
export const LAUNCH_ORIENTATION = { horizontalDegrees: 74, verticalYawDegrees: 49 } as const;
export const RELEASE = { lift: 0.16, pitch: 0.34, roll: 0.41 } as const;
export const COIN_SCALE = 1.65;
export const COIN = { radius: 0.7605 * COIN_SCALE, thickness: 0.137 * COIN_SCALE, restitution: 0.22, friction: 0.58 } as const;
export const approachHalfWidth = Math.max(COMBAT.rx, LAUNCH.halfW + COIN.radius) + 0.04;
// Torre ligeramente desordenada: desplazamiento (x, y) y giro (yaw) fijos por moneda, idénticos en servidor y cliente.
const TOWER_JITTER = [
  { x: 0.05, y: -0.07, yaw: 0.21 }, { x: -0.08, y: 0.03, yaw: -0.34 }, { x: 0.09, y: 0.06, yaw: 0.12 },
  { x: -0.04, y: -0.09, yaw: 0.4 }, { x: 0.07, y: -0.02, yaw: -0.18 }, { x: -0.1, y: 0.08, yaw: 0.28 },
  { x: 0.03, y: 0.1, yaw: -0.42 }, { x: -0.06, y: -0.05, yaw: 0.16 },
] as const;
export function towerPose(i: number) {
  const j = TOWER_JITTER[i % TOWER_JITTER.length]!;
  return { x: j.x, y: ARENA.cy + j.y, z: COIN.thickness * (i + 0.5), qx: 0, qy: Math.sin(j.yaw / 2), qz: 0, qw: Math.cos(j.yaw / 2) };
}
export const towerHeight = CFG.match.towerSize * COIN.thickness;
export function clampLaunchPose(x: number, y: number, soft = false) {
  const distance = (Math.abs(x) ** LAUNCH.cornerPower + Math.abs(y) ** LAUNCH.cornerPower) ** (1 / LAUNCH.cornerPower);
  if (distance === 0) return { x, y };
  const knee = 1 - LAUNCH.softEdge;
  const edge = soft && distance > knee
    ? knee + LAUNCH.softEdge * (1 - Math.exp(-(distance - knee) / LAUNCH.softEdge))
    : Math.min(1, distance);
  return { x: x * edge / distance, y: y * edge / distance };
}

export function launchPoint(x: number, y: number) {
  const pose = clampLaunchPose(x, y);
  return { x: pose.x * LAUNCH.halfW, y: LAUNCH.depth,
    z: LAUNCH.z - pose.y * (pose.y < 0 ? LAUNCH.maxZ - LAUNCH.z : LAUNCH.z - LAUNCH.minZ) };
}

export function launchHeightToInput(z: number) {
  return (LAUNCH.z - z) / (z > LAUNCH.z ? LAUNCH.maxZ - LAUNCH.z : LAUNCH.z - LAUNCH.minZ);
}
export const powerProgress = (power: number) =>
  Math.min(1, Math.max(0, (power - INPUT_LIMITS.minPower) / (INPUT_LIMITS.maxPower - INPUT_LIMITS.minPower)));
export const throwSpeed = (power: number) =>
  THROW.vMin + (THROW.vMax - THROW.vMin) * powerProgress(power) ** THROW.powerCurve;
export const angleToTower = (lx: number, ly: number, z: number = LAUNCH.z) => {
  const from = projectArena(lx, ly, z), target = projectArena(0, THROW.targetDepth, towerHeight + COIN.thickness * 0.77);
  return Math.min(INPUT_LIMITS.maxAngle, Math.max(-INPUT_LIMITS.maxAngle,
    Math.atan2((target.x - from.x) * ARENA_CAMERA_TILT, target.y - from.y)));
};

export interface PathPoint { x: number; y: number; z: number; t: number }
export const halfHeight = (tilt: number) => COIN.radius * Math.sin(tilt * Math.PI / 2) + COIN.thickness / 2 * Math.cos(tilt * Math.PI / 2);

// La potencia determina la velocidad. Este eje recto termina al primer contacto.
export function launchMotion(x: number, y: number, angle: number, power: number, tilt: number, release?: ReleasePose, height: number = LAUNCH.z) {
  const speed = throwSpeed(power);
  const z = height + (release?.lift ?? 0);
  const toCameraY = ARENA_CAMERA.distance * ARENA_CAMERA_TILT - z;
  const toCameraZ = ARENA.cy + ARENA_CAMERA.distance * cameraCos - y;
  const elevation = Math.atan2(toCameraY, toCameraZ);
  const horizontal = Math.PI / 2 - LAUNCH_ORIENTATION.horizontalDegrees * Math.PI / 180 - elevation;
  const vertical = Math.PI / 2 - elevation;
  const pitch = horizontal + (vertical - horizontal) * tilt + (release?.pitch ?? 0);
  const roll = release?.roll ?? 0;
  const yaw = -x / LAUNCH.halfW * tilt * LAUNCH_ORIENTATION.verticalYawDegrees * Math.PI / 180;
  const normalY = Math.cos(pitch) * Math.cos(roll);
  const extent = Math.sqrt(Math.max(0, 1 - normalY ** 2)) * COIN.radius + Math.abs(normalY) * COIN.thickness / 2;
  const drop = z - towerHeight - extent;
  const depth = THROW.targetDepth - y;
  const origin = projectArena(x, y, z), target = projectArena(0, THROW.targetDepth, z - drop);
  const targetX = origin.x + Math.tan(angle) * (target.y - origin.y) / ARENA_CAMERA_TILT;
  const lateral = (targetX - ARENA_CAMERA.cx) / (ARENA_CAMERA.unit * perspectiveScale(THROW.targetDepth, z - drop)) - x;
  const flight = Math.hypot(lateral, depth, drop) / speed;
  const pc = Math.cos(pitch / 2), ps = Math.sin(pitch / 2);
  const rc = Math.cos(roll / 2), rs = Math.sin(roll / 2);
  const yc = Math.cos(yaw / 2), ys = Math.sin(yaw / 2);
  const rotation = {
    x: yc * ps * rc + ys * pc * rs, y: ys * pc * rc - yc * ps * rs,
    z: yc * pc * rs - ys * ps * rc, w: yc * pc * rc + ys * ps * rs,
  };
  const spin = 4 + power * (8 + 4 * tilt);
  const nx = -Math.sin(roll), nz = Math.sin(pitch) * Math.cos(roll);
  const angular = { x: spin * (nx * Math.cos(yaw) + nz * Math.sin(yaw)), y: spin * normalY, z: spin * (nz * Math.cos(yaw) - nx * Math.sin(yaw)) };
  return { rotation, angular, spin, x, y, z, vx: lateral / flight, vy: depth / flight, vz: -drop / flight, flight, extent };
}

/** First-flight preview using the same initial pose, speed and spin as Rapier. */
export function freeFlightFrame(m: ReturnType<typeof launchMotion>, t: number) {
  const angle = m.spin * (1 - Math.exp(-THROW.angularDamping * t)) / THROW.angularDamping / 2;
  const c = Math.cos(angle), s = Math.sin(angle), q = m.rotation;
  return {
    x: m.x + m.vx * t, y: m.y + m.vy * t, z: m.z + m.vz * t,
    flip: 0, qx: q.x * c - q.z * s, qy: q.y * c + q.w * s,
    qz: q.z * c + q.x * s, qw: q.w * c - q.y * s,
  };
}

export function slammerPath(x: number, y: number, angle: number, power: number, every = 2, maxTicks = 720, tilt = 0, release?: ReleasePose, height: number = LAUNCH.z): PathPoint[] {
  const m = launchMotion(x, y, angle, power, tilt, release, height), path: PathPoint[] = [];
  for (let tick = 0; tick <= maxTicks; tick += Math.max(1, every)) {
    const t = Math.min(tick * THROW.dt, (m.extent - m.z) / m.vz);
    path.push({ x: x + m.vx * t, y: y + m.vy * t, z: m.z + m.vz * t, t });
    if (m.z + m.vz * t <= m.extent + 1e-9) break;
  }
  return path;
}

// Separación entre el cilindro en vuelo y la torre. De canto su eje es paralelo a Y.
function towerGap(p: PathPoint, tilt: number) {
  if (tilt === 0) return Math.max(Math.hypot(p.x, p.y - ARENA.cy) - 2 * COIN.radius, p.z - COIN.thickness / 2 - towerHeight);
  const a = tilt * Math.PI / 2, dy = Math.abs(p.y - ARENA.cy);
  const reach = COIN.radius * Math.cos(a) + COIN.thickness / 2 * Math.sin(a);
  const vertical = Math.max(0, p.z - towerHeight - COIN.thickness / 2 * Math.cos(a));
  const width = Math.sqrt(Math.max(0, COIN.radius ** 2 - vertical ** 2));
  return Math.max(p.z - halfHeight(tilt) - towerHeight,
    Math.hypot(Math.max(0, Math.abs(p.x) - width * Math.sin(a)), Math.max(0, dy - reach * Math.sin(a))) - COIN.radius * (1 + Math.cos(a)));
}

export function pathImpact(path: PathPoint[], tilt = 0): PathPoint | null {
  for (let i = 0; i < path.length; i++) {
    const b = path[i]!;
    if (towerGap(b, tilt) > 0) continue;
    if (!i) return b;
    const a = path[i - 1]!;
    const at = (k: number) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, t: a.t + (b.t - a.t) * k });
    let lo = 0, hi = 1;
    for (let j = 0; j < 12; j++) {
      const mid = (lo + hi) / 2;
      if (towerGap(at(mid), tilt) > 0) lo = mid;
      else hi = mid;
    }
    return at(hi);
  }
  return null;
}
