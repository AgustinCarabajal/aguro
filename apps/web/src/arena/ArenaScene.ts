import Phaser from 'phaser';
import { INPUT_LIMITS, LAUNCH, THROW, launchPoint, pathImpact, slammerPath, type Keyframe, type SimResult } from '@aguro/shared';
import { PLATFORM, fromScreenGround, toScreen, VIEW } from './projection';
import { aimFromPull } from './aim';
import type { ArenaApi, ArenaCallbacks, ArenaTextures, ArenaView } from './bridge';

const TOWER = 5, R_PX = VIEW.unit * 0.5 * 1.3; // 1.3 = tazos más grandes para que se aprecien en mobile
const REBUILD_DELAY = 1300;                      // ms mostrando cómo quedó la torre antes de rearmarla
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** PRUEBA: todos los tazos (lanzado y torre) usan esta imagen. Poné null para volver a las imágenes reales. */
const TEST_TAZO: string | null = '/arena/test-tazo.png';       // cara de arriba (y tazo lanzado)
const TEST_BACK = '/arena/test-tazo-back.png';                    // dorso (logo Aguro)

interface Actor { sprite: Phaser.GameObjects.Image; shadow: Phaser.GameObjects.Image; edge: Phaser.GameObjects.Image; id: string; cm: number; front: string; rarity: string | null }

/**
 * Escena de render + input. NO decide resultados. React maneja los 2 pasos (ubicar y rotar -> apuntar y lanzar) y le pasa
 * la vista (`setView`); la escena dibuja el tazo y las guías, traduce el mouse/touch a gestos (`onPlace/onAim/onThrow`)
 * y reproduce los keyframes autoritativos del servidor interpolando z / flip / (x,y).
 */
export class ArenaScene extends Phaser.Scene implements ArenaApi {
  private actors = new Map<string, Actor>();
  private guide!: Phaser.GameObjects.Graphics;
  private view: ArenaView = { mode: 'idle', pose: { x: 0, y: 0, tilt: 0 }, angle: null };
  /** Gesto en curso: mover el tazo (se agarró el tazo) o tirar hacia atrás (se apretó en el vacío). */
  private drag: null | { kind: 'move'; off: { x: number; y: number } } | { kind: 'pull'; ax: number; ay: number; px: number; py: number } = null;
  private hint?: Phaser.GameObjects.Text;
  private powerLabel?: Phaser.GameObjects.Text;
  private trail?: Phaser.GameObjects.Particles.ParticleEmitter;
  private tiltVis = 0;
  private slammerUrl: string | null | undefined;
  private muted = false;
  private rebuildToken = 0;
  /** Reproducción: `clock` es el tiempo de la simulación (ms); avanza más lento un instante al pegar (hit-stop). */
  private play: { sim: SimResult; clock: number; resolve: () => void; ev: number; slowMs: number; impacted: boolean } | null = null;

  constructor(private cb: ArenaCallbacks, private tex: ArenaTextures) { super('arena'); }

  // ───────── carga con fallback procedural (nunca bloquea el duelo) ─────────
  preload() {
    this.load.on('loaderror', () => {});
    this.load.crossOrigin = 'anonymous'; // imágenes remotas (cdn.myanimelist.net): sin CORS el canvas WebGL no las puede usar
    this.load.image('back', TEST_TAZO ? TEST_BACK : this.tex.back);
    this.load.image('bg', '/arena/bg.jpg');               // fondo: ocupa todo el canvas
    this.load.image('platform', '/arena/platform.png');   // plataforma centrada y abajo, la torre va encima
    if (TEST_TAZO ?? this.tex.tower) this.load.image('front', (TEST_TAZO ?? this.tex.tower)!);
  }

