import Phaser from 'phaser';
import { launchMotion, freeFlightFrame, towerPose, RELEASE, resultCelebration, scoreCountAt, arenaSideLimit, clampLaunchPose, launchHeightToInput, unprojectArenaAtDepth, perspectiveScale, CFG, COIN, INPUT_LIMITS, LAUNCH, powerProgress, launchPoint, type Keyframe, type ReleasePose, type ThrowInput, type SimResult } from '@aguro/shared';
import { paintArena, SCENERY, toScreen, VIEW } from './projection';
import { aimAtPoint } from './aim';
import type { ArenaApi, ArenaCallbacks, ArenaTextures, ArenaView, PlaybackOptions, RevealedCoin } from './bridge';
import { DEFAULT_TAZO_BACK } from './bridge';
import { CoinRenderer3D } from './CoinRenderer3D';

const TOWER = CFG.match.towerSize, R_PX = VIEW.unit * COIN.radius;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

interface Actor { x: number; y: number; front: string; rarity: string | null; url: string | null }
const RARITY_COLOR: Record<string, number> = { common: 0xb8bfc9, uncommon: 0x8ee6ac, rare: 0x93c0ff, epic: 0xc9adff, legendary: 0xffdc82, mythic: 0xffb7e8 };
const RARITY_TIER: Record<string, number> = { epic: 1, legendary: 2, mythic: 3 };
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
const CHARGE_COLORS = [AIM_STYLE.rose, AIM_STYLE.gold].map(color =>
  Array.from({ length: AIM_STYLE.segments }, (_, i) => {
    const c = Phaser.Display.Color.Interpolate.ColorWithColor(AIM_STYLE.lavender, color, AIM_STYLE.segments, i);
    return Phaser.Display.Color.GetColor(c.r, c.g, c.b);
  }),
);

const poseZero = (): ReleasePose => ({ lift: 0, pitch: 0, roll: 0 });
type CoinPose = Omit<Keyframe, 't'>;

/**
 * Escena de render + input. NO decide resultados. React maneja los 2 pasos (ubicar y rotar -> apuntar y lanzar) y le pasa
 * la vista (`setView`); la escena dibuja el tazo y las guías, traduce el mouse/touch a gestos (`onPlace/onAim/onThrow`)
 * y reproduce los keyframes autoritativos del servidor interpolando z / flip / (x,y).
 */
export class ArenaScene extends Phaser.Scene implements ArenaApi {
  private actors = new Map<string, Actor>();
  private coinRenderer?: CoinRenderer3D;
  private dirty = true;
  private sleepAfterRender = false;
  private wakeQueued = false;
  private lastReplayFrame = -1;
  private readonly correctionFrame: Keyframe = { t: 0, x: 0, y: 0, z: 0, flip: 0 };
  private remotePose?: ArenaView['pose'];
  private readonly sampled = new Map<string, { index: number; frame: Keyframe }>();
  private chargeStarted = 0;
  private guideCharge?: { value: number; alpha: number; updatedAt: number };
  private guide!: Phaser.GameObjects.Graphics;
  private view: ArenaView = { mode: 'idle', pose: { x: 0, y: 0, tilt: 0 }, angle: null };
  /** Gesto en curso: mover el tazo (se agarró el tazo) o apuntar arrastrando hasta el objetivo (se apretó en el vacío). */
  private drag: null | { kind: 'move'; off: { x: number; y: number }; px: number; py: number } | { kind: 'pull'; ax: number; ay: number; px: number; py: number } = null;
  private grip = poseZero();
  private gripVelocity = poseZero();
  private lastPointerMotion = 0;
  private pointerLean = poseZero();
  private tiltVis = 0;
  private readonly loading = new Set<string>();
  private muted = false;
  private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private reaction?: Animation;
  private bursts = new Map<number, Phaser.GameObjects.Particles.ParticleEmitter>();
  private pointerId = -1;
  private showingResult = false;
  /** Reproducción: `clock` es el tiempo de la simulación (ms); avanza más lento un instante al pegar (hit-stop). */
  private prediction?: { started: number; seconds: number; motion: ReturnType<typeof launchMotion>; lastTime: number; frame?: CoinPose };
  private play: { sim: SimResult; startedAt: number; resolve: () => void; ev: number; options: PlaybackOptions; lead: number; handoffElapsed: number; correction?: CoinPose; counted: number; accentPlayed: boolean } | null = null;

