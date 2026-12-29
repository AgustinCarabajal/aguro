import * as THREE from 'three';
import type Phaser from 'phaser';
import { ARENA, COIN } from '@aguro/shared';
import { VIEW } from './projection';
import type { Keyframe } from '@aguro/shared';
type CoinMesh = { group: THREE.Group; body: THREE.Mesh<THREE.CylinderGeometry, THREE.Material[]>; front: string; back: string };

/** Capa 3D transparente sobre Phaser: cilindros reales con personaje arriba, dorso AGURO abajo y canto metálico. */
export class CoinRenderer3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private coins = new Map<string, CoinMesh>();
  private textureCache = new Map<string, THREE.Texture>();
  private sideTexture: THREE.Texture;
  private resizeObserver: ResizeObserver;

  constructor(host: HTMLElement, private textures: Phaser.Textures.TextureManager) {
    const canvas = document.createElement('canvas'); canvas.className = 'arena-coins-3d'; canvas.setAttribute('aria-hidden', 'true'); host.appendChild(canvas);
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5)); this.renderer.setSize(VIEW.w, VIEW.h, false); this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace; this.renderer.toneMapping = THREE.ACESFilmicToneMapping; this.renderer.toneMappingExposure = 1.15;
    const elevation = Math.asin(VIEW.tilt), distance = VIEW.distance;
    const fov = 2 * Math.atan(VIEW.h / (2 * VIEW.unit * distance)) * 180 / Math.PI;
    this.camera = new THREE.PerspectiveCamera(fov, VIEW.w / VIEW.h, 0.1, 180);
    this.camera.position.set(0, Math.sin(elevation) * distance, ARENA.cy + Math.cos(elevation) * distance);
    this.camera.lookAt(0, 0, ARENA.cy);
    this.camera.setViewOffset(VIEW.w, VIEW.h, VIEW.w / 2 - VIEW.cx, VIEW.h / 2 - VIEW.cy, VIEW.w, VIEW.h);
    this.scene.add(new THREE.HemisphereLight(0xdedbff, 0x393046, 1.65));
    const key = new THREE.DirectionalLight(0xfff2dc, 3.2); key.position.set(-5, 10, 4); this.scene.add(key);
    const fill = new THREE.DirectionalLight(0x9ebdff, 1.15); fill.position.set(4, 4, -8); this.scene.add(fill);
    this.sideTexture = this.makeSideTexture();
    for (let i = 0; i < 6; i++) this.createCoin(i === 0 ? 'slammer' : `t${i - 1}`);
    this.resize();
    this.resizeObserver = new ResizeObserver(() => this.resize()); this.resizeObserver.observe(host);
  }
  private makeSideTexture() {
    const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 64; const ctx = canvas.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 0, 64); g.addColorStop(0, '#fffdf7'); g.addColorStop(0.12, '#7f8794'); g.addColorStop(0.25, '#f8f5fc'); g.addColorStop(0.48, '#777d8a'); g.addColorStop(0.68, '#e8e3ef'); g.addColorStop(0.86, '#8e92a0'); g.addColorStop(1, '#fffaf0'); ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 64);
    for (const y of [8, 18, 33, 48, 57]) { ctx.strokeStyle = y === 33 ? '#f3c7ef' : '#ffffffa8'; ctx.lineWidth = y === 33 ? 2 : 1; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(256, y); ctx.stroke(); }
    const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = THREE.RepeatWrapping; tex.repeat.set(2, 1); tex.anisotropy = 2; return tex;
  }
  private texture(key: string): THREE.Texture {
    let tex = this.textureCache.get(key); if (tex) return tex;
    const source = this.textures.get(key).getSourceImage() as HTMLImageElement | HTMLCanvasElement;
    tex = new THREE.Texture(source); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; tex.needsUpdate = true; this.textureCache.set(key, tex); return tex;
  }
  private createCoin(id: string) {
    const group = new THREE.Group(), geometry = new THREE.CylinderGeometry(COIN.radius, COIN.radius, COIN.thickness, 48, 1, false);
    const side = new THREE.MeshStandardMaterial({ map: this.sideTexture, color: 0xe5e4ea, metalness: 0.28, roughness: 0.24 });
    const isSlammer = id === 'slammer';
    const face = new THREE.MeshStandardMaterial({ map: this.texture(isSlammer ? 'front' : 'back'), metalness: 0.48, roughness: 0.32, side: THREE.DoubleSide });
    const reverse = new THREE.MeshStandardMaterial({ map: this.texture(isSlammer ? 'back' : 'front'), metalness: 0.58, roughness: 0.28, side: THREE.DoubleSide });
    const body = new THREE.Mesh(geometry, [side, face, reverse]); body.castShadow = true; body.receiveShadow = true; body.frustumCulled = false; group.add(body); this.scene.add(group);
    this.coins.set(id, { group, body, front: 'front', back: 'back' });
  }
  setFaces(id: string, front: string, back = 'back') {
    const coin = this.coins.get(id); if (!coin || coin.front === front && coin.back === back) return;
    coin.front = front; coin.back = back;
    const top = coin.body.material[1] as THREE.MeshStandardMaterial, bottom = coin.body.material[2] as THREE.MeshStandardMaterial;
    const isSlammer = id === 'slammer'; top.map = this.texture(isSlammer ? front : back); top.needsUpdate = true; bottom.map = this.texture(isSlammer ? back : front); bottom.needsUpdate = true;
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
    this.resizeObserver.disconnect();
    for (const { group, body } of this.coins.values()) { this.scene.remove(group); body.geometry.dispose(); body.material.forEach((m) => m.dispose()); }
    this.textureCache.forEach((t) => t.dispose()); this.sideTexture.dispose(); this.renderer.dispose(); this.renderer.domElement.remove(); this.coins.clear();
  }
}
