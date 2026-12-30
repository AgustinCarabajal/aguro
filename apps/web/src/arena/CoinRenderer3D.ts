import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type Phaser from 'phaser';
import { APRON, ARENA, CFG, COIN, isOnDeck } from '@aguro/shared';
import { VIEW } from './projection';
import type { Keyframe } from '@aguro/shared';
type CoinMesh = {
  group: THREE.Group;
  body: THREE.Mesh<THREE.CylinderGeometry, THREE.Material[]>;
  front: string;
  back: string;
  tint: number | null;
  tier: number;
  shadowIndex: number;
  sparks?: Sparks;
};
type Sparks = { points: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>; seeds: { a: number; speed: number; phase: number }[]; color: THREE.Color };
/** Efectos sutiles por rareza: 1 épico (destello), 2 legendario (dorado + chispas), 3 mítico (iridiscente + más chispas). */
const SPARK_COUNT = [0, 0, 6, 10] as const, GLINT_SPEED = [0, 0.05, 0.08, 0.12] as const;
const COIN_COUNT = CFG.match.towerSize + 1;
// Círculo útil del PNG de 1254 px, excluyendo el margen transparente asimétrico.
const BACK_UV = { centerX: 618.5 / 1254, centerY: 1 - 624.5 / 1254, span: 1228 / 1254 };

function gradeCoinColor(shader: THREE.WebGLProgramParametersWithUniforms) {
  shader.fragmentShader = shader.fragmentShader.replace('#include <colorspace_fragment>', `
    #include <colorspace_fragment>
    float brightness = dot(gl_FragColor.rgb, vec3(0.213, 0.715, 0.072));
    gl_FragColor.rgb = clamp((mix(vec3(brightness), gl_FragColor.rgb, 1.35) - 0.5) * 1.12 + 0.5, 0.0, 1.0);
  `);
}