  constructor(private cb: ArenaCallbacks, private tex: ArenaTextures) { super('arena'); }

  // ───────── carga con fallback procedural (nunca bloquea el duelo) ─────────
  preload() {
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
    if (host) this.coinRenderer = new CoinRenderer3D(host, this.textures, this.tex.back === DEFAULT_TAZO_BACK);
    const resize = () => { this.coinRenderer?.resize(); this.invalidate(); };
    const resizeObserver = host && new ResizeObserver(() => {
      if (host.isConnected && this.sys.isActive()) this.scale.refresh();
    });
    if (host) resizeObserver?.observe(host);
    const rest = () => { if (this.sleepAfterRender) this.game.loop.sleep(); };
    const motionChange = () => this.invalidate();
    this.scale.on(Phaser.Scale.Events.RESIZE, resize);
    this.game.events.on(Phaser.Core.Events.POST_RENDER, rest);
    this.reducedMotion.addEventListener('change', motionChange);
    this.onTeardown(() => {
      this.scale.off(Phaser.Scale.Events.RESIZE, resize);
      resizeObserver?.disconnect();
      this.game.events.off(Phaser.Core.Events.POST_RENDER, rest);
      this.reducedMotion.removeEventListener('change', motionChange);
      this.load.off(Phaser.Loader.Events.FILE_COMPLETE, this.onTextureReady, this);
      this.load.off(Phaser.Loader.Events.FILE_LOAD_ERROR, this.onTextureError, this);
      this.reaction?.cancel();
      this.play?.resolve(); this.play = null;
      this.coinRenderer?.destroy(); this.coinRenderer = undefined;
    });
    this.drawArena();
    this.guide = this.add.graphics().setDepth(5000);
    this.load.on(Phaser.Loader.Events.FILE_COMPLETE, this.onTextureReady, this);
    this.load.on(Phaser.Loader.Events.FILE_LOAD_ERROR, this.onTextureError, this);
    for (let i = 0; i < TOWER; i++) {
      this.actors.set('t' + i, this.makeActor('front'));
    }
    this.actors.set('slammer', this.makeActor('slammer'));
    this.resetBoard();
    this.bindInput();
    this.setSlammer(this.tex.slammer);
    this.invalidate();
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
    mk('spark', (g) => { g.fillStyle(0xffffff, 1).fillCircle(4, 4, 4); }, 8, 8);
  }

  private drawArena() {
    const { w, h } = VIEW;
    const texture = this.textures.createCanvas('arena-stage', w, h)!;
    const art = this.textures.exists('bg') ? this.textures.get('bg').getSourceImage() as HTMLImageElement : null;
    paintArena(texture.getContext(), art);
    texture.refresh();
    if (art) this.textures.remove('bg');
    this.add.image(0, 0, 'arena-stage').setOrigin(0).setDepth(-10);
  }

  private makeActor(front: string): Actor { return { x: 0, y: 0, front, rarity: null, url: null }; }

  private drawStar(g: Phaser.GameObjects.Graphics, x: number, y: number, r: number) {
    g.fillStyle(0xffd65a, 0.96).lineStyle(Math.max(0.7, r * 0.12), 0xa47722, 0.72).beginPath();
    for (let i = 0; i < 8; i++) { const q = -Math.PI / 2 + i * Math.PI / 4, d = i % 2 ? r * 0.42 : r; const px = x + Math.cos(q) * d, py = y + Math.sin(q) * d; i ? g.lineTo(px, py) : g.moveTo(px, py); }
    g.closePath().fillPath().strokePath();
  }

