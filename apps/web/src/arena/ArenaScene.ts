import Phaser from 'phaser';
import { launchMotion, freeFlightFrame, RELEASE, resultTimeMs, scoreCountAt, APRON, ARENA, DECK, arenaSideLimit, isOnDeck, isOnApron, clampLaunchPose, launchHeightToInput, unprojectArenaAtDepth, perspectiveScale, CFG, COIN, INPUT_LIMITS, LAUNCH, powerProgress, launchPoint, type Keyframe, type ReleasePose, type ThrowInput, type SimResult } from '@aguro/shared';
import { paintArena, SCENERY, toScreen, VIEW } from './projection';
import { aimFromPull } from './aim';
import type { ArenaApi, ArenaCallbacks, ArenaTextures, ArenaView } from './bridge';
import { CoinRenderer3D } from './CoinRenderer3D';

const TOWER = CFG.match.towerSize, R_PX = VIEW.unit * COIN.radius;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

interface Actor { sprite: Phaser.GameObjects.Image; shadow: Phaser.GameObjects.Image; edge: Phaser.GameObjects.Graphics; rim: Phaser.GameObjects.Graphics; id: string; front: string; rarity: string | null }
const WOBBLE = {
  stiffness: 245, damping: 12.2, idlePixels: 3, idlePitch: 0.025, idleRoll: 0.035,
  idleCenterPixels: 2.5, dragLiftPixels: 2, motionMemoryMs: 80,
  trackingAt60Hz: 0.65, maxPitch: 0.30, maxRoll: 0.38, depthResponse: 12, rollResponse: 15, aimSensitivity: 0.26,
} as const;
// Exact damped spring step for a fixed target during this frame.
function springStep(position: number, speed: number, target: number, dt: number) {
  const drag = WOBBLE.damping / 2, frequency = Math.sqrt(WOBBLE.stiffness - drag ** 2);
  const offset = position - target, decay = Math.exp(-drag * dt);
  const c = Math.cos(frequency * dt), s = Math.sin(frequency * dt);
  const wave = (speed + drag * offset) / frequency;
  return {
    position: target + decay * (offset * c + wave * s),
    speed: decay * (speed * c - (drag * wave + frequency * offset) * s),
  };
}

const AIM_STYLE = {
  responseMs: 32, opacityMs: 65, widthRatio: 1.18, sagRatio: 0.16, gapRatio: 0.14,
  stroke: 3.3, glow: 8, segments: 22, flowMs: 850, pulseMs: 260,
  lavender: new Phaser.Display.Color(178, 159, 247),
  rose: new Phaser.Display.Color(255, 173, 216),
  gold: new Phaser.Display.Color(255, 222, 145),
} as const;

const poseZero = (): ReleasePose => ({ lift: 0, pitch: 0, roll: 0 });

/**
 * Escena de render + input. NO decide resultados. React maneja los 2 pasos (ubicar y rotar -> apuntar y lanzar) y le pasa
 * la vista (`setView`); la escena dibuja el tazo y las guías, traduce el mouse/touch a gestos (`onPlace/onAim/onThrow`)
 * y reproduce los keyframes autoritativos del servidor interpolando z / flip / (x,y).
 */
export class ArenaScene extends Phaser.Scene implements ArenaApi {
  private actors = new Map<string, Actor>();
  private coinRenderer?: CoinRenderer3D;
  private chargeStarted = 0;
  private guideCharge?: { value: number; alpha: number; updatedAt: number };
  private guide!: Phaser.GameObjects.Graphics;
  private view: ArenaView = { mode: 'idle', pose: { x: 0, y: 0, tilt: 0 }, angle: null };
  /** Gesto en curso: mover el tazo (se agarró el tazo) o tirar hacia atrás (se apretó en el vacío). */
  private drag: null | { kind: 'move'; off: { x: number; y: number }; px: number; py: number } | { kind: 'pull'; ax: number; ay: number; px: number; py: number } = null;
  private grip = poseZero();
  private gripVelocity = poseZero();
  private lastPointerMotion = 0;
  private pointerLean = poseZero();
  private hint?: Phaser.GameObjects.Text;
  private tiltVis = 0;
  private slammerUrl: string | null | undefined;
  private muted = false;
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private reaction?: Animation;
  private bursts = new Map<number, Phaser.GameObjects.Particles.ParticleEmitter>();
  private pointerId = -1;
  private showingResult = false;
  /** Reproducción: `clock` es el tiempo de la simulación (ms); avanza más lento un instante al pegar (hit-stop). */
  private prediction?: { started: number; seconds: number; motion: ReturnType<typeof launchMotion>; lastTime: number };
  private play: { sim: SimResult; startedAt: number; resolve: () => void; ev: number; provisional: boolean; lead: number; handoffElapsed: number; counted: number; onCount?: (count: number) => void } | null = null;

