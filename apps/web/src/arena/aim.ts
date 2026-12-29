import { INPUT_LIMITS } from '@aguro/shared';
import { VIEW } from './projection';

/** Tirón del mouse, en píxeles de pantalla. Menos de MIN_PULL = no es un tiro (cancela); MAX_PULL = potencia máxima. */
export const MIN_PULL = 16, MAX_PULL = 150;

/**
 * El tazo viaja hacia el punto donde está el mouse: la dirección va desde el tazo (`from`, en pantalla) hasta el puntero (`to`),
 * medida igual que `angleToTower` (deshaciendo el achatado 2.5D). La potencia crece con el largo del arrastre (dx,dy) desde donde se apretó.
 */
export function aimAtPoint(from: { x: number; y: number }, to: { x: number; y: number }, dx: number, dy: number): { angle: number; power: number; len: number } | null {
  const len = Math.hypot(dx, dy);
  if (!Number.isFinite(len) || len < MIN_PULL) return null;
  const angle = Math.atan2((to.x - from.x) * VIEW.tilt, to.y - from.y);
  if (!Number.isFinite(angle)) return null;
  const t = Math.min(1, (len - MIN_PULL) / (MAX_PULL - MIN_PULL));
  return { angle: Math.min(INPUT_LIMITS.maxAngle, Math.max(-INPUT_LIMITS.maxAngle, angle)), power: INPUT_LIMITS.minPower + (INPUT_LIMITS.maxPower - INPUT_LIMITS.minPower) * t, len };
}

export const tiltName = (t: number) => (t < 0.2 ? 'De base' : t > 0.8 ? 'De canto' : 'Inclinado');
