import { ARENA_CAMERA, projectArena } from '@aguro/shared';

export const SCENERY = {
  url: '/arena/arena-bg.webp',
  width: 941, height: 1672, designWidth: 480, // calibran el balanceo del tazo; no son el tamaño del PNG
  disc: { x: 541, y: 891, width: 754 },
} as const;
export const VIEW = {
  ...ARENA_CAMERA, discTilt: ARENA_CAMERA.tilt,
  zLift: ARENA_CAMERA.unit * Math.sqrt(1 - ARENA_CAMERA.tilt ** 2),
};
export const toScreen = projectArena;

export function paintArena(ctx: CanvasRenderingContext2D, art: HTMLImageElement | null) {
  ctx.fillStyle = '#8eacf0';
  ctx.fillRect(0, 0, VIEW.w, VIEW.h);
  if (!art) return;
  // Escala uniforme mínima que cubre todo el canvas dejando el centro del anillo bajo la torre: sin bordes extendidos ni desenfoques.
  const { x: dx, y: dy } = SCENERY.disc;
  const scale = Math.max(VIEW.cx / dx, (VIEW.w - VIEW.cx) / (art.width - dx), VIEW.cy / dy, (VIEW.h - VIEW.cy) / (art.height - dy));
  ctx.filter = 'saturate(1.4) contrast(1.12) brightness(1.02)'; // colores más vivos y con más contraste
  ctx.drawImage(art, VIEW.cx - dx * scale, VIEW.cy - dy * scale, art.width * scale, art.height * scale);
  ctx.filter = 'none';
}
