import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

export type Quality = 'low' | 'medium' | 'high';
const ELEVATION = (35 * Math.PI) / 180, YAW = Math.PI / 4, DIST = 90;

/** Renderer, lights and the fixed isometric camera. */
export class Stage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 260);
  readonly renderer: THREE.WebGLRenderer;
  readonly target = new THREE.Vector3(48, 0, 48);
  /** World units from top to bottom of the screen. */
  span = 23;
  private readonly sun = new THREE.DirectionalLight(0xfff1de, 2.3);
  private composer: EffectComposer | null = null;
  private shake = 0;
  shakeScale = 1;
  private readonly env: THREE.Texture;

  constructor(readonly canvas: HTMLCanvasElement, readonly quality: Quality, private scale = 1) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: quality === 'low', powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    this.scene.background = new THREE.Color(0x02050a);
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    this.scene.environment = this.env;
    this.scene.environmentIntensity = 0.3;
    this.scene.add(new THREE.HemisphereLight(0x5f8fc4, 0x14100c, 0.5));
    const rim = new THREE.DirectionalLight(0xff9a4a, 0.55); rim.position.set(-30, 18, -44); this.scene.add(rim);
    this.scene.add(this.sun, this.sun.target);
    if (quality !== 'low') {
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFShadowMap;
      this.sun.castShadow = true;
      this.sun.shadow.mapSize.setScalar(quality === 'high' ? 3072 : 1536);
      this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.035; this.sun.shadow.intensity = 0.85;
      const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: quality === 'high' ? 4 : 2 });
      this.composer = new EffectComposer(this.renderer, rt);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), 0.16, 0.35, 1.0));
      this.composer.addPass(new OutputPass());
    }
    this.renderer.info.autoReset = false;
    this.resize();
  }

  setScale(v: number): void { if (v !== this.scale) { this.scale = v; this.resize(); } }
  resize(): void {
    const w = this.canvas.clientWidth || innerWidth, h = this.canvas.clientHeight || innerHeight;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.quality === 'high' ? 2 : this.quality === 'medium' ? 1.25 : 1) * this.scale);
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio(this.renderer.getPixelRatio());
    this.composer?.setSize(w, h);
    this.aim();
  }
  get aspect(): number { return (this.canvas.clientWidth || 1) / (this.canvas.clientHeight || 1); }

  addShake(v: number): void { this.shake = Math.min(0.5, this.shake + v * this.shakeScale); }

  private aim(): void {
    const c = this.camera, h = this.span / 2;
    c.top = h; c.bottom = -h; c.left = -h * this.aspect; c.right = h * this.aspect;
    c.position.set(this.target.x + Math.sin(YAW) * Math.cos(ELEVATION) * DIST, this.target.y + Math.sin(ELEVATION) * DIST, this.target.z + Math.cos(YAW) * Math.cos(ELEVATION) * DIST);
    c.lookAt(this.target);
    if (this.shake > 0.002) { const t = performance.now() / 1000; c.position.x += Math.sin(t * 71) * this.shake; c.position.y += Math.sin(t * 93) * this.shake; }
    c.updateProjectionMatrix(); c.updateMatrixWorld();
  }

  render(dt: number): void {
    this.shake *= Math.exp(-dt * 7);
    this.aim();
    const r = Math.max(this.span * 0.5 * this.aspect, this.span * 0.5 / Math.sin(ELEVATION)) * 1.08 + 3, s = this.sun.shadow.camera;
    if (this.quality !== 'low') {
      s.left = -r; s.right = r; s.top = r; s.bottom = -r; s.near = 1; s.far = 160; s.updateProjectionMatrix();
      // Snap to shadow texels so edges do not crawl while panning.
      const texel = (2 * r) / this.sun.shadow.mapSize.x * 4;
      const x = Math.round(this.target.x / texel) * texel, z = Math.round(this.target.z / texel) * texel;
      this.sun.target.position.set(x, 0, z); this.sun.position.set(x + 26, 62, z - 22);
    } else { this.sun.target.position.copy(this.target); this.sun.position.set(this.target.x + 26, 62, this.target.z - 22); }
    this.renderer.info.reset();
    if (this.composer) this.composer.render(dt); else this.renderer.render(this.scene, this.camera);
  }

  /** Applies camera changes at once, for code that picks again in the same event. */
  refresh(): void { this.aim(); }

  private readonly caster = new THREE.Raycaster();
  private readonly plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  ray(px: number, py: number): THREE.Ray {
    const b = this.canvas.getBoundingClientRect();
    this.caster.setFromCamera(new THREE.Vector2(((px - b.left) / b.width) * 2 - 1, 1 - ((py - b.top) / b.height) * 2), this.camera);
    return this.caster.ray;
  }
  /** Board point under a screen position. `heightAt` refines the hit on raised ground. */
  pick(px: number, py: number, heightAt?: (x: number, z: number) => number): { x: number; z: number } {
    const ray = this.ray(px, py), out = new THREE.Vector3();
    let y = 0;
    for (let i = 0; i < (heightAt ? 4 : 1); i++) { this.plane.constant = -y; ray.intersectPlane(this.plane, out); if (heightAt) y = heightAt(out.x, out.z); }
    return { x: out.x, z: out.z };
  }
  private readonly tmp = new THREE.Vector3();
  project(x: number, y: number, z: number): { x: number; y: number } {
    this.tmp.set(x, y, z).project(this.camera);
    const b = this.canvas.getBoundingClientRect();
    return { x: b.left + ((this.tmp.x + 1) / 2) * b.width, y: b.top + ((1 - this.tmp.y) / 2) * b.height };
  }
  /** Moves the view by a screen-space distance in pixels. */
  pan(dx: number, dy: number): void {
    const k = this.span / (this.canvas.clientHeight || 1), right = dx * k, up = (dy * k) / Math.sin(ELEVATION);
    this.target.x += right * Math.cos(YAW) + up * Math.sin(YAW);
    this.target.z += -right * Math.sin(YAW) + up * Math.cos(YAW);
  }
  dispose(): void { this.env.dispose(); this.composer?.dispose(); this.renderer.dispose(); /* Browsers cap live contexts, so give this one back now. */ this.renderer.forceContextLoss(); }
}
