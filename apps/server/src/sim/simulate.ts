import { ARENA, INPUT_LIMITS, LAUNCH, THROW, launchPoint, throwSpeed, type Keyframe, type SimEvent, type SimResult, type ThrowInput } from '@aguro/shared';
import { mulberry32 } from './rng.js';

/**
 * Simulación 2.5D autoritativa de UNA tirada. Unidades: 1 u = diámetro de tazo.
 * Plano de suelo (x,y) + altura z, la torre en el origen y el tirador en y<0. Timestep fijo => determinista dado (seed, input).
 * El tazo vuela desde el punto elegido en la dirección elegida (misma integración que `slammerPath` en shared, que usa el
 * cliente para la línea de tiro). Simplificación declarada: no hay colisión tazo-tazo en vuelo; el impacto reparte impulsos
 * por altura en la torre (más arriba = más energía), con jitter del RNG sembrado.
 * Inclinación (tilt), coeficientes de diseño en TILT:
 *  - de base (0): reparte la energía por toda la pila (mueve más tazos) y los hace girar de forma caótica (cara casi a la suerte);
 *  - de canto (1): concentra la energía en los de arriba (mueve menos) pero los hace girar de forma controlada (se dan vuelta más seguido);
 *  - inclinado (0..1): mezcla continua entre ambos.
 */
export const SIM = { dt: 1 / 60, keyEvery: 2, maxTicks: 300, towerSize: 5 } as const;
export const TILT = {
  base: [0.3, 0.12],   // piso de energía de los tazos de abajo: de base -> de canto
  shape: [2, 3],       // cuánto se concentra la energía en los de arriba (exponente de la altura)
  boost: 0.15,         // de canto pega un poco más fuerte en los de arriba
  lateral: 0.3,        // de canto los dispersa más lejos
  ctrlSpin: 0.55,        // 0..1: cuánto del giro de los tazos pasa a ser "controlado" (medio giro) cuando tilt=1
} as const;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

interface Body { id: string; x: number; y: number; z: number; vx: number; vy: number; vz: number; th: number; w: number; frames: Keyframe[]; settled: boolean }
const body = (id: string, x: number, y: number, z = 0): Body => ({ id, x, y, z, vx: 0, vy: 0, vz: 0, th: 0, w: 0, frames: [], settled: false });

export class InvalidInput extends Error {}
export function validateInput(i: unknown): ThrowInput {
  const o = i as Partial<ThrowInput> | null;
  if (!o || typeof o !== 'object') throw new InvalidInput('input');
  const f = (v: unknown, lo: number, hi: number, name: string) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new InvalidInput(name);
    return Math.min(hi, Math.max(lo, v));
  };
  return {
    x: f(o.x, -1, 1, 'x'), y: f(o.y, -1, 1, 'y'), tilt: f(o.tilt, 0, 1, 'tilt'),
    angle: f(o.angle, -INPUT_LIMITS.maxAngle, INPUT_LIMITS.maxAngle, 'angle'),
    power: f(o.power, INPUT_LIMITS.minPower, INPUT_LIMITS.maxPower, 'power'),
  };
}

/** Tirada por defecto cuando vence el timer: potencia mínima, desde el centro y derecho hacia la torre. */
export const TIMEOUT_INPUT: ThrowInput = { x: 0, y: 0, tilt: 0, angle: 0, power: INPUT_LIMITS.minPower };