  create() {
    this.ensureTexture('back', '#4c1d95', '#1e1b4b', 'A');
    this.ensureTexture('front', '#f59e0b', '#b45309', '★');
    this.ensureTexture('slammer', '#38bdf8', '#075985', 'S');
    this.makeSoftTextures();
    this.drawArena();
    this.guide = this.add.graphics().setDepth(5000);
    this.hint = this.add.text(VIEW.w / 2, VIEW.h - 10, '', { fontSize: '11px', color: '#e9e5ff', align: 'center', backgroundColor: '#000000aa', padding: { x: 6, y: 3 } }).setOrigin(0.5, 1).setDepth(7000).setVisible(false);
    this.powerLabel = this.add.text(0, 0, '', { fontSize: '10px', color: '#fde68a', backgroundColor: '#00000099', padding: { x: 5, y: 1 } }).setOrigin(0.5, 1).setDepth(7000).setVisible(false);
    this.trail = this.add.particles(0, 0, 'spark', { lifespan: 320, speed: { min: 4, max: 28 }, scale: { start: 1.15, end: 0 }, alpha: { start: 0.9, end: 0 }, tint: [0x7dd3fc, 0xffffff, 0xc4b5fd], emitting: false }).setDepth(5900);
    for (let i = 0; i < TOWER; i++) this.actors.set(`t${i}`, this.makeActor(`t${i}`, 'back'));
    this.actors.set('slammer', this.makeActor('slammer', 'slammer'));
    this.resetBoard();
    this.events.on(Phaser.Scenes.Events.POST_UPDATE, () => this.syncEdges());
    this.bindInput();
    this.setSlammer(this.tex.slammer);
    this.render();
    this.cb.onReady?.(this);
  }

  private ensureTexture(key: string, c1: string, c2: string, label: string) {
    if (this.textures.exists(key)) return;
    const d = 256, tex = this.textures.createCanvas(key, d, d)!, ctx = tex.getContext();
    const gr = ctx.createRadialGradient(d * 0.38, d * 0.34, 10, d / 2, d / 2, d / 2);
    gr.addColorStop(0, c1); gr.addColorStop(1, c2);
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(d / 2, d / 2, d / 2 - 2, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.lineWidth = 8; ctx.setLineDash([22, 14]); ctx.beginPath(); ctx.arc(d / 2, d / 2, d / 2 - 34, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]); ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.font = 'bold 120px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, d / 2, d / 2 + 6);
    tex.refresh();
  }
  private makeSoftTextures() {
    const mk = (key: string, draw: (g: Phaser.GameObjects.Graphics) => void, w: number, h: number) => {
      if (this.textures.exists(key)) return; const g = this.make.graphics({ x: 0, y: 0 }, false); draw(g); g.generateTexture(key, w, h); g.destroy();
    };
    mk('shadow', (g) => { for (let i = 8; i > 0; i--) g.fillStyle(0x000000, 0.07).fillEllipse(32, 20, 8 * i, 4.6 * i); }, 64, 40);
    mk('edgeDisc', (g) => { g.fillStyle(0xffffff, 1).fillCircle(32, 32, 32); }, 64, 64);
    mk('spark', (g) => { g.fillStyle(0xffffff, 1).fillCircle(4, 4, 4); }, 8, 8);
  }

  private drawArena() {
    const { w, h } = VIEW;
    if (this.textures.exists('bg')) { // "cover" pegado abajo: llena todo el canvas y deja ver las tribunas detrás de la plataforma
      const bg = this.add.image(w / 2, h, 'bg').setOrigin(0.5, 1).setDepth(-10), s = Math.max(w / bg.width, h / bg.height);
      bg.setScale(s);
    } else this.add.rectangle(w / 2, h / 2, w, h, 0x120b2e).setDepth(-10);
    if (this.textures.exists('platform')) { // centrada y abajo; el ancho = el del canvas
      this.add.image(w / 2, h, 'platform').setOrigin(0.5, 1).setScale(PLATFORM.scale).setDepth(-9);
    } else { // respaldo si no están las imágenes
      const g = this.add.graphics().setDepth(-9);
      g.fillStyle(0x1d1245, 1).fillEllipse(VIEW.cx, VIEW.cy + 20, w * 0.96, h * 0.4);
      g.lineStyle(3, 0x7c3aed, 0.55).strokeEllipse(VIEW.cx, VIEW.cy + 20, w * 0.96, h * 0.4);
    }
  }

  private makeActor(id: string, tex: string): Actor {
    const shadow = this.add.image(0, 0, 'shadow').setAlpha(0.55);
    const sprite = this.add.image(0, 0, tex);
    sprite.setDisplaySize(R_PX * 2, R_PX * 2);
    const edge = this.add.image(0, 0, 'edgeDisc').setTint(0x4a3a6e); // el "canto" del tazo: disco sólido debajo para dar grosor
    return { sprite, shadow, edge, id, cm: 1, front: 'front', rarity: null };
  }

