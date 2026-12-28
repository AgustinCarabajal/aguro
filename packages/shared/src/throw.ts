import { INPUT_LIMITS } from './protocol.js';

/** Zona desde donde se lanza y física del tazo lanzado. Unidades: 1 u = diámetro de tazo. Compartido cliente/servidor. */
export const LAUNCH = { halfW: 3.4, midY: -17, halfH: 2.6, z: 0.2 } as const;
/** Piso de la plataforma (elipse en el plano de suelo, centro (0,y)). Los tazos de la torre rebotan contra su borde. */
export const ARENA = { cy: 1.0, rx: 3.3, ry: 3.2, bounce: 0.55 } as const;
export const THROW = { vMin: 14, vMax: 34, slamVz: 6, g: 30, groundDrag: 7, slamDrag: 1.2, slamBounce: 0.92, restitution: 0.35, hitRadius: 1.0, hitMaxZ: 0.9 } as const;

/** (x,y) normalizados -1..1 -> punto del plano de suelo. +y apunta hacia la torre (que está en el origen). */
export const launchPoint = (x: number, y: number) => ({ x: x * LAUNCH.halfW, y: LAUNCH.midY + y * LAUNCH.halfH });
export const throwSpeed = (power: number) => THROW.vMin + (THROW.vMax - THROW.vMin) * power;
/** Dirección que apunta al centro de la torre desde un punto de lanzamiento. */
export const angleToTower = (lx: number, ly: number) =>
  Math.min(INPUT_LIMITS.maxAngle, Math.max(-INPUT_LIMITS.maxAngle, Math.atan2(-lx, -ly)));

export interface PathPoint { x: number; y: number; z: number; t: number }

/**
 * Trayectoria del tazo lanzado SIN torre (vuelo, rebote y deslizamiento). Es la misma integración que usa el
 * simulador del servidor para el tazo, así que la previsualización de la línea de tiro es exacta hasta el impacto.
 * Muestrea cada `every` ticks de 1/60 s.
 */
export function slammerPath(x0: number, y0: number, angle: number, power: number, every = 2, maxTicks = 300): PathPoint[] {
  const dt = 1 / 60, v = throwSpeed(power);
  let x = x0, y = y0, z: number = LAUNCH.z, vx = Math.sin(angle) * v, vy = Math.cos(angle) * v, vz: number = THROW.slamVz;
  const out: PathPoint[] = [{ x, y, z, t: 0 }];
  for (let tick = 0; tick < maxTicks; tick++) {
    x += vx * dt; y += vy * dt;
    if (z > 0 || vz > 0) {
      vz -= THROW.g * dt; z += vz * dt;
      if (z <= 0) { z = 0; if (vz < -1.2) { vz = -vz * THROW.restitution; vx *= THROW.slamBounce; vy *= THROW.slamBounce; } else vz = 0; }
    }
    if (z === 0 && vz === 0) { const k = Math.max(0, 1 - THROW.slamDrag * dt); vx *= k; vy *= k; }
    if ((tick + 1) % every === 0) out.push({ x, y, z, t: (tick + 1) * dt });
    if (z === 0 && vz === 0 && Math.hypot(vx, vy) < 0.08) break;
  }
  return out;
}

/** Primer punto de la trayectoria que toca la torre (dentro del radio y a baja altura), o null si falla. */
export function pathImpact(path: PathPoint[]): PathPoint | null {
  return path.find((p) => Math.hypot(p.x, p.y) < THROW.hitRadius && p.z < THROW.hitMaxZ) ?? null;
}