  /** Pinta un actor en (x,y,z,flip) con la proyección 2.5D. scaleY = cos(flip) alterna dorso/frente. */
  private place(id: string, k: Pick<Keyframe, 'x' | 'y' | 'z' | 'flip'> & Partial<Pick<Keyframe, 'pitch' | 'roll' | 'qx' | 'qy' | 'qz' | 'qw'>>) {
    this.coinRenderer?.place(id, k, id === 'slammer' ? this.tiltVis : 0);
    if (id === 'slammer') {
      const p = toScreen(k.x, k.y, k.z);
      const actor = this.actors.get(id)!;
      actor.x = p.x; actor.y = p.y;
    }
  }

  private invalidate() {
    this.dirty = true;
    this.sleepAfterRender = false;
    if (this.game.loop.running || this.wakeQueued) return;
    this.wakeQueued = true;
    queueMicrotask(() => {
      this.wakeQueued = false;
      if (this.sys.isActive() && !this.game.loop.running) this.game.loop.wake();
    });
  }

  private onTeardown(cleanup: () => void) {
    const { SHUTDOWN, DESTROY } = Phaser.Scenes.Events;
    const dispose = () => {
      this.events.off(SHUTDOWN, dispose);
      this.events.off(DESTROY, dispose);
      cleanup();
    };
    this.events.once(SHUTDOWN, dispose);
    this.events.once(DESTROY, dispose);
  }

  resetBoard() {
    this.play?.resolve();
    this.play = null; this.prediction = undefined; this.showingResult = false;
    this.lastReplayFrame = -1;
    this.remotePose = undefined;
    this.guideCharge = undefined; this.guide.clear();
    for (const burst of this.bursts.values()) burst.killAll();
    this.reaction?.cancel();
    this.invalidate();
    this.coinRenderer?.highlight([]);
    for (let i = 0; i < TOWER; i++) {
      this.place(`t${i}`, { ...towerPose(i), flip: 0 });
    }
  }

  // ───────── tazo + guías ─────────
  /** El tazo en su punto de lanzamiento (el mío, o la previsualización del rival) y la guía del paso actual. */
  private render() {
    if (this.play || this.prediction || this.showingResult) return;
    const v = this.view, placing = v.mode === 'place', aiming = v.mode === 'aim', active = placing || aiming;
    const pose = this.remotePose ?? v.pose;
    const lp = launchPoint(pose.x, pose.y);
    this.tiltVis = pose.tilt;
    const release = active && !this.reducedMotion.matches ? this.grip : undefined;
    const rest = launchMotion(lp.x, lp.y, 0, INPUT_LIMITS.minPower, pose.tilt, release, lp.z);
    this.place('slammer', freeFlightFrame(rest, 0));

    const cursor = this.drag?.kind === 'move' ? 'grabbing' : placing ? 'grab' : aiming ? 'crosshair' : 'default';
    if (this.game.canvas.style.cursor !== cursor) this.game.canvas.style.cursor = cursor;

    const d = this.drag, aim = d?.kind === 'pull' && aiming ? this.aimAt(d.px, d.py, d.px - d.ax, d.py - d.ay) : null;
    if (d?.kind === 'pull') this.cb.onAim?.(aim?.angle ?? null);
    if (d || this.guideCharge) {
      this.guide.clear();
      this.drawChargeArc(rest, active && !!d, aim?.power ?? INPUT_LIMITS.minPower);
    }
  }