  constructor(private cb: ArenaCallbacks, private tex: ArenaTextures) { super('arena'); }

  // ───────── carga con fallback procedural (nunca bloquea el duelo) ─────────
  preload() {
    this.load.on('loaderror', () => {});
    this.load.crossOrigin = 'anonymous'; // imágenes remotas (cdn.myanimelist.net): sin CORS el canvas WebGL no las puede usar
    this.load.image('back', this.tex.back);
    this.load.image('bg', SCENERY.url);
    if (this.tex.tower) this.load.image('front', this.tex.tower);
  }

  create() {
    this.ensureTexture('back', '#4c1d95', '#1e1b4b', 'A');
    this.ensureTexture('front', '#f59e0b', '#b45309', '★');
    this.ensureTexture('slammer', '#38bdf8', '#075985', 'S');
    this.makeSoftTextures();
    this.prepareBursts();
    const host = this.game.canvas.parentElement;
    if (host) this.coinRenderer = new CoinRenderer3D(host, this.textures);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => { this.coinRenderer?.destroy(); this.coinRenderer = undefined; });
    this.scale.on(Phaser.Scale.Events.RESIZE, () => this.coinRenderer?.resize());
    this.drawArena();
    this.guide = this.add.graphics().setDepth(5000);
    this.hint = this.add.text(VIEW.w / 2, VIEW.h - 10, '', { fontSize: '11px', color: '#e9e5ff', align: 'center', backgroundColor: '#000000aa', padding: { x: 6, y: 3 } }).setOrigin(0.5, 1).setDepth(7000).setVisible(false);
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
    mk('spark', (g) => { g.fillStyle(0xffffff, 1).fillCircle(4, 4, 4); }, 8, 8);
  }

  private drawArena() {
    const { w, h } = VIEW;
    const texture = this.textures.createCanvas('arena-stage', w, h)!;
    const art = this.textures.exists('bg') ? this.textures.get('bg').getSourceImage() as HTMLImageElement : null;
    paintArena(texture.getContext(), art);
    texture.refresh();
    this.add.image(0, 0, 'arena-stage').setOrigin(0).setDepth(-10);
  }

  private makeActor(id: string, tex: string): Actor {
    const shadow = this.add.image(0, 0, 'shadow').setAlpha(0.55);
    const sprite = this.add.image(0, 0, tex).setVisible(false);
    sprite.setDisplaySize(R_PX * 2, R_PX * 2);
    const edge = this.add.graphics(), rim = this.add.graphics();
    edge.setVisible(false); rim.setVisible(false);
    return { sprite, shadow, edge, rim, id, front: 'front', rarity: null };
  }

  private rarity: string | null = null;

  /** El canto y el bisel se reconstruyen desde la elipse real de la cara para que nunca se separen ni cambien de escala. */
  private syncEdges() {
    const slam = this.actors.get('slammer'), t = this.tiltVis;
    for (const a of this.actors.values()) {
      const sp = a.sprite; a.edge.setVisible(sp.visible); a.rim.setVisible(sp.visible);
      if (!sp.visible) continue;
      const isS = a === slam, rx = sp.displayWidth / 2, ry = sp.displayHeight / 2;
      const thick = clamp(R_PX * 0.18 * sp.scaleX / this.baseScale(a), 2.4, 9);
      const tx = isS ? thick * t : thick * 0.22, ty = isS ? thick * (1 - t) : thick;
      const start = isS ? -Math.PI / 2 * t : 0, end = Math.PI - Math.PI / 2 * t;
      const color = 0xb9b6c2, steps = 32;
      a.edge.clear().setPosition(sp.x, sp.y).setRotation(sp.rotation).setAlpha(sp.alpha).setDepth(sp.depth - 1);
      for (let i = 0; i < steps; i++) {
        const u0 = i / steps, u1 = (i + 1) / steps, a0 = start + (end - start) * u0, a1 = start + (end - start) * u1;
        const x0 = rx * Math.cos(a0), y0 = ry * Math.sin(a0), x1 = rx * Math.cos(a1), y1 = ry * Math.sin(a1);
        const light = 0.55 + 0.4 * Math.sin((u0 + u1) * Math.PI / 2);
        const shade = Phaser.Display.Color.ValueToColor(color).darken(Math.round((1 - light) * 48)).color;
        a.edge.fillStyle(shade, 1).beginPath().moveTo(x0, y0).lineTo(x1, y1).lineTo(x1 + tx, y1 + ty).lineTo(x0 + tx, y0 + ty).closePath().fillPath();
      }
      a.edge.lineStyle(Math.max(1, thick * 0.12), 0xf6f4fa, 0.78).beginPath();
      for (let i = 0; i <= steps; i++) { const q = start + (end - start) * i / steps, x = rx * Math.cos(q) + tx * 0.84, y = ry * Math.sin(q) + ty * 0.84; i ? a.edge.lineTo(x, y) : a.edge.moveTo(x, y); }
      a.edge.strokePath();
      a.rim.clear().setPosition(sp.x, sp.y).setRotation(sp.rotation).setAlpha(sp.alpha).setDepth(sp.depth + 0.5);
      a.rim.lineStyle(Math.max(1.1, R_PX * 0.027 * sp.scaleX / this.baseScale(a)), 0xf9f7fc, 0.76).strokeEllipse(0, 0, sp.displayWidth * 0.975, sp.displayHeight * 0.975);
      a.rim.lineStyle(Math.max(0.7, R_PX * 0.012 * sp.scaleX / this.baseScale(a)), 0x777180, 0.58).strokeEllipse(0, 0, sp.displayWidth * 0.91, sp.displayHeight * 0.91);
      const accent = this.rarityColor(isS ? this.rarity : a.rarity);
      this.arc(a.rim, rx * 0.945, ry * 0.945, -1.12, -0.18, accent, Math.max(1, R_PX * 0.018), 0.5);
      this.arc(a.rim, rx * 0.925, ry * 0.925, 2.15, 2.85, 0xe4bcff, Math.max(0.8, R_PX * 0.012), 0.54);
      this.drawStar(a.rim, rx * 0.77, -ry * 0.58, Math.min(rx, ry) * 0.11);
    }
  }

  private rarityColor(rarity: string | null): number {
    return ({ common: 0xb8bfc9, uncommon: 0x8ee6ac, rare: 0x93c0ff, epic: 0xc9adff, legendary: 0xffdc82, mythic: 0xffb7e8 } as Record<string, number>)[rarity ?? ''] ?? 0xffb7e8;
  }

  private arc(g: Phaser.GameObjects.Graphics, rx: number, ry: number, start: number, end: number, color: number, width: number, alpha: number) {
    g.lineStyle(width, color, alpha).beginPath();
    for (let i = 0; i <= 20; i++) { const q = start + (end - start) * i / 20, x = Math.cos(q) * rx, y = Math.sin(q) * ry; i ? g.lineTo(x, y) : g.moveTo(x, y); }
    g.strokePath();
  }

  private drawStar(g: Phaser.GameObjects.Graphics, x: number, y: number, r: number) {
    g.fillStyle(0xffd65a, 0.96).lineStyle(Math.max(0.7, r * 0.12), 0xa47722, 0.72).beginPath();
    for (let i = 0; i < 8; i++) { const q = -Math.PI / 2 + i * Math.PI / 4, d = i % 2 ? r * 0.42 : r; const px = x + Math.cos(q) * d, py = y + Math.sin(q) * d; i ? g.lineTo(px, py) : g.moveTo(px, py); }
    g.closePath().fillPath().strokePath();
  }

  private baseScale(a: Actor) { return (R_PX * 2) / a.sprite.width; }

  /** Pinta un actor en (x,y,z,flip) con la proyección 2.5D. scaleY = cos(flip) alterna dorso/frente. */
  private place(id: string, k: Pick<Keyframe, 'x' | 'y' | 'z' | 'flip'> & Partial<Pick<Keyframe, 'pitch' | 'roll' | 'qx' | 'qy' | 'qz' | 'qw'>>) {
    const a = this.actors.get(id)!, p = toScreen(k.x, k.y, k.z), g = toScreen(k.x, k.y, 0);
    const cf = Math.cos(k.flip);
    // Elegir primero la cara: anverso y reverso pueden tener texturas de distinto tamaño fuente.
    const texture = id === 'slammer' ? (cf >= 0 ? a.front : 'back') : (cf >= 0 ? 'back' : a.front);
    if (a.sprite.texture.key !== texture) a.sprite.setTexture(texture);
    // La altura cambia la posición, nunca el diámetro físico del disco.
    const s = this.baseScale(a) * perspectiveScale(k.y, k.z);
    const cm = Math.max(0.05, Math.abs(cf)), pitch = k.pitch ?? 0, roll = k.roll ?? 0, t = id === 'slammer' ? this.tiltVis : 0;
    const squash = cm;
    // La inclinación visual sigue el plano de la arena y el giro de la ficha, sin acumular escalas entre fotogramas.
    a.sprite.setPosition(p.x, p.y).setScale(s * Math.max(0.08, Math.abs(Math.cos(pitch))), s * (VIEW.discTilt + (1 - VIEW.discTilt) * t) * squash).setDepth(g.y + (k.z > 0 ? 400 : 0));
    a.sprite.setRotation(roll);
    this.coinRenderer?.setFaces(id, a.front, 'back');
    this.coinRenderer?.place(id, k, id === 'slammer' ? t : 0);
    const onDeck = isOnDeck(k.x, k.y);
    const groundZ = onDeck ? 0 : APRON.z, ground = toScreen(k.x, k.y, groundZ);
    const gap = Math.max(0, k.z - groundZ - COIN.thickness / 2);
    const spread = (1 + Math.min(0.6, gap * 0.25)) * perspectiveScale(k.y, groundZ);
    const deckEdge = Math.hypot((g.x - VIEW.cx) / DECK.radiusX, (g.y - VIEW.cy) / DECK.radiusY);
    const shadowAlpha = 0.46 / (1 + gap * 1.25) * (onDeck ? clamp((1 - deckEdge) / 0.17, 0, 1) : 0.8);
    a.shadow.setVisible(k.z >= groundZ && isOnApron(k.x, k.y) && shadowAlpha > 0).setPosition(ground.x, ground.y).setDepth(ground.y - 1)
      .setDisplaySize(R_PX * 2.1 * spread, R_PX * 2.1 * VIEW.tilt * spread).setAlpha(shadowAlpha);
  }

  resetBoard() {
    this.play?.resolve();
    this.play = null; this.prediction = undefined; this.showingResult = false;
    this.cameras.main.setZoom(1); this.coinRenderer?.setZoom(1);
    this.coinRenderer?.highlight([]);
    for (let i = 0; i < TOWER; i++) {
      this.place(`t${i}`, { x: 0, y: ARENA.cy, z: COIN.thickness * (i + 0.5), flip: 0 });
    }
  }

  // ───────── tazo + guías ─────────
  /** El tazo en su punto de lanzamiento (el mío, o la previsualización del rival) y la guía del paso actual. */
  private render() {
    if (this.play || this.prediction || this.showingResult) return;
    const v = this.view, placing = v.mode === 'place', aiming = v.mode === 'aim', active = placing || aiming;
    const lp = launchPoint(v.pose.x, v.pose.y), a = this.actors.get('slammer')!;
    this.tiltVis = v.pose.tilt;
    const release = active ? this.grip : poseZero();
    const rest = launchMotion(lp.x, lp.y, 0, INPUT_LIMITS.minPower, v.pose.tilt, release, lp.z);
    this.place('slammer', { ...freeFlightFrame(rest, 0), pitch: release.pitch, roll: release.roll });
    a.sprite.setAlpha(!active && v.angle === null ? 0.8 : 1);

    this.hint?.setVisible(active).setText(placing ? 'Paso 1 · Arrastrá el tazo para ubicarlo\ny elegí su rotación. Después tocá Siguiente' : 'Paso 2 · Arrastrá hacia atrás para apuntar\ny dar potencia. Soltá para lanzar');
    this.game.canvas.style.cursor = this.drag?.kind === 'move' ? 'grabbing' : placing ? 'grab' : aiming ? 'crosshair' : 'default';

    const d = this.drag, aim = d?.kind === 'pull' && aiming ? aimFromPull(d.px - d.ax, d.py - d.ay) : null;
    this.guide.clear();
    this.drawChargeArc(rest, active && !!d, aim?.power ?? INPUT_LIMITS.minPower);
  }

  private drawChargeArc(pose: ReturnType<typeof launchMotion>, held: boolean, power: number) {
    const now = performance.now(), previous = this.guideCharge;
    if (!held && !previous) return;
    const dt = previous ? now - previous.updatedAt : 16;
    const animate = !this.reducedMotion.matches;
    const progress = held ? powerProgress(power) : 0;
    const value = animate ? progress + ((previous?.value ?? 0) - progress) * Math.exp(-dt / AIM_STYLE.responseMs) : progress;
    const alpha = animate ? Number(held) + ((previous?.alpha ?? 0) - Number(held)) * Math.exp(-dt / AIM_STYLE.opacityMs) : Number(held);
    if (!held && alpha < 0.015) { this.guideCharge = undefined; return; }
    this.guideCharge = { value, alpha, updatedAt: now };
    if (held && progress >= 0.999 && !this.chargeStarted) {
      this.chargeStarted = now;
      this.sfx(850, 0.075, 'sine', 0.06);
    }
    const at = toScreen(pose.x, pose.y, pose.z);
    const radius = R_PX * perspectiveScale(pose.y, pose.z);
    const q = pose.rotation;
    const up = (1 - 2 * (q.x ** 2 + q.z ** 2)) * Math.sqrt(1 - VIEW.tilt ** 2)
      - 2 * (q.y * q.z + q.x * q.w) * VIEW.tilt;
    const silhouette = radius * Math.sqrt(Math.max(0, 1 - up ** 2)) + radius * COIN.thickness / (2 * COIN.radius) * Math.abs(up);
    const half = radius * AIM_STYLE.widthRatio, sag = radius * AIM_STYLE.sagRatio;
    const y = at.y + silhouette + radius * AIM_STYLE.gapRatio;
    const xy = (t: number) => ({ x: at.x + (t * 2 - 1) * half, y: y + 4 * t * (1 - t) * sag });
    const g = this.guide;
    const trace = (end: number, width: number, color: number, opacity: number) => {
      if (end <= 0) return;
      const first = xy(0);
      const points = Math.max(1, Math.ceil(AIM_STYLE.segments * end));
      g.lineStyle(width, color, alpha * opacity).beginPath().moveTo(first.x, first.y);
      for (let i = 1; i <= points; i++) {
        const p = xy(i / points * end); g.lineTo(p.x, p.y);
      }
      g.strokePath();
      const last = xy(end);
      g.fillStyle(color, alpha * opacity).fillCircle(first.x, first.y, width / 2).fillCircle(last.x, last.y, width / 2);
    };
    trace(1, AIM_STYLE.stroke + 1, 0x9d79c4, 0.17);
    trace(value, AIM_STYLE.glow + value * 3, 0xf5a0dc, 0.10 + value * 0.11);
    const flow = animate ? now % AIM_STYLE.flowMs / AIM_STYLE.flowMs : -1;
    for (let i = 0; i < AIM_STYLE.segments; i++) {
      const start = i / AIM_STYLE.segments, end = Math.min(value, (i + 1) / AIM_STYLE.segments);
      if (end <= start) break;
      const a = xy(start), b = xy(end), gold = progress >= 0.999 && start >= 0.8;
      const c = Phaser.Display.Color.Interpolate.ColorWithColor(AIM_STYLE.lavender, gold ? AIM_STYLE.gold : AIM_STYLE.rose, 1, start);
      g.lineStyle(AIM_STYLE.stroke, Phaser.Display.Color.GetColor(c.r, c.g, c.b), alpha * 0.85).lineBetween(a.x, a.y, b.x, b.y);
      const gleam = animate ? 0.35 * Math.exp(-90 * (start - flow) ** 2) : 0;
      g.lineStyle(1.25, 0xfff8f6, alpha * (0.45 + 0.2 * value + gleam)).lineBetween(a.x, a.y, b.x, b.y);
    }
    if (held && animate && this.chargeStarted) {
      const life = 1 - (now - this.chargeStarted) / AIM_STYLE.pulseMs;
      if (life > 0) {
        const star = xy(0.94);
        trace(value, AIM_STYLE.glow + 8, 0xffd89e, life * 0.19);
        this.drawStar(g, star.x, star.y, 3 + life * 5);
      }
    }
  }

  private bindInput() {
    const canvas = this.game.canvas;
    const point = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { x: (event.clientX - rect.left) * VIEW.w / rect.width, y: (event.clientY - rect.top) * VIEW.h / rect.height };
    };
    const down = (event: PointerEvent) => {
      const { mode, pose } = this.view;
      if (event.button !== 0 || this.drag || this.play || this.prediction || (mode !== 'aim' && mode !== 'place')) return;
      const p = point(event);
      if (mode === 'place') {
        const s = this.actors.get('slammer')!.sprite;
        if (Math.hypot(p.x - s.x, p.y - s.y) > R_PX * 1.6) return;
        const lp = launchPoint(pose.x, pose.y), ground = toScreen(lp.x, lp.y, lp.z);
        this.drag = { kind: 'move', off: { x: ground.x - p.x, y: ground.y - p.y }, px: p.x, py: p.y };
      } else this.drag = { kind: 'pull', ax: p.x, ay: p.y, px: p.x, py: p.y };
      this.pointerId = event.pointerId;
      canvas.setPointerCapture(event.pointerId);
      event.preventDefault();
      this.chargeStarted = 0;
      this.pointerLean = poseZero();
      this.lastPointerMotion = performance.now();
      this.render();
    };
    const move = (event: PointerEvent) => {
      const d = this.drag;
      if (!d || event.pointerId !== this.pointerId) return;
      const p = point(event), now = performance.now();
      const seconds = Math.max(1 / 120, (now - this.lastPointerMotion) / 1000);
      const sensitivity = d.kind === 'move' ? 1 : WOBBLE.aimSensitivity;
      const tracking = 1 - (1 - WOBBLE.trackingAt60Hz) ** (seconds * 60);
      const stageHeight = SCENERY.height * SCENERY.designWidth / SCENERY.width;
      const roll = sensitivity * clamp(-(p.x - d.px) * WOBBLE.rollResponse / (SCENERY.designWidth * seconds * 60), -WOBBLE.maxRoll, WOBBLE.maxRoll);
      const pitch = sensitivity * clamp(-(p.y - d.py) * WOBBLE.depthResponse / (stageHeight * seconds * 60), -WOBBLE.maxPitch, WOBBLE.maxPitch);
      this.pointerLean.roll += (roll - this.pointerLean.roll) * tracking;
      this.pointerLean.pitch += (pitch - this.pointerLean.pitch) * tracking;
      this.lastPointerMotion = now;
      d.px = p.x; d.py = p.y;
      if (d.kind === 'move') {
        const pWorld = unprojectArenaAtDepth(p.x + d.off.x, p.y + d.off.y, LAUNCH.depth);
        const { x, y } = clampLaunchPose(pWorld.x / LAUNCH.halfW, launchHeightToInput(pWorld.z), true);
        this.view = { ...this.view, pose: { ...this.view.pose, x, y } };
        this.cb.onPlace?.(x, y);
      } else this.cb.onAim?.(aimFromPull(d.px - d.ax, d.py - d.ay)?.angle ?? null);
      this.render();
    };
    const release = (event: PointerEvent) => {
      const d = this.drag;
      if (!d || event.pointerId !== this.pointerId) return;
      const p = point(event);
      this.cancelDrag();
      const aim = d.kind === 'pull' ? aimFromPull(p.x - d.ax, p.y - d.ay) : null;
      if (this.view.mode === 'aim' && !this.play && aim) {
        const input = { ...this.view.pose, angle: aim.angle, power: aim.power, release: { ...this.grip } };
        if (this.cb.onThrow?.(input)) this.beginFlight(input);
      }
      this.render();
    };
    const cancel = (event?: PointerEvent) => {
      if (!this.drag || (event && event.pointerId !== this.pointerId)) return;
      this.cancelDrag(); this.render();
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', cancel);
    canvas.addEventListener('lostpointercapture', cancel);
    const blur = () => cancel();
    window.addEventListener('blur', blur);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.cancelDrag();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', release);
      canvas.removeEventListener('pointercancel', cancel);
      canvas.removeEventListener('lostpointercapture', cancel);
      window.removeEventListener('blur', blur);
    });
  }

  /** Cambia la imagen del tazo (el del tirador de turno). Carga bajo demanda; si falla queda el tazo procedural. */
  setSlammer(url: string | null, rarity: string | null = null) {
    this.rarity = rarity;
    if (this.slammerUrl === url) return; this.slammerUrl = url;
    const use = (key: string) => { const a = this.actors.get('slammer')!; a.front = key; a.sprite.setTexture(key); this.render(); };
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

  private beginFlight(input: ThrowInput) {
    const lp = launchPoint(input.x, input.y);
    const motion = launchMotion(lp.x, lp.y, input.angle, input.power, input.tilt, input.release, lp.z);
    // Only predict free flight, up to the first possible side-wall contact.
    const side = arenaSideLimit(motion.y, motion.z);
    const room = side - Math.sign(motion.vx) * motion.x - Math.hypot(COIN.radius, COIN.thickness / 2);
    const freeFlight = Math.min(0.34, motion.flight * 0.65);
    const seconds = motion.vx ? Math.min(freeFlight, Math.max(0, room / Math.abs(motion.vx))) : freeFlight;
    this.prediction = { started: performance.now(), motion, seconds, lastTime: 0 };
    this.guideCharge = undefined;
    this.guide.clear(); this.hint?.setVisible(false);
    this.game.canvas.style.cursor = 'default';
  }

  setView(v: ArenaView) {
    if (v.mode !== 'pending') this.prediction = undefined;
    if (v.mode !== this.view.mode && this.drag) this.cancelDrag();
    if (v.mode === 'place' && this.view.mode !== 'place') {
      this.grip = poseZero(); this.gripVelocity = poseZero(); this.pointerLean = poseZero();
      this.guideCharge = undefined; this.chargeStarted = 0;
    }
    this.view = this.drag?.kind === 'move' ? { ...v, pose: this.view.pose } : v; this.render();
  }

  private cancelDrag() {
    if (!this.drag) return;
    this.drag = null;
    const canvas = this.game.canvas;
    if (canvas.hasPointerCapture(this.pointerId)) canvas.releasePointerCapture(this.pointerId);
    this.pointerId = -1;
    this.cb.onAim?.(null);
  }


  // ───────── reproducción autoritativa ─────────
  playResult(sim: SimResult, startedAt = Date.now(), onCount?: (count: number) => void, provisional = false): Promise<void> {
    this.cancelDrag();
    const previous = this.play?.provisional && this.play.startedAt === startedAt ? this.play : null;
    if (!previous) this.coinRenderer?.highlight([]);
    this.play?.resolve(); this.showingResult = false; this.guide.clear(); this.hint?.setVisible(false); this.tiltVis = sim.tilt;
    this.game.canvas.style.cursor = 'default';
    for (let i = 0; i < TOWER; i++) this.actors.get(`t${i}`)!.sprite.setAlpha(1);
    this.actors.get('slammer')!.sprite.setAlpha(1);
    const prediction = this.prediction;
    const handoffElapsed = previous?.handoffElapsed ?? Math.max(0, Date.now() - startedAt);
    const predictedMs = prediction ? prediction.lastTime : 0;
    const lead = previous?.lead ?? Math.max(0, predictedMs - handoffElapsed);
    this.prediction = undefined;
    if (!previous) this.sfx(520, 0.28, 'sine', 0.1); // "zumbido" del tazo al salir
    return new Promise((resolve) => { this.play = { sim, startedAt, resolve, ev: previous?.ev ?? 0, provisional, lead, handoffElapsed, counted: -1, onCount }; });
  }

  update(_time?: number, delta = 16) {
    const prediction = this.prediction;
    if (prediction) {
      const t = Math.min(prediction.seconds, (performance.now() - prediction.started) / 1000);
      const frame = freeFlightFrame(prediction.motion, t);
      prediction.lastTime = t * 1000;
      this.place('slammer', frame);
      this.coinRenderer?.render();
      return;
    }
    if (!this.play) this.updateGrip(Math.min(delta, 50));
    const pl = this.play; if (!pl) return;
    const { sim } = pl, last = sim.durationMs;
    // El tramo inicial y el resultado comparten el mismo reloj del servidor.
    const elapsed = Math.max(0, Date.now() - pl.startedAt);
    const t = elapsed + Math.max(0, pl.lead - Math.max(0, elapsed - pl.handoffElapsed) * 0.55);
    for (const e of sim.entities) this.place(e.id, sample(e.frames, Math.min(t, last)));

    while (pl.ev < sim.events.length && sim.events[pl.ev]!.t <= t) {
      const event = sim.events[pl.ev++]!;
      if (t - event.t < 160) this.fx(event);
    }
    if (pl.provisional) { this.coinRenderer?.render(); return; }
    const count = scoreCountAt(sim, elapsed);
    if (count > pl.counted) {
      pl.counted = count;
      const ids = sim.faceUp.flatMap((up, i) => up ? [`t${i}`] : []).slice(0, count);
      this.coinRenderer?.highlight(ids);
      const frame = sim.entities.find(e => e.id === ids.at(-1))?.frames.at(-1);
      if (frame && elapsed < resultTimeMs(sim)) this.pointFx(frame, count);
      pl.onCount?.(count);
      if (count === sim.faceUpCount && count >= 3 && elapsed < resultTimeMs(sim) - 350) this.rewardFx(count);
    }
    if (elapsed >= resultTimeMs(sim)) {
      this.play = null;
      this.showingResult = true;
      pl.resolve();
    }
    this.coinRenderer?.render();
  }

  /** Resorte amortiguado en el plano de apuntado, con una pose física al soltar. */
  private updateGrip(delta: number) {
    const active = this.view.mode === 'place' || this.view.mode === 'aim';
    if (active) {
      const now = performance.now(), t = now / 1000;
      const drag = this.drag?.kind === 'move';
      const inertia = this.drag ? Math.exp(-(now - this.lastPointerMotion) / WOBBLE.motionMemoryMs) : 0;
      const target = this.reducedMotion.matches ? poseZero() : {
        lift: (WOBBLE.idleCenterPixels + WOBBLE.idlePixels * Math.sin(t * 2.95) + (drag ? WOBBLE.dragLiftPixels : 0)) / VIEW.zLift,
        pitch: WOBBLE.idlePitch * Math.sin(t * 2.4 + 0.7) + inertia * this.pointerLean.pitch,
        roll: WOBBLE.idleRoll * Math.sin(t * 2.0) + inertia * this.pointerLean.roll,
      };
      const dt = Math.min(delta / 1000, 0.05);
      for (const axis of ['lift', 'pitch', 'roll'] as const) {
        const spring = springStep(this.grip[axis], this.gripVelocity[axis], target[axis], dt);
        this.grip[axis] = clamp(spring.position, -RELEASE[axis], RELEASE[axis]);
        this.gripVelocity[axis] = spring.position === this.grip[axis] ? spring.speed : 0;
      }
      this.render();
    }
    this.coinRenderer?.render();
  }

  private fx(e: SimResult['events'][number]) {
    const contact = e.contact ?? e;
    const p = toScreen(contact.x, contact.y, contact.z ?? 0.3);
    if (e.type === 'impact') {
      this.burst(p.x, p.y, 4 + Math.round(9 * e.strength), 0xffdf8b);
      this.sfx(190 + 100 * e.strength, 0.14, 'triangle', 0.12 + 0.16 * e.strength);
      this.sfx(1180, 0.1, 'sine', 0.07 * e.strength);
      if (e.strength > 0.67 && !this.reducedMotion.matches) {
        this.shake(2.5 * e.strength);
        if (!this.muted) navigator.vibrate?.(20);
      }
    } else if (e.strength > 0.28) {
      if (e.type === 'clink') this.burst(p.x, p.y, 3, 0xe2cfff);
      this.sfx(e.type === 'clink' ? 1260 : 460, 0.055, 'triangle', 0.055 * e.strength);
    }
  }

  private pointFx(frame: Keyframe, count: number) {
    const p = toScreen(frame.x, frame.y, frame.z);
    const label = this.add.text(p.x, p.y - 32, '+1', {
      fontSize: '20px', fontStyle: 'bold', color: '#fff1b5', stroke: '#3a204e', strokeThickness: 4,
    }).setOrigin(0.5).setDepth(7100);
    this.tweens.add({ targets: label, y: p.y - (this.reducedMotion.matches ? 32 : 49), alpha: 0, duration: 520, onComplete: () => label.destroy() });
    this.sfx(540 + 105 * count, 0.10, 'sine', 0.13);
  }

  private rewardFx(count: number) {
    this.sfx(count === 5 ? 1560 : count === 4 ? 1210 : 870, 0.22, 'triangle', 0.12);
    if (this.reducedMotion.matches) return;
    const zoom = count === 5 ? 1.068 : count === 4 ? 1.048 : 1.028;
    this.reaction?.cancel();
    this.reaction = this.game.canvas.parentElement?.animate([
      { transform: 'scale(1)' }, { transform: `scale(${zoom})` },
      { transform: 'scale(1)' },
    ], { duration: 470 + count * 45, easing: 'ease-in-out' });
    if (count === 5) this.game.canvas.parentElement?.animate(
      [{ filter: 'brightness(1)' }, { filter: 'brightness(1.22)' }, { filter: 'brightness(1)' }], { duration: 230 },
    );
  }

  private shake(px: number) {
    this.reaction?.cancel();
    this.reaction = this.game.canvas.parentElement?.animate([
      { transform: 'translateX(0)' }, { transform: `translateX(${px}px)` },
      { transform: `translateX(${-px * 0.55}px)` }, { transform: 'translateX(0)' },
    ], { duration: 150 });
  }

  private prepareBursts() {
    for (const [tint, speed] of [[0xffdf8b, 250], [0xe2cfff, 85]] as const) {
      const emitter = this.add.particles(0, 0, 'spark', {
        speed: { min: speed * 0.3, max: speed }, lifespan: 420,
        scale: { start: 1.1, end: 0 }, tint, emitting: false, gravityY: 260, maxParticles: 48,
      }).setDepth(6000);
      this.bursts.set(tint, emitter);
    }
  }

  private burst(x: number, y: number, n: number, tint: number) {
    this.bursts.get(tint)?.emitParticleAt(x, y, n);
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


/** Interpolación lineal entre keyframes (60 Hz del servidor -> framerate del cliente). */
function sample(frames: Keyframe[], t: number): Keyframe {
  let lo = 0, hi = frames.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (frames[mid]!.t <= t) lo = mid; else hi = mid; }
  const a = frames[lo]!, b = frames[hi]!;
  if (t <= a.t || b.t === a.t) return a;
  const k = Math.min(1, (t - a.t) / (b.t - a.t));
  const result: Keyframe = { t, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, flip: a.flip + (b.flip - a.flip) * k, pitch: (a.pitch ?? 0) + ((b.pitch ?? 0) - (a.pitch ?? 0)) * k, roll: (a.roll ?? 0) + ((b.roll ?? 0) - (a.roll ?? 0)) * k };
  if (a.qx !== undefined && a.qy !== undefined && a.qz !== undefined && a.qw !== undefined && b.qx !== undefined && b.qy !== undefined && b.qz !== undefined && b.qw !== undefined) {
    const qa = [a.qx, a.qy, a.qz, a.qw];
    const qb = [b.qx, b.qy, b.qz, b.qw];
    // q and -q encode the same orientation; choose the shorter interpolation arc.
    const dot = qa.reduce((sum, value, i) => sum + value * qb[i]!, 0);
    if (dot < 0) for (let i = 0; i < 4; i++) qb[i] = -qb[i]!;
    const q = qa.map((value, i) => value + (qb[i]! - value) * k);
    const length = Math.hypot(...q) || 1;
    result.qx = q[0]! / length; result.qy = q[1]! / length; result.qz = q[2]! / length; result.qw = q[3]! / length;
  }
  return result;
}
