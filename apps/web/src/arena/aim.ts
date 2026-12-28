import { INPUT_LIMITS } from '@aguro/shared';
import { VIEW } from './projection';

/** Tirón del mouse, en píxeles de pantalla. Menos de MIN_PULL = no es un tiro (cancela); MAX_PULL = potencia máxima. */
export const MIN_PULL = 16, MAX_PULL = 150;

/**
 * Como un taco de billar / una gomera: se arrastra HACIA ATRÁS y el tazo sale hacia el lado opuesto.
 * (dx,dy) = desplazamiento del mouse desde donde se apretó. La dirección se mide en el plano de suelo (deshaciendo el achatado
 * 2.5D), así tirar recto hacia arriba en pantalla = tiro recto hacia la torre. La potencia crece con el largo del tirón.
 */
export function aimFromPull(dx: number, dy: number): { angle: number; power: number; len: number } | null {
  const len = Math.hypot(dx, dy);
  if (!Number.isFinite(len) || len < MIN_PULL) return null;
  const gx = -dx / VIEW.unit, gy = -dy / (VIEW.unit * VIEW.tilt);
  const angle = Math.min(INPUT_LIMITS.maxAngle, Math.max(-INPUT_LIMITS.maxAngle, Math.atan2(gx, gy)));
  const t = Math.min(1, (len - MIN_PULL) / (MAX_PULL - MIN_PULL));
  return { angle, power: INPUT_LIMITS.minPower + (INPUT_LIMITS.maxPower - INPUT_LIMITS.minPower) * t, len };
}

export const tiltName = (t: number) => (t < 0.2 ? 'De base' : t > 0.8 ? 'De canto' : 'Inclinado');