  /** Apunta desde el tazo hasta el puntero (px, py); (dx, dy) es el largo del arrastre, que define la potencia. */
  private aimAt(px: number, py: number, dx: number, dy: number) {
    const lp = launchPoint(this.view.pose.x, this.view.pose.y), from = toScreen(lp.x, lp.y, lp.z);
    return aimAtPoint(from, { x: px, y: py }, dx, dy);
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
      g.lineStyle(AIM_STYLE.stroke, CHARGE_COLORS[Number(gold)]![i]!, alpha * 0.85).lineBetween(a.x, a.y, b.x, b.y);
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
        const s = this.actors.get('slammer')!;
        if (Math.hypot(p.x - s.x, p.y - s.y) > R_PX * 1.6) return;
        const lp = launchPoint(pose.x, pose.y), ground = toScreen(lp.x, lp.y, lp.z);
        this.view = { ...this.view, pose: { ...pose } };
        this.drag = { kind: 'move', off: { x: ground.x - p.x, y: ground.y - p.y }, px: p.x, py: p.y };
      } else this.drag = { kind: 'pull', ax: p.x, ay: p.y, px: p.x, py: p.y };
      this.pointerId = event.pointerId;
      canvas.setPointerCapture(event.pointerId);
      event.preventDefault();
      this.chargeStarted = 0;
      this.pointerLean = poseZero();
      this.lastPointerMotion = performance.now();
      this.invalidate();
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
        this.view.pose.x = x; this.view.pose.y = y;
        this.cb.onPlace?.(x, y);
      }
      this.invalidate();
    };
    const release = (event: PointerEvent) => {
      const d = this.drag;
      if (!d || event.pointerId !== this.pointerId) return;
      const p = point(event);
      this.cancelDrag();
      const aim = d.kind === 'pull' ? this.aimAt(p.x, p.y, p.x - d.ax, p.y - d.ay) : null;
      if (this.view.mode === 'aim' && !this.play && aim) {
        const input = { ...this.view.pose, angle: aim.angle, power: aim.power, release: this.reducedMotion.matches ? poseZero() : { ...this.grip } };
        if (this.cb.onThrow?.(input)) this.beginFlight(input);
      }
      this.invalidate();
    };
    const cancel = (event?: PointerEvent) => {
      if (!this.drag || (event && event.pointerId !== this.pointerId)) return;
      this.cancelDrag(); this.invalidate();
    };
    canvas.addEventListener('pointerdown', down);
    canvas.addEventListener('pointermove', move);
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', cancel);
    canvas.addEventListener('lostpointercapture', cancel);
    const blur = () => cancel();
    window.addEventListener('blur', blur);
    this.onTeardown(() => {
      this.cancelDrag();
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', release);
      canvas.removeEventListener('pointercancel', cancel);
      canvas.removeEventListener('lostpointercapture', cancel);
      window.removeEventListener('blur', blur);
    });
  }

  setSlammer(url: string | null, rarity: string | null = null) {
    this.setArtwork('slammer', url, rarity);
  }

  setTower(items: { url: string | null; rarity: string | null }[]) {
    for (let i = 0; i < TOWER; i++) this.setArtwork('t' + i, items[i]?.url ?? null, items[i]?.rarity ?? null);
  }

  private setArtwork(id: string, url: string | null, rarity: string | null) {
    const actor = this.actors.get(id)!;
    if (actor.url === url && actor.rarity === rarity) return;
    actor.url = url; actor.rarity = rarity;
    const key = url ? 'coin:' + url : null;
    const cropped = key && key + ':crop';
    actor.front = cropped && this.textures.exists(cropped) ? cropped : id === 'slammer' ? 'slammer' : 'front';
    this.syncArtwork(id, actor);
    if (!key || !url || actor.front === cropped || this.loading.has(key)) return;
    this.loading.add(key);
    this.load.image(key, url);
    this.load.start();
  }

  private syncArtwork(id: string, actor: Actor) {
    this.coinRenderer?.setFaces(id, actor.front);
    const rarity = actor.rarity;
    this.coinRenderer?.setRarity(id, rarity ? RARITY_COLOR[rarity] ?? 0xffb7e8 : null, RARITY_TIER[rarity ?? ''] ?? 0);
    this.invalidate();
  }

  private onTextureReady(key: string) {
    if (!this.loading.delete(key)) return;
    const im = this.textures.get(key).getSourceImage() as HTMLImageElement;
    const cropped = key + ':crop', d = 256;
    const tex = this.textures.createCanvas(cropped, d, d)!, ctx = tex.getContext();
    const side = Math.min(im.width, im.height), sy = (im.height - side) * 0.12;
    ctx.beginPath(); ctx.arc(d / 2, d / 2, d / 2 - 1, 0, Math.PI * 2); ctx.clip();
    ctx.drawImage(im, 0, sy, side, side, 0, 0, d, d); tex.refresh();
    this.textures.remove(key);
    for (const [id, actor] of this.actors) {
      if (!actor.url || 'coin:' + actor.url !== key) continue;
      actor.front = cropped;
      this.syncArtwork(id, actor);
    }
  }

  private onTextureError(file: Phaser.Loader.File) { this.loading.delete(file.key); }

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
    this.guide.clear();
    this.game.canvas.style.cursor = 'default';
  }

  setView(v: ArenaView) {
    if (v.mode === 'place' || v.mode === 'aim') this.prediction = undefined;
    if (v.mode !== this.view.mode && this.drag) this.cancelDrag();
    if (v.mode === 'place' && this.view.mode !== 'place') {
      this.grip = poseZero(); this.gripVelocity = poseZero(); this.pointerLean = poseZero();
      this.guideCharge = undefined; this.chargeStarted = 0; this.guide.clear();
    }
    const before = this.view;
    if (v.mode === 'idle' && before.mode === 'idle' && !this.play && !this.showingResult && !this.reducedMotion.matches
      && (before.pose.x !== v.pose.x || before.pose.y !== v.pose.y || before.pose.tilt !== v.pose.tilt)) {
      this.remotePose ??= { ...before.pose };
    } else if (v.mode !== 'idle') this.remotePose = undefined;
    this.view = this.drag?.kind === 'move' ? { ...v, pose: this.view.pose } : v;
    this.invalidate();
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
  playResult(sim: SimResult, startedAt = Date.now(), options: PlaybackOptions = {}): Promise<void> {
    this.cancelDrag();
    const previous = this.play?.options.provisional && this.play.startedAt === startedAt ? this.play : null;
    if (!previous) this.coinRenderer?.highlight([]);
    this.play?.resolve(); this.showingResult = false; this.guide.clear(); this.guideCharge = undefined; this.tiltVis = sim.tilt;
    this.game.canvas.style.cursor = 'default';
    this.lastReplayFrame = -1;
    if (!previous) this.sampled.clear();
    this.invalidate();
    const prediction = this.prediction;
    const handoffElapsed = previous?.handoffElapsed ?? Math.max(0, Date.now() - startedAt);
    const predictedMs = prediction?.lastTime ?? 0;
    const lead = previous?.lead ?? Math.max(0, predictedMs - handoffElapsed);
    const correction = previous?.correction ?? prediction?.frame;
    this.prediction = undefined;
    if (!previous) this.sfx(520, 0.28, 'sine', 0.1); // "zumbido" del tazo al salir
    return new Promise((resolve) => { this.play = { sim, startedAt, resolve, ev: previous?.ev ?? 0, options, lead, handoffElapsed, correction, counted: -1, accentPlayed: false }; });
  }

  update(_time?: number, delta = 16) {
    const now = performance.now();
    const prediction = this.prediction;
    let moving = false;
    if (prediction) {
      const t = Math.min(prediction.seconds, (now - prediction.started) / 1000);
      if (t * 1000 !== prediction.lastTime || this.dirty) {
        prediction.lastTime = t * 1000;
        const frame = freeFlightFrame(prediction.motion, t);
        prediction.frame = frame;
        this.place('slammer', frame);
        moving = true;
      }
    } else if (this.play) {
      moving = this.updatePlayback(this.play);
    } else if (!this.showingResult) {
      const active = this.view.mode === 'place' || this.view.mode === 'aim';
      const wobble = active && !this.reducedMotion.matches;
      if (wobble) this.updateGrip(Math.min(delta, 50));
      if (this.remotePose) {
        const target = this.view.pose;
        const factor = 1 - Math.exp(-Math.min(delta, 50) / 45);
        for (const axis of ['x', 'y', 'tilt'] as const) this.remotePose[axis] += (target[axis] - this.remotePose[axis]) * factor;
        if (Math.abs(target.x - this.remotePose.x) + Math.abs(target.y - this.remotePose.y) + Math.abs(target.tilt - this.remotePose.tilt) < 0.001) this.remotePose = undefined;
        this.dirty = true;
      }
      moving = wobble || !!this.remotePose;
      if (this.dirty || moving || this.guideCharge) this.render();
    }
    this.dirty = false;
    this.coinRenderer?.render(now, moving);
    this.sleepAfterRender = !moving && (!this.play || this.play.options.provisional === true)
      && !this.guideCharge && this.loading.size === 0;
    if (this.sleepAfterRender) {
      for (const burst of this.bursts.values()) if (burst.getAliveParticleCount()) this.sleepAfterRender = false;
    }
  }

  private updatePlayback(pl: NonNullable<ArenaScene['play']>) {
    const { sim } = pl, last = sim.durationMs;
    const elapsed = Math.max(0, Date.now() - pl.startedAt);
    const t = elapsed + Math.max(0, pl.lead - Math.max(0, elapsed - pl.handoffElapsed) * 0.55);
    const playbackTime = Math.min(t, last);
    const moving = this.lastReplayFrame !== playbackTime;
    if (moving) {
      this.lastReplayFrame = playbackTime;
      const blend = pl.correction ? clamp((elapsed - pl.handoffElapsed) / 90, 0, 1) : 1;
      for (const e of sim.entities) {
        let cursor = this.sampled.get(e.id);
        if (!cursor) {
          cursor = { index: 0, frame: { t: 0, x: 0, y: 0, z: 0, flip: 0 } };
          this.sampled.set(e.id, cursor);
        }
        const frame = sample(e.frames, playbackTime, cursor);
        this.place(e.id, e.id === 'slammer' && pl.correction && blend < 1
          ? interpolate(pl.correction, frame, blend * blend * (3 - 2 * blend), this.correctionFrame)
          : frame);
      }
    }

    while (pl.ev < sim.events.length && sim.events[pl.ev]!.t <= t) {
      const event = sim.events[pl.ev++]!;
      if (t - event.t < 160) this.fx(event);
    }
    if (pl.options.provisional || playbackTime < last) return moving;
    const startsAt = Math.max(pl.startedAt + last, pl.options.revealAt ?? 0);
    const age = Date.now() - startsAt;
    if (age < 0) return moving;
    const tier = resultCelebration(sim.faceUpCount);
    const count = scoreCountAt(sim, last + age);
    if (pl.counted < 0 && age < tier.duration) {
      pl.options.onResolution?.({ startsAt, coins: this.revealCoins(sim), limitedEffects: this.coinRenderer?.limitedEffects ?? true });
    }
    if (count > pl.counted) {
      pl.counted = count;
      if (count && age - (tier.points[count - 1] ?? 0) < 100) {
        const note = [740, 831, 932, 1047, 1245][count - 1]!;
        this.sfx(note, .12, 'sine', .115, 0, .92);
        this.sfx(note * 2, .075, 'sine', .03, 0, .93);
      }
      pl.options.onCount?.(count);
    }
    if (!pl.accentPlayed && age >= tier.accentAt) {
      pl.accentPlayed = true;
      if (sim.faceUpCount === TOWER) pl.options.onCount?.(count, true);
      if (tier.chime.length && age - tier.accentAt < 125) {
        if (sim.faceUpCount === TOWER) this.sfx(132, .14, 'triangle', .115);
        tier.chime.forEach((note, i) => this.sfx(note, .25, 'sine', .07, i * (sim.faceUpCount === TOWER ? .035 : .055), .97));
      }
    }
    if (age >= tier.duration) {
      this.play = null;
      this.showingResult = true;
      pl.resolve();
    }
    return moving;
  }

  private revealCoins(sim: SimResult): RevealedCoin[] {
    return sim.faceUp.flatMap((up, slot) => {
      if (!up) return [];
      const id = `t${slot}`, actor = this.actors.get(id);
      const pose = sim.entities.find(entity => entity.id === id)?.frames.at(-1) ?? towerPose(slot);
      const screen = toScreen(pose.x, pose.y, pose.z);
      const image = this.textures.get(actor?.front ?? 'front').getSourceImage() as RevealedCoin['image'];
      return [{ slot, ...screen, image, diameter: R_PX * 2 * perspectiveScale(pose.y, pose.z) }];
    });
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
    }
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
      emitter.reserve(24);
      this.bursts.set(tint, emitter);
    }
  }

  private burst(x: number, y: number, n: number, tint: number) {
    this.bursts.get(tint)?.emitParticleAt(x, y, n);
  }
  /** SFX sintetizado con WebAudio (sin assets). Se puede sustituir por this.sound.add('hit'). */
  private sfx(freq: number, dur: number, type: OscillatorType, vol: number, delay = 0, tail = 0.4) {
    if (this.muted) return;
    const sm = this.sound as Phaser.Sound.WebAudioSoundManager; const ctx = sm.context; if (!ctx) return;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.onended = () => { o.disconnect(); g.disconnect(); };
    const start = ctx.currentTime + delay;
    o.type = type; o.frequency.setValueAtTime(freq, start); o.frequency.exponentialRampToValueAtTime(freq * tail, start + dur);
    g.gain.setValueAtTime(vol, start); g.gain.exponentialRampToValueAtTime(0.001, start + dur);
    o.connect(g).connect(ctx.destination); o.start(start); o.stop(start + dur);
  }

  // ───────── ArenaApi ─────────
  setMuted(m: boolean) { this.muted = m; }
}


