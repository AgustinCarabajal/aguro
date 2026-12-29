import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type Phaser from 'phaser';
import { APRON, ARENA, COIN, deckOutline } from '@aguro/shared';
import { VIEW } from './projection';
import type { Keyframe } from '@aguro/shared';
type CoinMesh = { group: THREE.Group; body: THREE.Mesh<THREE.CylinderGeometry, THREE.Material[]>; front: string; back: string; tint: number | null; tier: number; sparks?: Sparks };
type Sparks = { points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>; seeds: { a: number; speed: number; phase: number }[]; color: THREE.Color };
/** Efectos sutiles por rareza: 1 épico (destello), 2 legendario (dorado + chispas), 3 mítico (iridiscente + más chispas). */
const SPARK_COUNT = [0, 0, 6, 10] as const, GLINT_SPEED = [0, 0.05, 0.08, 0.12] as const;

/** Capa 3D transparente sobre Phaser: cilindros reales con personaje arriba, dorso AGURO abajo y canto metálico. */
export class CoinRenderer3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private coins = new Map<string, CoinMesh>();
  private textureCache = new Map<string, THREE.Texture>();
  private sideTextures = new Map<number, THREE.Texture>();
  private sideTiers = new Map<THREE.Texture, number>();
  private sparkSprite: THREE.Texture | null = null;
  private raf = 0;
  private reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private get sideTexture() { return this.sideTextureFor(null); }
  private resizeObserver: ResizeObserver;

  constructor(host: HTMLElement, private textures: Phaser.Textures.TextureManager) {
    const canvas = document.createElement('canvas'); canvas.className = 'arena-coins-3d'; canvas.setAttribute('aria-hidden', 'true'); host.appendChild(canvas);
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5)); this.renderer.setSize(VIEW.w, VIEW.h, false); this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace; // Neutral conserva la saturación de las texturas (ACES la apaga); el filtro CSS suma contraste y color.
    this.renderer.toneMapping = THREE.NeutralToneMapping; this.renderer.toneMappingExposure = 1.05; canvas.style.filter = 'saturate(1.35) contrast(1.12)';
    const elevation = Math.asin(VIEW.tilt), distance = VIEW.distance;
    const fov = 2 * Math.atan(VIEW.h / (2 * VIEW.unit * distance)) * 180 / Math.PI;
    this.camera = new THREE.PerspectiveCamera(fov, VIEW.w / VIEW.h, 0.1, 180);
    this.camera.position.set(0, Math.sin(elevation) * distance, ARENA.cy + Math.cos(elevation) * distance);
    this.camera.lookAt(0, 0, ARENA.cy);
    this.camera.setViewOffset(VIEW.w, VIEW.h, VIEW.w / 2 - VIEW.cx, VIEW.h / 2 - VIEW.cy, VIEW.w, VIEW.h);
    // Entorno tipo estudio: da reflejos reales al metal del dorso y al canto.
    const pmrem = new THREE.PMREMGenerator(this.renderer); this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; this.scene.environmentIntensity = 0.22; pmrem.dispose();
    this.scene.add(new THREE.HemisphereLight(0xdedbff, 0x393046, 1.65));
    const key = new THREE.DirectionalLight(0xfff2dc, 3.2); key.position.set(-2, 11, 2.5 + ARENA.cy); key.target.position.set(0, 0, ARENA.cy); this.scene.add(key, key.target);
    // Sombras reales sobre el piso: la luz principal proyecta las monedas sobre planos invisibles que solo muestran la sombra.
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004; key.shadow.normalBias = 0.025; key.shadow.radius = 4;
    Object.assign(key.shadow.camera, { left: -11, right: 11, top: 11, bottom: -11, near: 1, far: 40 }); key.shadow.camera.updateProjectionMatrix();
    this.addFloorShadows();
    const fill = new THREE.DirectionalLight(0x9ebdff, 1.15); fill.position.set(4, 4, -8); this.scene.add(fill);
    for (let i = 0; i < 6; i++) this.createCoin(i === 0 ? 'slammer' : `t${i - 1}`);
    this.resize();
    this.resizeObserver = new ResizeObserver(() => this.resize()); this.resizeObserver.observe(host);
  }
  private addFloorShadows() {
    const outline = Array.from({ length: 96 }, (_, i) => { const p = deckOutline(i / 96 * Math.PI * 2); return new THREE.Vector2(p.x, -p.y); });
    const material = new THREE.ShadowMaterial({ color: 0x2b1f55, opacity: 0.34, depthWrite: false });
    // Plataforma central (y = 0) y, alrededor, el piso más bajo (APRON) con un hueco para la plataforma.
    const deck = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(outline)), material);
    const ring = new THREE.Shape([new THREE.Vector2(-14, -ARENA.cy - 26), new THREE.Vector2(14, -ARENA.cy - 26), new THREE.Vector2(14, -ARENA.cy + 14), new THREE.Vector2(-14, -ARENA.cy + 14)]);
    ring.holes.push(new THREE.Path(outline.slice().reverse()));
    const apron = new THREE.Mesh(new THREE.ShapeGeometry(ring), material);
    for (const [mesh, y] of [[deck, 0.004], [apron, APRON.z + 0.004]] as const) { mesh.rotation.x = -Math.PI / 2; mesh.position.y = y; mesh.receiveShadow = true; mesh.renderOrder = -1; this.scene.add(mesh); }
  }
  /** Canto metálico; con rareza, el borde se pinta con su color y se desvanece hacia abajo. */
  private sideTextureFor(color: number | null, tier = 0) {
    const key = color === null ? -1 : color * 4 + tier; let tex = this.sideTextures.get(key);
    if (!tex) { tex = this.makeSideTexture(color, tier); this.sideTextures.set(key, tex); if (tier > 0) this.sideTiers.set(tex, tier); }
    return tex;
  }
  private makeSideTexture(color: number | null, tier: number) {
    const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 64; const ctx = canvas.getContext('2d')!;
    // Canto completamente liso: un degradado suave, sin bandas ni líneas.
    const g = ctx.createLinearGradient(0, 0, 0, 64); g.addColorStop(0, '#e4e1ec'); g.addColorStop(1, '#b4b1c2'); ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 64);
    if (color !== null) {
      const hex = '#' + color.toString(16).padStart(6, '0'), tint = ctx.createLinearGradient(0, 0, 0, 64);
      tint.addColorStop(0, hex); tint.addColorStop(0.55, hex + 'aa'); tint.addColorStop(1, hex + '00');
      ctx.fillStyle = tint; ctx.fillRect(0, 0, 256, 64);
    }
    if (tier >= 3) { // mítico: iridiscencia continua (mismo color al inicio y al final: el mosaico no tiene costura)
      const rainbow = ctx.createLinearGradient(0, 0, 256, 0);
      for (let i = 0; i <= 6; i++) rainbow.addColorStop(i / 6, `hsla(${(i % 6) * 60}, 95%, 72%, 0.34)`);
      ctx.fillStyle = rainbow; ctx.fillRect(0, 0, 256, 64);
    }
    if (tier >= 1) { // destello que recorre el canto al desplazar el offset de la textura
      const glint = ctx.createLinearGradient(88, 0, 168, 0);
      glint.addColorStop(0, 'rgba(255,255,255,0)'); glint.addColorStop(0.5, `rgba(255,255,255,${[0, 0.5, 0.62, 0.72][tier]})`); glint.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = glint; ctx.fillRect(0, 0, 256, 64);
    }
    const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = THREE.RepeatWrapping; tex.repeat.set(2, 1); tex.anisotropy = 2; return tex;
  }
  private texture(key: string): THREE.Texture {
    let tex = this.textureCache.get(key); if (tex) return tex;
    const source = this.textures.get(key).getSourceImage() as HTMLImageElement | HTMLCanvasElement;
    tex = new THREE.Texture(source); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; tex.needsUpdate = true; this.textureCache.set(key, tex); return tex;
  }
  private rimGeometry(core: number, bevel: number) {
    const half = COIN.thickness / 2, pts: THREE.Vector2[] = [], steps = 8;
    for (let i = 0; i <= steps; i++) { const a = -Math.PI / 2 * (1 - i / steps); pts.push(new THREE.Vector2(core + bevel * Math.cos(a), -half + bevel + bevel * Math.sin(a))); }
    for (let i = 0; i <= steps; i++) { const a = Math.PI / 2 * (i / steps); pts.push(new THREE.Vector2(core + bevel * Math.cos(a), half - bevel + bevel * Math.sin(a))); }
    return new THREE.LatheGeometry(pts, 64);
  }
  /** El dorso AGURO es metal pulido con reflejos; la cara del personaje queda más mate para no perder la ilustración. */
  private styleFace(mat: THREE.MeshStandardMaterial, isBack: boolean) {
    mat.metalness = isBack ? 0.5 : 0.12; mat.roughness = isBack ? 0.34 : 0.5; mat.color.set(isBack ? 0xb9b6c4 : 0xffffff); mat.envMapIntensity = isBack ? 1 : 0.4; mat.needsUpdate = true;
  }
  private createCoin(id: string) {
    const group = new THREE.Group(), bevel = COIN.thickness * 0.32, core = COIN.radius - bevel;
    // Caras planas un poco más chicas + canto redondeado (perfil de revolución) para que el borde se vea cilíndrico.
    const geometry = new THREE.CylinderGeometry(core, core, COIN.thickness, 64, 1, false);
    const side = new THREE.MeshStandardMaterial({ map: this.sideTexture, color: 0xe5e4ea, metalness: 0.28, roughness: 0.24 });
    const isSlammer = id === 'slammer';
    const face = new THREE.MeshStandardMaterial({ map: this.texture(isSlammer ? 'front' : 'back'), side: THREE.DoubleSide }); this.styleFace(face, !isSlammer);
    const reverse = new THREE.MeshStandardMaterial({ map: this.texture(isSlammer ? 'back' : 'front'), side: THREE.DoubleSide }); this.styleFace(reverse, isSlammer);
    const body = new THREE.Mesh(geometry, [side, face, reverse]); body.castShadow = true; body.receiveShadow = true; body.frustumCulled = false; group.add(body);
    const rim = new THREE.Mesh(this.rimGeometry(core, bevel), side); rim.castShadow = true; rim.receiveShadow = true; rim.frustumCulled = false; body.add(rim); this.scene.add(group);
    this.coins.set(id, { group, body, front: 'front', back: 'back', tint: null, tier: 0 });
  }
  setRarity(id: string, color: number | null, tier = 0) {
    const coin = this.coins.get(id); if (!coin || coin.tint === color && coin.tier === tier) return;
    coin.tint = color; coin.tier = tier;
    const side = coin.body.material[0] as THREE.MeshStandardMaterial; side.map = this.sideTextureFor(color, tier); side.needsUpdate = true;
    this.setSparks(coin, color ?? 0xffffff, tier); this.syncLoop();
  }
  private sprite() {
    if (this.sparkSprite) return this.sparkSprite;
    const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d')!, g = x.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 32, 32);
    return this.sparkSprite = new THREE.CanvasTexture(c);
  }
  /** Partículas mínimas que suben desde el borde de la moneda (solo legendario y mítico). */
  private setSparks(coin: CoinMesh, color: number, tier: number) {
    if (coin.sparks) { coin.group.remove(coin.sparks.points); coin.sparks.points.geometry.dispose(); coin.sparks.points.material.dispose(); coin.sparks = undefined; }
    const n = SPARK_COUNT[tier] ?? 0; if (!n) return;
    const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3)); geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const material = new THREE.PointsMaterial({ map: this.sprite(), size: 0.17, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true });
    const points = new THREE.Points(geometry, material); points.frustumCulled = false; coin.group.add(points);
    coin.sparks = { points, color: new THREE.Color(color), seeds: Array.from({ length: n }, (_, i) => ({ a: Math.random() * Math.PI * 2, speed: 0.22 + Math.random() * 0.2, phase: i / n + Math.random() * 0.1 })) };
  }
  private syncLoop() {
    const active = !this.reduceMotion.matches && [...this.coins.values()].some((c) => c.tier > 0);
    if (active && !this.raf) { const tick = (now: number) => { this.raf = requestAnimationFrame(tick); this.animate(now / 1000); this.render(); }; this.raf = requestAnimationFrame(tick); }
    else if (!active && this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
  }
  private animate(t: number) {
    for (const [tex, tier] of this.sideTiers) tex.offset.x = (t * GLINT_SPEED[tier]!) % 1;
    for (const coin of this.coins.values()) {
      const sp = coin.sparks; if (!sp || !coin.group.visible) continue;
      const pos = sp.points.geometry.getAttribute('position') as THREE.BufferAttribute, col = sp.points.geometry.getAttribute('color') as THREE.BufferAttribute;
      const mythic = coin.tier >= 3, r = COIN.radius * 0.98, tmp = new THREE.Color();
      sp.seeds.forEach((p, i) => {
        const life = (t * p.speed + p.phase) % 1, fade = Math.sin(Math.PI * life) ** 2, ang = p.a + life * 0.8;
        pos.setXYZ(i, Math.cos(ang) * r, COIN.thickness * 0.5 + life * 0.55, Math.sin(ang) * r);
        const c = mythic ? tmp.setHSL((t * 0.15 + i / sp.seeds.length) % 1, 0.9, 0.78) : sp.color;
        col.setXYZ(i, c.r * fade * 0.85, c.g * fade * 0.85, c.b * fade * 0.85);
      });
      pos.needsUpdate = true; col.needsUpdate = true;
    }
  }
  setFaces(id: string, front: string, back = 'back') {
    const coin = this.coins.get(id); if (!coin || coin.front === front && coin.back === back) return;
    coin.front = front; coin.back = back;
    const top = coin.body.material[1] as THREE.MeshStandardMaterial, bottom = coin.body.material[2] as THREE.MeshStandardMaterial;
    const isSlammer = id === 'slammer'; top.map = this.texture(isSlammer ? front : back); this.styleFace(top, !isSlammer); bottom.map = this.texture(isSlammer ? back : front); this.styleFace(bottom, isSlammer);
  }
  place(id: string, frame: Pick<Keyframe, 'x' | 'y' | 'z'> & Partial<Pick<Keyframe, 'qx' | 'qy' | 'qz' | 'qw'>>, tilt = 0) {
    const coin = this.coins.get(id); if (!coin) return;
    coin.group.visible = frame.z > -5;
    coin.group.position.set(frame.x, frame.z, frame.y);
    if (frame.qx !== undefined && frame.qy !== undefined && frame.qz !== undefined && frame.qw !== undefined) coin.group.quaternion.set(frame.qx, frame.qy, frame.qz, frame.qw).normalize();
    else coin.group.quaternion.setFromEuler(new THREE.Euler(id === 'slammer' ? tilt * Math.PI / 2 : 0, 0, 0, 'XYZ'));
  }
  render() { this.renderer.render(this.scene, this.camera); }
  setZoom(zoom: number) { this.camera.zoom = zoom; this.camera.updateProjectionMatrix(); this.render(); }
  resize() {
    const canvas = this.renderer.domElement, host = canvas.parentElement;
    const game = host?.querySelector<HTMLCanvasElement>('canvas:not(.arena-coins-3d)');
    if (!game || !host) return;
    const bounds = game.getBoundingClientRect(), parent = host.getBoundingClientRect();
    canvas.style.left = `${bounds.left - parent.left - host.clientLeft}px`;
    canvas.style.top = `${bounds.top - parent.top - host.clientTop}px`;
    canvas.style.width = `${bounds.width}px`;
    canvas.style.height = `${bounds.height}px`;
  }
  highlight(ids: string[]) {
    for (const [id, coin] of this.coins) for (const mat of coin.body.material.slice(1) as THREE.MeshStandardMaterial[]) { const on = ids.includes(id); mat.emissive.set(on ? 0xf5a8ff : 0x000000); mat.emissiveIntensity = on ? 0.45 : 0; }
    this.render();
  }
  destroy() {
    this.resizeObserver.disconnect(); if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0;
    for (const { group, body } of this.coins.values()) { this.scene.remove(group); body.geometry.dispose(); (body.children[0] as THREE.Mesh | undefined)?.geometry.dispose(); body.material.forEach((m) => m.dispose()); }
    this.textureCache.forEach((t) => t.dispose()); this.sideTextures.forEach((t) => t.dispose()); this.renderer.dispose(); this.renderer.domElement.remove(); this.coins.clear();
  }
}
