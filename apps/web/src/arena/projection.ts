import { ARENA_CAMERA, DECK, projectArena } from '@aguro/shared';

export const SCENERY = {
  url: '/arena/' + encodeURIComponent('Arena pastel con cúpula felina.png'),
  width: 941, height: 1672, designWidth: 480,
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
  // One uniform scale registers the photographed ring with the existing deck.
  const scale = 2 * DECK.radiusX / SCENERY.disc.width;
  const width = art.width * scale, height = art.height * scale;
  const x = VIEW.cx - SCENERY.disc.x * scale, y = VIEW.cy - SCENERY.disc.y * scale;
  // Extend only the edge colors into the remaining frame, leaving the artwork intact.
  const edge = ctx.createLinearGradient(0, 0, 0, VIEW.h);
  edge.addColorStop(0, '#86a7ee');
  edge.addColorStop(Math.max(0.01, y / VIEW.h), '#89a9ef');
  edge.addColorStop(1, '#a6a0c1');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, VIEW.w, VIEW.h);
  ctx.save();
  ctx.filter = 'blur(8px)';
  ctx.drawImage(art, 0, art.height - 2, art.width, 2, -8, y + height - 14, VIEW.w + 16, VIEW.h - y - height + 28);
  ctx.drawImage(art, 0, 0, 2, art.height, -12, y, x + 24, height);
  ctx.drawImage(art, art.width - 2, 0, 2, art.height, x + width - 12, y, VIEW.w - x - width + 24, height);
  ctx.restore();
  ctx.drawImage(art, x, y, width, height);
}