// La reproducción recorre los keyframes en orden, sin volver a buscarlos desde cero.
function sample(frames: Keyframe[], t: number, cursor: { index: number; frame: Keyframe }): Keyframe {
  let i = Math.min(cursor.index, frames.length - 1);
  while (i > 0 && frames[i]!.t > t) i--;
  while (i + 1 < frames.length && frames[i + 1]!.t <= t) i++;
  cursor.index = i;
  const a = frames[i]!, b = frames[i + 1];
  if (!b || t <= a.t) return a;
  return interpolate(a, b, (t - a.t) / (b.t - a.t), cursor.frame);
}

function interpolate(a: CoinPose, b: CoinPose, k: number, out: Keyframe): Keyframe {
  out.x = a.x + (b.x - a.x) * k;
  out.y = a.y + (b.y - a.y) * k;
  out.z = a.z + (b.z - a.z) * k;
  out.flip = a.flip + (b.flip - a.flip) * k;
  if (a.qx !== undefined && a.qy !== undefined && a.qz !== undefined && a.qw !== undefined
      && b.qx !== undefined && b.qy !== undefined && b.qz !== undefined && b.qw !== undefined) {
    // q y -q son la misma orientación. Three normaliza al aplicar la rotación.
    const sign = a.qx * b.qx + a.qy * b.qy + a.qz * b.qz + a.qw * b.qw < 0 ? -1 : 1;
    out.qx = a.qx + (sign * b.qx - a.qx) * k;
    out.qy = a.qy + (sign * b.qy - a.qy) * k;
    out.qz = a.qz + (sign * b.qz - a.qz) * k;
    out.qw = a.qw + (sign * b.qw - a.qw) * k;
  } else out.qx = out.qy = out.qz = out.qw = undefined;
  return out;
}
