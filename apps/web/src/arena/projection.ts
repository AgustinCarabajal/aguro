/**
 * La plataforma (public/arena/platform.png, 1344x756) va centrada y pegada abajo del canvas, y la torre se apoya en el
 * emblema central de la plataforma (píxel 672,380 de la imagen). De ahí salen el centro de la proyección y la escala.
 */
const W = 480, H = 640;
export const PLATFORM = { imgW: 1344, imgH: 756, focusX: 672, focusY: 380, scale: W / 1344 } as const;

/**
 * Proyección 2.5D: plano de suelo (x,y) + altura z -> pantalla. Compartida por escena y guías.
 * `tilt` = achatado del plano de suelo (el de la plataforma, ~0.42); `discTilt` = achatado con el que se dibujan los tazos (más
 * grueso que el suelo para que se lea la ilustración).
 */
export const VIEW = {
  w: W, h: H, cx: PLATFORM.focusX * PLATFORM.scale, cy: H - (PLATFORM.imgH - PLATFORM.focusY) * PLATFORM.scale - 0,
  unit: 58, tilt: 0.42, discTilt: 0.55, zLift: 38, zScale: 0.35,
} as const;
export const toScreen = (x: number, y: number, z = 0) => ({ x: VIEW.cx + x * VIEW.unit, y: VIEW.cy + y * VIEW.unit * VIEW.tilt - z * VIEW.zLift });
export const fromScreenGround = (sx: number, sy: number) => ({ x: (sx - VIEW.cx) / VIEW.unit, y: (sy - VIEW.cy) / (VIEW.unit * VIEW.tilt) });