  /** Color del canto del tazo lanzado según su rareza (mítico = perlado holográfico animado). */
  private rarity: string | null = null;
  private edgeColor(rarity: string | null): number {
    switch (rarity) {
      case 'common': return 0xb8bfc9; case 'uncommon': return 0x8ee6ac; case 'rare': return 0x93c0ff;
      case 'epic': return 0xc9adff; case 'legendary': return 0xffdc82;
      case 'mythic': { // perlado holográfico: recorre pasteles (rosa, lila, celeste, menta, durazno) con brillo blanco
        const P = [0xffd6ec, 0xe4d4ff, 0xc4e8ff, 0xffffff, 0xc9f7e6, 0xfff0cf], t = (this.time.now / 700) % P.length, i = Math.floor(t), f = t - i;
        const a = P[i]!, b = P[(i + 1) % P.length]!, ch = (sh: number) => Math.round(((a >> sh) & 255) * (1 - f) + ((b >> sh) & 255) * f);
        return (ch(16) << 16) | (ch(8) << 8) | ch(0);
      }
      default: return 0x4a3a6e;
    }
  }

  /** Cada frame: el canto copia posición, escala y alpha del tazo y asoma debajo (de base) o al costado (de canto): volumen. */
  private syncEdges() {
    const slam = this.actors.get('slammer'), t = this.tiltVis;
    for (const a of this.actors.values()) {
      const sp = a.sprite; a.edge.setVisible(sp.visible);
      if (!sp.visible) continue;
      const k = sp.scaleX / this.baseScale(a), isS = a === slam;
      const th = R_PX * 0.22 * k, down = th * Math.max(0.3, a.cm), side = th;
      const ox = isS ? side * t : 0, oy = isS ? down * (1 - t) : down;
      a.edge.setPosition(sp.x + ox, sp.y + oy).setDisplaySize(sp.displayWidth, sp.displayHeight).setAlpha(sp.alpha).setDepth(sp.depth - 0.5);
      a.edge.setTint(this.edgeColor(isS ? this.rarity : a.rarity));
    }
  }

  private baseScale(a: Actor) { return (R_PX * 2) / a.sprite.width; }

  /** Pinta un actor en (x,y,z,flip) con la proyección 2.5D. scaleY = cos(flip) alterna dorso/frente. */
  private place(id: string, k: Pick<Keyframe, 'x' | 'y' | 'z' | 'flip'>) {
    const a = this.actors.get(id)!, p = toScreen(k.x, k.y, k.z), g = toScreen(k.x, k.y, 0);
    const s = this.baseScale(a) * (1 + k.z * VIEW.zScale), cf = Math.cos(k.flip);
    const cm = Math.max(0.05, Math.abs(cf)), t = id === 'slammer' ? this.tiltVis : 0;
    a.cm = (1 - t) * cm + t;
    // de base el giro achata en vertical; de canto (vertical) el disco gira sobre su eje y se angosta en horizontal
    a.sprite.setPosition(p.x, p.y).setScale(s * (1 - 0.7 * t) * ((1 - t) + t * cm), s * VIEW.discTilt * (1 + 0.9 * t) * a.cm).setDepth(g.y + (k.z > 0 ? 400 : 0));
    if (id !== 'slammer') { a.sprite.setTexture(cf >= 0 ? 'back' : a.front) }
    const lift = 1 - Math.min(0.45, k.z * 0.22); // la sombra se achica y aclara con la altura
    a.shadow.setVisible(!(id === 'slammer' && t > 0.5)).setPosition(g.x, g.y + 4).setDepth(g.y - 1).setDisplaySize(R_PX * 2.2 * lift, R_PX * 1.05 * lift).setAlpha(0.6 * (1 - Math.min(0.7, k.z * 0.35)));
  }

  resetBoard() {
    this.play = null;
    for (let i = 0; i < TOWER; i++) { // pila visual: cada tazo un poco más arriba para insinuar altura
      this.place(`t${i}`, { x: 0, y: 0, z: i * 0.1, flip: 0 });
      this.actors.get(`t${i}`)!.sprite.setDepth(toScreen(0, 0).y + i);
    }
  }