export function simulate(seed: number, rawInput: ThrowInput): SimResult {
  const input = validateInput(rawInput);
  const rng = mulberry32(seed);
  const { dt } = SIM, { g } = THROW;

  const tower = Array.from({ length: SIM.towerSize }, (_, i) => body(`t${i}`, (rng() - 0.5) * 0.06, (rng() - 0.5) * 0.06));
  const lp = launchPoint(input.x, input.y);
  const slam = body('slammer', lp.x, lp.y, LAUNCH.z);
  const v0 = throwSpeed(input.power);
  slam.vx = Math.sin(input.angle) * v0; slam.vy = Math.cos(input.angle) * v0; slam.vz = THROW.slamVz;
  const all = [slam, ...tower];

  const events: SimEvent[] = [];
  let impacted = false;
  let lastRec = -1;
  const rec = (tick: number, force = false) => {
    if ((tick % SIM.keyEvery && !force) || tick === lastRec) return;
    lastRec = tick;
    const t = Math.round(tick * dt * 1000);
    for (const b of all) b.frames.push({ t, x: r3(b.x), y: r3(b.y), z: r3(b.z), flip: r3(b.th) });
  };
  rec(0);

  let tick = 0;
  for (; tick < SIM.maxTicks; tick++) {
    const tMs = Math.round(tick * dt * 1000);

    if (!impacted && Math.hypot(slam.x, slam.y) < THROW.hitRadius && slam.z < THROW.hitMaxZ) {
      impacted = true;
      const vs = Math.hypot(slam.vx, slam.vy) || 1e-6;
      events.push({ t: tMs, type: 'impact', strength: Math.min(1, vs / THROW.vMax), x: slam.x, y: slam.y });
      const eff = 1 - 0.3 * Math.min(1, Math.hypot(slam.x, slam.y) / THROW.hitRadius); // pegar al centro transmite más energía
      const T = input.tilt, base = lerp(TILT.base[0], TILT.base[1], T), shape = lerp(TILT.shape[0], TILT.shape[1], T), lat = 1 + TILT.lateral * T;
      tower.forEach((b, i) => {
        const h = (i + 1) / SIM.towerSize; // altura relativa en la pila
        const imp = vs * (base + (1 - base) * h ** shape) * (1 + TILT.boost * T * h) * eff * (0.6 + 0.8 * rng());
        if (imp < 4.5) return; // no alcanza a moverlo
        const rx = b.x - slam.x, ry = b.y - slam.y, rl = Math.hypot(rx, ry) || 1;
        const mx = 0.65 * (slam.vx / vs) + 0.35 * (rx / rl) + (rng() - 0.5) * 0.5;
        const my = 0.65 * (slam.vy / vs) + 0.35 * (ry / rl) + (rng() - 0.5) * 0.5;
        const ml = Math.hypot(mx, my) || 1;
        b.vx = (mx / ml) * imp * 0.35 * lat; b.vy = (my / ml) * imp * 0.35 * lat;
        b.vz = imp * (0.30 + 0.12 * rng());
        const wChaos = imp * (0.55 + 0.9 * rng());                                  // giro caótico: la cara cae casi a la suerte
        const wCtrl = (Math.PI * (0.75 + 0.5 * rng())) / ((2 * b.vz) / g);           // ~medio giro en el vuelo: se da vuelta seguro
        b.w = lerp(wChaos, wCtrl, T * TILT.ctrlSpin);
      });
      // el tazo pierde energía al pegar
      slam.vx *= 0.25; slam.vy *= 0.25; slam.vz = Math.max(slam.vz, 0) * 0.3 + 1.5;
      slam.w = (rng() < 0.5 ? -1 : 1) * (9 + 14 * Math.min(1, vs / THROW.vMax)); // el rebote lo hace girar: más fuerte, más vueltas
    }

    for (const b of all) {
      if (b.settled || (b.id !== 'slammer' && !impacted)) continue; // la torre espera el impacto
      b.x += b.vx * dt; b.y += b.vy * dt;
      if (impacted) { // la plataforma es un recinto: al llegar al borde el tazo rebota hacia adentro
        const nx = b.x / ARENA.rx, ny = (b.y - ARENA.cy) / ARENA.ry, d = Math.hypot(nx, ny);
        if (d > 1) {
          const gx = nx / ARENA.rx, gy = ny / ARENA.ry, gl = Math.hypot(gx, gy) || 1, ux = gx / gl, uy = gy / gl; // normal hacia afuera
          b.x = nx / d * ARENA.rx; b.y = ARENA.cy + ny / d * ARENA.ry;
          const vn = b.vx * ux + b.vy * uy;
          if (vn > 0) { b.vx -= (1 + ARENA.bounce) * vn * ux; b.vy -= (1 + ARENA.bounce) * vn * uy; if (vn > 1.5) events.push({ t: tMs, type: 'land', strength: Math.min(1, vn / 14), x: b.x, y: b.y }); }
        }
      }
      if (b.z > 0 || b.vz > 0) {
        b.vz -= g * dt; b.z += b.vz * dt; b.th += b.w * dt;
        if (b.z <= 0) {
          b.z = 0;
          if (b.vz < -1.2) {
            events.push({ t: tMs, type: 'land', strength: Math.min(1, -b.vz / 12), x: b.x, y: b.y });
            b.vz = -b.vz * THROW.restitution; b.w *= 0.5; { const bk = b.id === 'slammer' ? THROW.slamBounce : 0.65; b.vx *= bk; b.vy *= bk; }
          } else b.vz = 0;
        }
      }
      if (b.z === 0 && b.vz === 0) {
        const k = Math.max(0, 1 - (b.id === 'slammer' ? THROW.slamDrag : THROW.groundDrag) * dt);
        b.vx *= k; b.vy *= k; b.w *= 0.8;
        const target = Math.round(b.th / Math.PI) * Math.PI; // la cara se decide al apoyar
        if (Math.abs(b.w) < 2.5) { b.th += (target - b.th) * 0.35; b.w = 0; }
        if (Math.hypot(b.vx, b.vy) < 0.08 && Math.abs(target - b.th) < 0.01) { b.th = target; b.vx = b.vy = 0; b.settled = true; }
      }
    }
    rec(tick + 1);
    if (impacted ? all.every((b) => b.settled) : slam.settled) { tick++; break; }
  }

  // cierre forzado si se agotó el tiempo
  for (const b of tower) if (!b.settled) { b.th = Math.round(b.th / Math.PI) * Math.PI; b.z = 0; }
  rec(tick, true);

  const faceUp = tower.map((b) => Math.abs(Math.round(b.th / Math.PI)) % 2 === 1);
  return {
    seed, dtMs: dt * 1000 * SIM.keyEvery, durationMs: Math.round(tick * dt * 1000),
    entities: all.map((b) => ({ id: b.id, frames: b.frames })),
    faceUp, faceUpCount: faceUp.filter(Boolean).length, events, tilt: input.tilt,
  };
}
const r3 = (n: number) => Math.round(n * 1000) / 1000;
