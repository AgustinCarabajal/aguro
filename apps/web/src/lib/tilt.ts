/**
 * Efecto "tilt" al pasar el mouse: cualquier elemento con `data-tilt` se inclina hacia el puntero y muestra un brillo.
 * Delegado en `document` (un solo listener), así sirve para elementos que React crea después (sobres, tazos, colección).
 * Solo con mouse/lápiz: en táctil no hay hover y se evita interferir con el scroll.
 */
const MAX = 14; // grados de inclinación máxima
let cur: HTMLElement | null = null;

function reset(el: HTMLElement) { el.style.removeProperty('--rx'); el.style.removeProperty('--ry'); el.style.removeProperty('--gx'); el.style.removeProperty('--gy'); el.style.removeProperty('--nx'); el.style.removeProperty('--la'); el.style.removeProperty('--ny'); el.removeAttribute('data-tilting'); }

export function installTilt() {
  if (typeof window === 'undefined' || (window as any).__tilt) return; (window as any).__tilt = true;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    const el = (e.target as Element | null)?.closest<HTMLElement>('[data-tilt]') ?? null;
    if (cur && cur !== el) reset(cur);
    cur = el; if (!el) return;
    const r = el.getBoundingClientRect(), px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
    el.setAttribute('data-tilting', '');
    el.style.setProperty('--ry', `${((px - 0.5) * 2 * MAX).toFixed(2)}deg`);
    el.style.setProperty('--rx', `${((0.5 - py) * 2 * MAX).toFixed(2)}deg`);
    el.style.setProperty('--nx', ((px - 0.5) * 2).toFixed(3)); el.style.setProperty('--ny', ((py - 0.5) * 2).toFixed(3)); // -1..1: dirección del puntero (relieve de ficha)
    el.style.setProperty('--la', `${((Math.atan2(px - 0.5, 0.5 - py) * 180) / Math.PI).toFixed(1)}deg`); // ángulo (0 = arriba, horario) hacia el puntero: dónde brilla el canto
    el.style.setProperty('--gx', `${(px * 100).toFixed(1)}%`); el.style.setProperty('--gy', `${(py * 100).toFixed(1)}%`);
  }, { passive: true });
  document.addEventListener('pointerout', (e) => { if (cur && !cur.contains(e.relatedTarget as Node | null)) { reset(cur); cur = null; } }, { passive: true });
  window.addEventListener('blur', () => { if (cur) { reset(cur); cur = null; } });
}