  // ───────── tazo + guías ─────────
  /** El tazo en su punto de lanzamiento (el mío, o la previsualización del rival) y la guía del paso actual. */
  private render() {
    if (this.play) return;
    const v = this.view, placing = v.mode === 'place', aiming = v.mode === 'aim', active = placing || aiming;
    const lp = launchPoint(v.pose.x, v.pose.y), a = this.actors.get('slammer')!;
    this.tiltVis = v.pose.tilt;
    this.place('slammer', { x: lp.x, y: lp.y, z: LAUNCH.z, flip: 0 });
    a.sprite.setAlpha(!active && v.angle === null ? 0.8 : 1);
    this.hint?.setVisible(active).setText(placing ? 'Paso 1 · Arrastrá el tazo para ubicarlo\ny elegí su rotación. Después tocá Siguiente' : 'Paso 2 · Arrastrá hacia atrás para apuntar\ny dar potencia. Soltá para lanzar');
    this.game.canvas.style.cursor = this.drag?.kind === 'move' ? 'grabbing' : placing ? 'grab' : aiming ? 'crosshair' : 'default';

    const g = this.guide; g.clear(); this.powerLabel?.setVisible(false);
    const c = toScreen(lp.x, lp.y);
    if (placing) { // la zona de lanzamiento es invisible; solo un aro alrededor del tazo para saber que se puede agarrar
      const moving = this.drag?.kind === 'move';
      g.lineStyle(2, 0xffe08a, moving ? 0.95 : 0.55).strokeEllipse(c.x, c.y, R_PX * 2.7 * (1 - 0.65 * this.tiltVis), R_PX * 2.7 * (VIEW.tilt + (1.45 - VIEW.tilt) * this.tiltVis));
    }
    const tw = toScreen(0, 0, THROW.hitMaxZ * 0.4), tr = THROW.hitRadius * VIEW.unit;
    const d = this.drag, pulling = aiming && d?.kind === 'pull';
    if (pulling || (!active && v.angle !== null)) g.lineStyle(2, 0xffffff, 0.22).strokeEllipse(tw.x, tw.y, tr * 2, tr * 2 * VIEW.tilt); // zona de impacto de la torre
    if (d?.kind === 'pull' && aiming) { const aim = aimFromPull(d.px - d.ax, d.py - d.ay); if (aim) this.drawShot(lp, c, aim); }
    else if (!active && v.angle !== null) this.drawGhostAim(lp, v.angle); // el rival está apuntando: solo la dirección
  }