/** Capa 3D transparente sobre Phaser: fichas biseladas con dos caras y canto satinado. */
export class CoinRenderer3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private coins = new Map<string, CoinMesh>();
  private textureCache = new Map<string, THREE.Texture>();
  private sideTextures = new Map<number, THREE.Texture>();
  private sideTiers = new Map<THREE.Texture, number>();
  private sparkSprite: THREE.Texture | null = null;
  private readonly bodyGeometry: THREE.CylinderGeometry;
  private readonly rim: THREE.LatheGeometry;
  private readonly shadowGeometry = new THREE.PlaneGeometry(1, 1);
  private readonly shadowTexture = this.softSprite();
  private readonly shadows: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  private readonly shadowOpacity = new THREE.InstancedBufferAttribute(new Float32Array(COIN_COUNT), 1).setUsage(THREE.DynamicDrawUsage);
  private readonly shadowTransform = new THREE.Object3D();
  private readonly euler = new THREE.Euler();
  private readonly color = new THREE.Color();
  private readonly environment: THREE.WebGLRenderTarget;
  private dirty = true;
  private width = 0;
  private height = 0;
  private quality = 0;
  get limitedEffects() { return this.quality > 0; }
  private frames = 0;
  private slowFrames = 0;
  private fastWindows = 0;
  private lastFrame = 0;
  private lastEffects = -Infinity;
  private reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  private get sideTexture() { return this.sideTextureFor(null); }

  constructor(host: HTMLElement, private textures: Phaser.Textures.TextureManager, private readonly defaultBack: boolean) {
    const canvas = document.createElement('canvas'); canvas.className = 'arena-coins-3d'; canvas.setAttribute('aria-hidden', 'true');
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, powerPreference: 'high-performance' });
    host.appendChild(canvas);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NeutralToneMapping; this.renderer.toneMappingExposure = 1.05;
    const elevation = Math.asin(VIEW.tilt), distance = VIEW.distance;
    const fov = 2 * Math.atan(VIEW.h / (2 * VIEW.unit * distance)) * 180 / Math.PI;
    this.camera = new THREE.PerspectiveCamera(fov, VIEW.w / VIEW.h, 0.1, 180);
    this.camera.position.set(0, Math.sin(elevation) * distance, ARENA.cy + Math.cos(elevation) * distance);
    this.camera.lookAt(0, 0, ARENA.cy);
    this.camera.setViewOffset(VIEW.w, VIEW.h, VIEW.w / 2 - VIEW.cx, VIEW.h / 2 - VIEW.cy, VIEW.w, VIEW.h);
    // Entorno de las ilustraciones frontales y los dorsos personalizados.
    const studio = new RoomEnvironment();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.environment = pmrem.fromScene(studio, 0.04, 0.1, 100, { size: 64 });
    this.scene.environment = this.environment.texture;
    this.scene.environmentIntensity = 0.22;
    studio.dispose(); pmrem.dispose();
    this.scene.add(new THREE.HemisphereLight(0xdedbff, 0x393046, 1.65));
    const key = new THREE.DirectionalLight(0xfff2dc, 3.2); key.position.set(-2, 11, 2.5 + ARENA.cy); key.target.position.set(0, 0, ARENA.cy); this.scene.add(key, key.target);
    const fill = new THREE.DirectionalLight(0x9ebdff, 1.15); fill.position.set(4, 4, -8); this.scene.add(fill);
    const bevel = COIN.thickness * 0.32, core = COIN.radius - bevel;
    this.bodyGeometry = new THREE.CylinderGeometry(core, core, COIN.thickness, 48, 1, false);
    this.bodyGeometry.groups.shift(); // El perfil redondeado cubre el lateral.
    this.rim = this.rimGeometry(core, bevel);
    this.shadows = this.createShadows();
    for (let i = 0; i < COIN_COUNT; i++) this.createCoin(i === 0 ? 'slammer' : `t${i - 1}`, i);
    this.resize();
  }
  private createShadows() {
    const material = new THREE.MeshBasicMaterial({
      map: this.shadowTexture, color: 0x2b1f55, transparent: true, depthWrite: false,
    });
    material.onBeforeCompile = shader => {
      shader.vertexShader = 'attribute float shadowOpacity; varying float vShadowOpacity;\n'
        + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvShadowOpacity = shadowOpacity;');
      shader.fragmentShader = 'varying float vShadowOpacity;\n'
        + shader.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= vShadowOpacity;');
    };
    this.shadowGeometry.setAttribute('shadowOpacity', this.shadowOpacity);
    const shadows = new THREE.InstancedMesh(this.shadowGeometry, material, COIN_COUNT);
    shadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    shadows.frustumCulled = false;
    shadows.renderOrder = -1;
    this.shadowTransform.rotation.x = -Math.PI / 2;
    this.scene.add(shadows);
    return shadows;
  }
  /** El canto conserva el tinte y los destellos de rareza. */
  private sideTextureFor(color: number | null, tier = 0) {
    const key = color === null ? -1 : color * 4 + tier; let tex = this.sideTextures.get(key);
    if (!tex) { tex = this.makeSideTexture(color, tier); this.sideTextures.set(key, tex); if (tier > 0) this.sideTiers.set(tex, tier); }
    return tex;
  }
  private makeSideTexture(color: number | null, tier: number) {
    const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 64; const ctx = canvas.getContext('2d')!;
    // Canto completamente liso: un degradado suave, sin bandas ni líneas.
    const g = ctx.createLinearGradient(0, 0, 0, 64); g.addColorStop(0, '#e4e1ec'); g.addColorStop(1, '#d0c9df'); ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 64);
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
    tex = new THREE.Texture(source); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 2;
    if (key === 'back' && this.defaultBack && source instanceof HTMLImageElement) {
      const { centerX, centerY, span } = BACK_UV;
      tex.repeat.set(span, span);
      tex.center.set(0.5, 0.5);
      tex.offset.set(centerX - 0.5, centerY - 0.5);
      // Las tapas del cilindro usan coseno en U; este giro alinea el logo con el tablero.
      tex.rotation = Math.PI / 2;
    }
    tex.needsUpdate = true; this.textureCache.set(key, tex); return tex;
  }
  private rimGeometry(core: number, bevel: number) {
    const half = COIN.thickness / 2, pts: THREE.Vector2[] = [], steps = 3;
    for (let i = 0; i <= steps; i++) { const a = -Math.PI / 2 * (1 - i / steps); pts.push(new THREE.Vector2(core + bevel * Math.cos(a), -half + bevel + bevel * Math.sin(a))); }
    for (let i = 0; i <= steps; i++) { const a = Math.PI / 2 * (i / steps); pts.push(new THREE.Vector2(core + bevel * Math.cos(a), half - bevel + bevel * Math.sin(a))); }
    return new THREE.LatheGeometry(pts, 48);
  }
  private styleFace(mat: THREE.MeshStandardMaterial, backKey?: string) {
    const isBack = backKey !== undefined;
    const plastic = backKey === 'back' && this.defaultBack;
    mat.metalness = plastic ? 0 : isBack ? 0.5 : 0.12;
    mat.roughness = plastic ? 0.7 : isBack ? 0.34 : 0.5;
    mat.color.set(isBack && !plastic ? 0xb9b6c4 : 0xffffff);
    if (plastic) mat.color.multiplyScalar(0.78);
    mat.envMapIntensity = plastic ? 0 : isBack ? 1 : 0.4;
    mat.transparent = plastic;
    mat.alphaTest = plastic ? 0.035 : 0;
    mat.onBeforeCompile = plastic ? THREE.Material.prototype.onBeforeCompile : gradeCoinColor;
    mat.needsUpdate = true;
  }
  private createCoin(id: string, shadowIndex: number) {
    const group = new THREE.Group();
    const side = new THREE.MeshStandardMaterial({ map: this.sideTexture, color: 0xe5e4ea, metalness: 0, roughness: 0.74, envMapIntensity: 0 });
    const isSlammer = id === 'slammer';
    const face = new THREE.MeshStandardMaterial({ map: this.texture(isSlammer ? 'slammer' : 'back') }); this.styleFace(face, isSlammer ? undefined : 'back');
    const reverse = new THREE.MeshStandardMaterial({ map: this.texture(isSlammer ? 'back' : 'front') }); this.styleFace(reverse, isSlammer ? 'back' : undefined);
    const body = new THREE.Mesh(this.bodyGeometry, [side, face, reverse]);
    group.add(body);
    body.add(new THREE.Mesh(this.rim, side));
    this.scene.add(group);
    this.coins.set(id, { group, body, shadowIndex, front: isSlammer ? 'slammer' : 'front', back: 'back', tint: null, tier: 0 });
  }
  setRarity(id: string, color: number | null, tier = 0) {
    const coin = this.coins.get(id); if (!coin || coin.tint === color && coin.tier === tier) return;
    coin.tint = color; coin.tier = tier;
    const side = coin.body.material[0] as THREE.MeshStandardMaterial; side.map = this.sideTextureFor(color, tier); side.needsUpdate = true;
    this.setSparks(coin, color ?? 0xffffff, tier); this.dirty = true;
  }
  private softSprite() {
    const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d')!, g = x.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 32, 32);
    return new THREE.CanvasTexture(c);
  }
  /** Partículas mínimas que suben desde el borde de la moneda (solo legendario y mítico). */
  private setSparks(coin: CoinMesh, color: number, tier: number) {
    const n = SPARK_COUNT[tier] ?? 0;
    if (!n) { if (coin.sparks) coin.sparks.points.visible = false; return; }
    if (!coin.sparks) {
      const capacity = SPARK_COUNT[3];
      const geometry = new THREE.BufferGeometry();
      for (const name of ['position', 'color']) {
        geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage));
      }
      const material = new THREE.PointsMaterial({ map: this.sparkSprite ??= this.softSprite(), size: 0.17, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true });
      const points = new THREE.Points(geometry, material);
      points.frustumCulled = false;
      coin.group.add(points);
      coin.sparks = { points, color: new THREE.Color(), seeds: Array.from({ length: capacity }, (_, i) => ({
        a: Math.random() * Math.PI * 2, speed: 0.22 + Math.random() * 0.2, phase: i / capacity + Math.random() * 0.1,
      })) };
    }
    coin.sparks.color.set(color);
    coin.sparks.points.geometry.setDrawRange(0, n);
    coin.sparks.points.visible = true;
  }
  private animate(t: number) {
    for (const [tex, tier] of this.sideTiers) tex.offset.x = (t * GLINT_SPEED[tier]!) % 1;
    const scale = this.quality === 0 ? 1 : this.quality === 1 ? 0.6 : 0.35;
    for (const [id, coin] of this.coins) {
      const sp = coin.sparks; if (!sp || !coin.group.visible || coin.tier < 2) continue;
      sp.points.visible = this.quality < 2 || id === 'slammer';
      if (!sp.points.visible) continue;
      const pos = sp.points.geometry.getAttribute('position') as THREE.BufferAttribute, col = sp.points.geometry.getAttribute('color') as THREE.BufferAttribute;
      const mythic = coin.tier >= 3, r = COIN.radius * 0.98;
      const n = Math.ceil((SPARK_COUNT[coin.tier] ?? 0) * scale);
      sp.points.geometry.setDrawRange(0, n);
      for (let i = 0; i < n; i++) {
        const p = sp.seeds[i]!;
        const life = (t * p.speed + p.phase) % 1, fade = Math.sin(Math.PI * life) ** 2, ang = p.a + life * 0.8;
        pos.setXYZ(i, Math.cos(ang) * r, COIN.thickness * 0.5 + life * 0.55, Math.sin(ang) * r);
        const c = mythic ? this.color.setHSL((t * 0.15 + i / sp.seeds.length) % 1, 0.9, 0.78) : sp.color;
        col.setXYZ(i, c.r * fade * 0.85, c.g * fade * 0.85, c.b * fade * 0.85);
      }
      pos.needsUpdate = true; col.needsUpdate = true;
    }
  }
  setFaces(id: string, front: string, back = 'back') {
    const coin = this.coins.get(id); if (!coin || coin.front === front && coin.back === back) return;
    coin.front = front; coin.back = back; this.dirty = true;
    const top = coin.body.material[1] as THREE.MeshStandardMaterial, bottom = coin.body.material[2] as THREE.MeshStandardMaterial;
    const isSlammer = id === 'slammer';
    top.map = this.texture(isSlammer ? front : back); this.styleFace(top, isSlammer ? undefined : back);
    bottom.map = this.texture(isSlammer ? back : front); this.styleFace(bottom, isSlammer ? back : undefined);
  }
  place(id: string, frame: Pick<Keyframe, 'x' | 'y' | 'z'> & Partial<Pick<Keyframe, 'qx' | 'qy' | 'qz' | 'qw'>>, tilt = 0) {
    const coin = this.coins.get(id); if (!coin) return;
    const { group, shadowIndex } = coin;
    group.visible = frame.z > -5;
    group.position.set(frame.x, frame.z, frame.y);
    if (frame.qx !== undefined && frame.qy !== undefined && frame.qz !== undefined && frame.qw !== undefined) group.quaternion.set(frame.qx, frame.qy, frame.qz, frame.qw).normalize();
    else group.quaternion.setFromEuler(this.euler.set(id === 'slammer' ? tilt * Math.PI / 2 : 0, 0, 0));
    const floor = isOnDeck(frame.x, frame.y) ? 0 : APRON.z;
    const altitude = Math.max(0, frame.z - floor);
    this.shadowTransform.position.set(frame.x + altitude * 0.13, floor + 0.004, frame.y - altitude * 0.18);
    this.shadowTransform.scale.setScalar(COIN.radius * (2.55 + Math.min(altitude, 10) * 0.18));
    this.shadowTransform.updateMatrix();
    this.shadows.setMatrixAt(shadowIndex, this.shadowTransform.matrix);
    this.shadowOpacity.setX(shadowIndex, group.visible ? (id === 'slammer' ? 0.38 : 0.25) / (1 + altitude * 0.75) : 0);
    this.shadows.instanceMatrix.needsUpdate = this.shadowOpacity.needsUpdate = true;
    this.dirty = true;
  }
  render(now = performance.now(), moving = false) {
    if (moving) this.adapt(now);
    else this.lastFrame = 0;
    if (moving && !this.reduceMotion.matches && now - this.lastEffects >= (this.quality === 0 ? 32 : 48)) {
      this.lastEffects = now;
      this.animate(now / 1000);
    }
    if (!this.dirty) return;
    this.dirty = false;
    this.renderer.render(this.scene, this.camera);
  }
  private adapt(now: number) {
    const delta = now - this.lastFrame;
    this.lastFrame = now;
    if (delta <= 0 || delta >= 250) { this.frames = this.slowFrames = 0; return; }
    this.frames++;
    if (delta > 20) this.slowFrames++;
    if (this.frames < 40) return;
    const previous = this.quality;
    if (this.slowFrames >= 9 && this.quality < 2) {
      this.quality++;
      this.fastWindows = 0;
    } else if (this.slowFrames <= 2 && this.quality > 0) {
      if (++this.fastWindows >= 5) { this.quality--; this.fastWindows = 0; }
    } else this.fastWindows = 0;
    this.frames = this.slowFrames = 0;
    if (previous !== this.quality) this.resizeBuffer();
  }
  private resizeBuffer() {
    const ratio = Math.min(window.devicePixelRatio || 1, 1.25) * [1, 0.8, 0.65][this.quality]!;
    this.renderer.setSize(Math.max(1, Math.round(this.width * ratio)), Math.max(1, Math.round(this.height * ratio)), false);
    this.dirty = true;
  }
  resize() {
    const canvas = this.renderer.domElement, host = canvas.parentElement;
    const game = host?.querySelector<HTMLCanvasElement>(':scope > canvas:not(.arena-coins-3d)');
    if (!game || !host) return;
    const { offsetLeft, offsetTop, clientWidth, clientHeight } = game;
    canvas.style.left = `${offsetLeft}px`;
    canvas.style.top = `${offsetTop}px`;
    canvas.style.width = `${clientWidth}px`;
    canvas.style.height = `${clientHeight}px`;
    if (this.width !== clientWidth || this.height !== clientHeight) {
      this.width = clientWidth; this.height = clientHeight;
      this.resizeBuffer();
    }
  }
  highlight(ids: string[]) {
    for (const [id, coin] of this.coins) {
      const on = ids.includes(id);
      for (let i = 1; i <= 2; i++) {
        const mat = coin.body.material[i] as THREE.MeshStandardMaterial;
        mat.emissive.set(on ? 0xf5a8ff : 0x000000);
        mat.emissiveIntensity = on ? 0.45 : 0;
      }
    }
    this.dirty = true;
  }
  destroy() {
    for (const { body, sparks } of this.coins.values()) {
      body.material.forEach(material => material.dispose());
      sparks?.points.geometry.dispose();
      sparks?.points.material.dispose();
    }
    this.bodyGeometry.dispose(); this.rim.dispose(); this.shadowGeometry.dispose();
    this.shadows.dispose(); this.shadows.material.dispose();
    this.shadowTexture.dispose(); this.sparkSprite?.dispose(); this.environment.dispose();
    this.textureCache.forEach(texture => texture.dispose());
    this.sideTextures.forEach(texture => texture.dispose());
    this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer.domElement.remove();
    this.scene.clear(); this.coins.clear();
  }
}