  /** Línea de tiro (arco del vuelo hasta el impacto: verde = pega / rojo = no llega) y arco de potencia alrededor del tazo. */
  private drawShot(lp: { x: number; y: number }, c: { x: number; y: number }, aim: { angle: number; power: number }) {
    const g = this.guide, path = slammerPath(lp.x, lp.y, aim.angle, aim.power), hit = pathImpact(path);
    const pts = hit ? path.slice(0, path.indexOf(hit) + 1) : path, col = hit ? 0x4ade80 : 0xf87171;
    g.lineStyle(2, col, 0.28).beginPath();                       // huella en el suelo
    pts.forEach((p, i) => { const s = toScreen(p.x, p.y); i ? g.lineTo(s.x, s.y) : g.moveTo(s.x, s.y); });
    g.strokePath().fillStyle(col, 0.95);
    pts.forEach((p, i) => { if (i % 2) return; const s = toScreen(p.x, p.y, p.z); g.fillCircle(s.x, s.y, Math.max(1.6, 3.6 - i * 0.05)); }); // arco del vuelo
    if (hit) { const s = toScreen(hit.x, hit.y, 0.3); g.lineStyle(3, 0xfacc15, 0.95).strokeEllipse(s.x, s.y, 30, 17).fillStyle(0xfacc15, 0.3).fillEllipse(s.x, s.y, 30, 17); }
    const pw = (aim.power - INPUT_LIMITS.minPower) / (INPUT_LIMITS.maxPower - INPUT_LIMITS.minPower), n = 32;
    const mix = Phaser.Display.Color.Interpolate.ColorWithColor(new Phaser.Display.Color(80, 220, 120), new Phaser.Display.Color(255, 70, 70), 100, pw * 100);
    g.lineStyle(5, Phaser.Display.Color.GetColor(mix.r, mix.g, mix.b), 0.95).beginPath();   // arco de potencia alrededor del tazo
    for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + (i / n) * Math.PI * 1.8 * Math.max(0.04, pw), px = c.x + Math.cos(a) * (R_PX + 14), py = c.y + Math.sin(a) * (R_PX + 14) * VIEW.tilt; i ? g.lineTo(px, py) : g.moveTo(px, py); }
    g.strokePath();
    this.powerLabel?.setText(`Potencia ${Math.round(pw * 100)}%`).setPosition(c.x, Math.max(22, c.y - R_PX - 14)).setVisible(true);
  }

  private drawGhostAim(lp: { x: number; y: number }, angle: number) {
    const g = this.guide; g.fillStyle(0xc4b5fd, 0.55);
    for (let d = 0.8; d < 9; d += 0.55) { const s = toScreen(lp.x + Math.sin(angle) * d, lp.y + Math.cos(angle) * d); g.fillCircle(s.x, s.y, 2.4); }
  }

  // ───────── input: paso 1 = arrastrar el tazo · paso 2 = arrastrar hacia atrás y soltar ─────────
  private bindInput() {
    this.input.mouse?.disableContextMenu();
    this.game.canvas.style.touchAction = 'none'; // evita scroll/zoom accidental en mobile
    const mode = () => (this.play ? 'idle' : this.view.mode);

    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => {
      const m = mode(); if (m === 'idle') return;
      if (m === 'place') {
        const s = this.actors.get('slammer')!.sprite;
        if (Math.hypot(p.x - s.x, p.y - s.y) <= R_PX * 1.6) this.drag = { kind: 'move', off: { x: s.x - p.x, y: s.y - p.y } }; // hay que agarrar el tazo
      } else this.drag = { kind: 'pull', ax: p.x, ay: p.y, px: p.x, py: p.y };
      this.render();
    });
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => {
      const d = this.drag; if (!d) return;
      if (!p.isDown) { this.drag = null; this.cb.onAim?.(null); this.render(); return; } // se perdió el "soltar" (p.ej. fuera de la ventana)
      if (d.kind === 'move') {
        const g = fromScreenGround(p.x + d.off.x, p.y + d.off.y);
        const x = clamp(g.x / LAUNCH.halfW, -1, 1), y = clamp((g.y - LAUNCH.midY) / LAUNCH.halfH, -1, 1);
        this.view = { ...this.view, pose: { ...this.view.pose, x, y } }; this.cb.onPlace?.(x, y);
      } else {
        d.px = p.x; d.py = p.y; this.cb.onAim?.(aimFromPull(d.px - d.ax, d.py - d.ay)?.angle ?? null);
      }
      this.render();
    });
    const release = () => {
      const d = this.drag; if (!d) return; this.drag = null;
      if (d.kind === 'pull') {
        this.cb.onAim?.(null);
        const aim = aimFromPull(d.px - d.ax, d.py - d.ay);
        if (aim) this.cb.onThrow?.(aim.angle, aim.power); // tirón suficiente: lanzar. Si fue muy corto, se cancela sin tirar.
      }
      this.render();
    };
    this.input.on('pointerup', release);
    this.input.on('pointerupoutside', release);
    this.game.events.on(Phaser.Core.Events.BLUR, () => { if (this.drag) { this.drag = null; this.cb.onAim?.(null); this.render(); } });
  }

  /** Cambia la imagen del tazo (el del tirador de turno). Carga bajo demanda; si falla queda el tazo procedural. */
  setSlammer(url: string | null, rarity: string | null = null) {
    this.rarity = rarity;
    if (this.slammerUrl === url) return; this.slammerUrl = url;
    const use = (key: string) => { this.actors.get('slammer')!.sprite.setTexture(key); this.render(); };
    if (!url) return use('slammer');
    const key = `sl:${url}`, round = `${key}:c`;
    if (this.textures.exists(round)) return use(round);
    use('slammer');
    this.load.once(`filecomplete-image-${key}`, () => { if (this.slammerUrl === url) use(this.circular(key, round)); });
    this.load.image(key, url); this.load.start();
  }

  /** Recorta la imagen (retratos rectangulares de personajes) a un cuadrado hacia arriba (donde suele estar la cara) y la pasa a círculo. */
  private circular(src: string, dst: string): string {
    const im = this.textures.get(src).getSourceImage() as HTMLImageElement, d = 256, tex = this.textures.createCanvas(dst, d, d)!, ctx = tex.getContext();
    const side = Math.min(im.width, im.height), sy = (im.height - side) * 0.12;
    ctx.beginPath(); ctx.arc(d / 2, d / 2, d / 2 - 1, 0, Math.PI * 2); ctx.clip();
    ctx.drawImage(im, 0, sy, side, side, 0, 0, d, d); tex.refresh();
    return dst;
  }

  /**
   * La torre que se golpea: la cara de arriba de cada tazo es la imagen de su personaje (el dorso es el logo). `null` = tazo genérico.
   * Se llama en cada render de React, así que ignora si no cambió.
   */
  private towerKey = '';
  setTower(items: { url: string | null; rarity: string | null }[]) {
    const key = JSON.stringify(items); if (key === this.towerKey) return; this.towerKey = key;
    for (let i = 0; i < TOWER; i++) {
      const a = this.actors.get(`t${i}`)!, it = items[i]; a.rarity = it?.rarity ?? null;
      const url = it?.url; if (!url) { a.front = 'front'; continue; }
      const src = `tw:${url}`, round = `${src}:c`;
      if (this.textures.exists(round)) { a.front = round; continue; }
      a.front = 'front';
      this.load.once(`filecomplete-image-${src}`, () => { a.front = this.circular(src, round); this.render(); });
      if (!this.textures.exists(src)) this.load.image(src, url);
    }
    this.load.start(); this.render();
  }

  setView(v: ArenaView) { this.view = this.drag?.kind === 'move' ? { ...v, pose: this.view.pose } : v; this.render(); }


  // ───────── reproducción autoritativa ─────────
  playResult(sim: SimResult): Promise<void> {
    this.rebuildToken++; this.tweens.killTweensOf([...Array(TOWER)].flatMap((_, i) => { const a = this.actors.get(`t${i}`)!; return [a.sprite, a.shadow]; }));
    this.resetBoard(); this.guide.clear(); this.powerLabel?.setVisible(false); this.hint?.setVisible(false); this.tiltVis = sim.tilt;
    this.game.canvas.style.cursor = 'default';
    for (let i = 0; i < TOWER; i++) this.actors.get(`t${i}`)!.sprite.setAlpha(1);
    this.actors.get('slammer')!.sprite.setAlpha(1);
    this.sfx(520, 0.28, 'sine', 0.1); // "zumbido" del tazo al salir
    return new Promise((resolve) => { this.play = { sim, clock: 0, resolve, ev: 0, slowMs: 0, impacted: false }; });
  }

  update(_time?: number, delta = 16) {
    const pl = this.play; if (!pl) return;
    const dt = Math.min(delta, 50), rate = pl.slowMs > 0 ? 0.22 : 1; // al pegar, cámara lenta un instante (hit-stop)
    if (pl.slowMs > 0) pl.slowMs -= dt;
    pl.clock += dt * rate;
    const t = pl.clock, { sim } = pl, last = sim.durationMs;
    for (const e of sim.entities) this.place(e.id, sample(e.frames, Math.min(t, last)));
    if (!pl.impacted) { // estela de partículas mientras el tazo vuela hacia la torre
      const f = sample(sim.entities[0]!.frames, Math.min(t, last)), s = toScreen(f.x, f.y, f.z);
      this.trail?.emitParticleAt(s.x, s.y, 2);
    }
    while (pl.ev < sim.events.length && sim.events[pl.ev]!.t <= t) this.fx(sim.events[pl.ev++]!);
    if (t >= last + 250) {
      this.play = null; pl.resolve(); // resolve -> React muestra los puntos de la tirada
      this.render();                  // el tazo vuelve a su punto de lanzamiento
      const token = ++this.rebuildToken; // tras un instante para ver el resultado, la torre se rearma para el próximo jugador
      this.time.delayedCall(REBUILD_DELAY, () => { if (token === this.rebuildToken && !this.play) this.rebuildTower(); });
    }
  }

  /** Rearma la torre intacta (fundido de salida, pila nueva, fundido de entrada): mismas chances para el próximo tirador. */
  private rebuildTower() {
    const parts = [...Array(TOWER)].flatMap((_, i) => { const a = this.actors.get(`t${i}`)!; return [a.sprite, a.shadow]; });
    this.tweens.add({
      targets: parts, alpha: 0, duration: 220, onComplete: () => {
        if (this.play) return; // ya empezó otra tirada: no pisarla
        this.resetBoard();
        for (let i = 0; i < TOWER; i++) this.actors.get(`t${i}`)!.sprite.setAlpha(0);
        this.tweens.add({ targets: [...Array(TOWER)].map((_, i) => this.actors.get(`t${i}`)!.sprite), alpha: 1, duration: 260 });
      },
    });
  }

  private fx(e: SimResult['events'][number]) {
    const p = toScreen(e.x, e.y, 0.3);
    if (e.type === 'impact') {
      if (this.play) { this.play.impacted = true; this.play.slowMs = 110 + 90 * e.strength; }
      const ring = this.add.ellipse(p.x, p.y, 24, 14).setStrokeStyle(4, 0xfacc15, 1).setDepth(6000); // onda de choque: se agranda la forma (no la escala) para que el trazo quede fino
      this.tweens.addCounter({ from: 0, to: 1, duration: 420, ease: 'Cubic.easeOut', onUpdate: (t) => { const k = t.getValue() ?? 0; ring.setSize(24 + k * 230, 14 + k * 138); ring.setAlpha(1 - k); }, onComplete: () => ring.destroy() });
      this.cameras.main.shake(140 + 160 * e.strength, 0.004 + 0.008 * e.strength);
      const flash = this.add.rectangle(VIEW.w / 2, VIEW.h / 2, VIEW.w, VIEW.h, 0xffffff, 0.26).setDepth(8000); // destello suave (el de cámara era un fogonazo opaco)
      this.tweens.add({ targets: flash, alpha: 0, duration: 170, onComplete: () => flash.destroy() });
      this.burst(p.x, p.y, 22 + Math.round(18 * e.strength), 0xfacc15, 320);
      this.sfx(110, 0.18, 'sawtooth', 0.35);
    } else if (e.strength > 0.2) {
      this.burst(toScreen(e.x, e.y).x, toScreen(e.x, e.y).y, 6, 0xc4b5fd, 140);
      this.sfx(220 + Math.random() * 60, 0.07, 'triangle', 0.15 * e.strength + 0.05);
    }
  }
  private burst(x: number, y: number, n: number, tint: number, speed: number) {
    const em = this.add.particles(x, y, 'spark', { speed: { min: speed * 0.3, max: speed }, lifespan: 420, scale: { start: 1.1, end: 0 }, tint, emitting: false, gravityY: 260 }).setDepth(6000);
    em.explode(n); this.time.delayedCall(600, () => em.destroy());
  }
  /** SFX sintetizado con WebAudio (sin assets). Se puede sustituir por this.sound.add('hit'). */
  private sfx(freq: number, dur: number, type: OscillatorType, vol: number) {
    if (this.muted) return;
    const sm = this.sound as Phaser.Sound.WebAudioSoundManager; const ctx = sm.context; if (!ctx) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, ctx.currentTime); o.frequency.exponentialRampToValueAtTime(freq * 0.4, ctx.currentTime + dur);
    g.gain.setValueAtTime(vol, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + dur);
  }

  // ───────── ArenaApi ─────────
  setMuted(m: boolean) { this.muted = m; }
}


/** Interpolación lineal entre keyframes (30 Hz del servidor -> framerate del cliente). */
function sample(frames: Keyframe[], t: number): Keyframe {
  let lo = 0, hi = frames.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (frames[mid]!.t <= t) lo = mid; else hi = mid; }
  const a = frames[lo]!, b = frames[hi]!;
  if (t <= a.t || b.t === a.t) return a;
  const k = Math.min(1, (t - a.t) / (b.t - a.t));
  return { t, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, flip: a.flip + (b.flip - a.flip) * k };
}
