import * as THREE from 'three';
import type { Assets } from './assets';

/** Instanced quads with a fixed set of vec4 attributes, refilled every frame. */
class Quads {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  private readonly attrs: THREE.InstancedBufferAttribute[];
  n = 0;
  constructor(names: string[], private readonly max: number, material: THREE.ShaderMaterial, order: number) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0], 3));
    g.setIndex([0, 1, 2, 2, 1, 3]);
    this.attrs = names.map((k) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); return a; });
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = order;
  }
  push(...v: [number, number, number, number][]): void {
    if (this.n >= this.max) return;
    v.forEach((q, k) => this.attrs[k].setXYZW(this.n, q[0], q[1], q[2], q[3]));
    this.n++;
  }
  flush(): void { this.mesh.geometry.instanceCount = this.n; this.mesh.visible = this.n > 0; for (const a of this.attrs) a.needsUpdate = true; this.n = 0; }
  dispose(): void { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}

export type FxId = 'electrical_explosion' | 'packet_impact' | 'corruption_burst' | 'shield_pulse' | 'quarantine_field' | 'repair_pulse' | 'scanner_sweep' | 'data_transfer' | 'plasma_bolt' | 'malware_bolt' | 'construction_sparks' | 'engine_thruster';

interface Burst { fx: FxId; x: number; y: number; z: number; size: number; age: number; life: number; rot: number; flat: boolean; tint: THREE.Color; alpha: number }
interface Beam { ax: number; ay: number; az: number; bx: number; by: number; bz: number; age: number; life: number; width: number; color: THREE.Color; jag: number }
interface Spark { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; life: number; size: number; color: THREE.Color }
const WHITE = new THREE.Color(1, 1, 1);
const MAX_BURSTS = 260, MAX_SPARKS = 700;

const BILLBOARD = `vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);`;

/** Pooled atlas bursts, beams, sparks, translucent domes, ground markers and health bars. */
export class Effects {
  private readonly atlases = new Map<FxId, Quads>();
  private readonly beamQuads: Quads;
  private readonly sparkQuads: Quads;
  readonly ground: Quads;
  readonly bars: Quads;
  private readonly domes: THREE.InstancedMesh;
  private domeCount = 0;
  private readonly bursts: Burst[] = [];
  private readonly beams: Beam[] = [];
  private readonly sparks: Spark[] = [];

  constructor(private readonly assets: Assets, scene: THREE.Scene) {
    for (const [id, v] of Object.entries(assets.manifest.vfx)) {
      const q = new Quads(['iPos', 'iAnim', 'iColor'], 300, new THREE.ShaderMaterial({
        uniforms: { uMap: { value: assets.textures.get(id) }, uGrid: { value: new THREE.Vector4(v.columns, v.rows, 0.5 / (v.columns * v.frameWidth), 0.5 / (v.rows * v.frameHeight)) } },
        // iAnim: frame, rotation, 1 = lies on the ground, opacity
        vertexShader: `attribute vec4 iPos; attribute vec4 iAnim; attribute vec4 iColor; uniform vec4 uGrid; varying vec2 vUv; varying vec4 vC;
void main(){ ${BILLBOARD}
 float s = sin(iAnim.y), c = cos(iAnim.y); vec2 p = mat2(c, s, -s, c) * position.xy * iPos.w;
 vec3 w = iPos.xyz + (iAnim.z > 0.5 ? vec3(p.x, 0.0, -p.y) : right * p.x + up * p.y);
 float col = mod(iAnim.x, uGrid.x); vec2 cell = vec2(1.0 / uGrid.x, 1.0 / uGrid.y);
 vUv = mix(vec2(col * cell.x + uGrid.z, uGrid.w), vec2((col + 1.0) * cell.x - uGrid.z, cell.y - uGrid.w), position.xy + 0.5);
 vC = vec4(iColor.rgb * iColor.a, iAnim.w); gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }`,
        fragmentShader: 'uniform sampler2D uMap; varying vec2 vUv; varying vec4 vC; void main(){ vec4 t = texture2D(uMap, vUv); gl_FragColor = vec4(t.rgb * vC.rgb * t.a * vC.a, 1.0); }',
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      }), 6);
      this.atlases.set(id as FxId, q); scene.add(q.mesh);
    }
    this.beamQuads = new Quads(['iA', 'iB', 'iColor'], 220, new THREE.ShaderMaterial({
      vertexShader: `attribute vec4 iA; attribute vec4 iB; attribute vec4 iColor; varying vec2 vP; varying vec4 vC; varying float vJ; varying float vL;
void main(){ vec4 a = viewMatrix * vec4(iA.xyz, 1.0), b = viewMatrix * vec4(iB.xyz, 1.0); vec2 d = b.xy - a.xy; float l = max(length(d), 0.001); d /= l;
 vec4 p = mix(a, b, position.x + 0.5); p.xy += vec2(-d.y, d.x) * position.y * iA.w; vP = position.xy; vC = iColor; vJ = iB.w; vL = l; gl_Position = projectionMatrix * p; }`,
      fragmentShader: `varying vec2 vP; varying vec4 vC; varying float vJ; varying float vL;
float h(float n){ return fract(sin(n) * 43758.5453); } float n1(float x){ float i = floor(x), f = fract(x); return mix(h(i), h(i + 1.0), f); }
void main(){ float x = vP.x + 0.5, seed = vC.a * 91.0, off = 0.0; if (vJ > 0.0) off = (n1(x * vL * 2.6 + floor(seed)) - 0.5) * 0.62 + (n1(x * vL * 7.0 + floor(seed) * 3.0) - 0.5) * 0.24;
 off *= smoothstep(0.0, 0.15, x) * smoothstep(1.0, 0.85, x); float d = abs(vP.y - off); float core = smoothstep(0.055, 0.0, d), halo = smoothstep(0.42, 0.0, d);
 gl_FragColor = vec4((vC.rgb * halo * halo * 0.9 + vec3(core)) * vC.a, 1.0); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }), 7);
    this.sparkQuads = new Quads(['iPos', 'iColor'], MAX_SPARKS, new THREE.ShaderMaterial({
      vertexShader: `attribute vec4 iPos; attribute vec4 iColor; varying vec2 vP; varying vec4 vC; void main(){ ${BILLBOARD} vP = position.xy * 2.0; vC = iColor; gl_Position = projectionMatrix * viewMatrix * vec4(iPos.xyz + (right * position.x + up * position.y) * iPos.w, 1.0); }`,
      fragmentShader: 'varying vec2 vP; varying vec4 vC; void main(){ float d = max(0.0, 1.0 - length(vP)); gl_FragColor = vec4(vC.rgb * vC.a * d * d * 2.4, 1.0); }',
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }), 7);
    // iShape: kind, radius, progress, softness. Kinds: 0 shadow, 1 ring, 2 dashed ring, 3 filled square, 4 thin range circle
    this.ground = new Quads(['iPos', 'iShape', 'iColor'], 1400, new THREE.ShaderMaterial({
      vertexShader: `attribute vec4 iPos; attribute vec4 iShape; attribute vec4 iColor; varying vec2 vP; varying vec4 vS; varying vec4 vC;
void main(){ vP = position.xy * 2.0; vS = iShape; vC = iColor; vec3 w = iPos.xyz + vec3(position.x, 0.0, position.y) * iPos.w * 2.0; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }`,
      fragmentShader: `varying vec2 vP; varying vec4 vS; varying vec4 vC;
void main(){ float d = length(vP), a = 0.0, k = vS.x; float px = fwidth(d);
 if (k < 0.5) { a = smoothstep(1.0, 0.25, d); a *= a; }
 else if (k < 2.5) { a = smoothstep(0.80 - px, 0.84, d) * smoothstep(1.0, 0.95 - px, d); if (k > 1.5) a *= step(0.45, fract(atan(vP.y, vP.x) * 1.2732 + vS.z)); a += 0.10 * smoothstep(1.0, 0.3, d); }
 else if (k < 3.5) { vec2 q = abs(vP); float m = max(q.x, q.y); a = 0.32 + 0.6 * smoothstep(0.9, 0.96, m); if (m > 0.98) a = 0.0; }
 else a = smoothstep(1.0, 1.0 - px * 1.5, d) * smoothstep(1.0 - px * 4.0, 1.0 - px * 2.0, d) + 0.05 * step(d, 1.0);
 gl_FragColor = vec4(vC.rgb, vC.a * a); }`,
      side: THREE.DoubleSide, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
    }), 2);
    this.bars = new Quads(['iPos', 'iVal', 'iColor'], 900, new THREE.ShaderMaterial({
      // iVal: health, shield, height px share, segments. Third channel of iPos.w = width in world units
      vertexShader: `attribute vec4 iPos; attribute vec4 iVal; attribute vec4 iColor; varying vec2 vP; varying vec4 vV; varying vec4 vC;
void main(){ ${BILLBOARD} vP = position.xy + 0.5; vV = iVal; vC = iColor; gl_Position = projectionMatrix * viewMatrix * vec4(iPos.xyz + right * position.x * iPos.w + up * position.y * iVal.z, 1.0); gl_Position.z = -0.99 * gl_Position.w; }`,
      fragmentShader: `varying vec2 vP; varying vec4 vV; varying vec4 vC;
void main(){ vec2 px = fwidth(vP); vec3 c = vec3(0.012, 0.02, 0.035); float a = 0.85; bool rim = vP.x < px.x * 1.2 || vP.x > 1.0 - px.x * 1.2 || vP.y < px.y * 1.2 || vP.y > 1.0 - px.y * 1.2;
 if (!rim) { float seg = step(0.12, fract(vP.x * vV.w)); if (vP.x < vV.x) c = vC.rgb * (0.75 + 0.35 * vP.y) * mix(0.55, 1.0, seg); if (vV.y > 0.0 && vP.y > 0.62) c = vP.x < vV.y ? vec3(0.45, 0.8, 1.0) : c; }
 gl_FragColor = vec4(c, a); }`,
      transparent: true, depthWrite: false, depthTest: false,
    }), 20);
    this.domes = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 40, 16, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: 'varying vec3 vN; varying vec3 vV; varying vec3 vL; varying vec3 vC; void main(){ vL = position; vC = instanceColor; vec4 p = modelViewMatrix * instanceMatrix * vec4(position, 1.0); vN = normalize(mat3(viewMatrix) * normalize(mat3(instanceMatrix) * position)); vV = normalize(-p.xyz); gl_Position = projectionMatrix * p; }',
      fragmentShader: `uniform float uTime; varying vec3 vN; varying vec3 vV; varying vec3 vL; varying vec3 vC;
float hex(vec2 p){ p *= vec2(1.0, 1.7320508); vec2 a = mod(p, 2.0) - 1.0, b = mod(p + 1.0, 2.0) - 1.0; vec2 g = dot(a, a) < dot(b, b) ? a : b; g = abs(g); return max(g.x, dot(g, vec2(0.5, 0.2886751 * 1.0))); }
void main(){ float f = pow(1.0 - abs(vN.z), 2.2); vec2 uv = vec2(atan(vL.z, vL.x) * 5.0, vL.y * 7.0); float h = smoothstep(0.42, 0.5, hex(uv)); float sweep = smoothstep(0.12, 0.0, abs(vL.y - fract(uTime * 0.35)));
 gl_FragColor = vec4(vC * (f * 0.75 + h * 0.10 + sweep * 0.22 + smoothstep(0.08, 0.0, vL.y) * 0.7), 1.0); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    }), 24);
    this.domes.setColorAt(0, WHITE);
    this.domes.frustumCulled = false; this.domes.renderOrder = 5; this.domes.count = 0;
    scene.add(this.beamQuads.mesh, this.sparkQuads.mesh, this.ground.mesh, this.bars.mesh, this.domes);
  }

  /** Plays an atlas once at its own frame rate, or for `life` seconds when it loops. */
  burst(fx: FxId, x: number, y: number, z: number, size: number, o: { life?: number; flat?: boolean; tint?: THREE.Color; alpha?: number; rot?: number } = {}): void {
    const a = this.assets.manifest.vfx[fx];
    if (this.bursts.length >= MAX_BURSTS) this.bursts.shift();
    this.bursts.push({ fx, x, y, z, size, age: 0, life: o.life ?? a.columns / a.fps, rot: o.rot ?? Math.random() * Math.PI * 2, flat: o.flat ?? false, tint: o.tint ?? WHITE, alpha: o.alpha ?? 1 });
  }
  /** Draws one atlas frame this frame only, for things the simulation owns: projectiles, exhaust, fields. */
  sprite(fx: FxId, x: number, y: number, z: number, size: number, time: number, rot = 0, flat = false, alpha = 1, tint: THREE.Color = WHITE): void {
    const a = this.assets.manifest.vfx[fx];
    this.atlases.get(fx)!.push([x, y, z, size], [Math.floor(time * a.fps) % a.columns, rot, flat ? 1 : 0, alpha], [tint.r, tint.g, tint.b, 1]);
  }
  beam(a: THREE.Vector3Like, b: THREE.Vector3Like, color: THREE.Color, width: number, life: number, jag = 0): void {
    if (this.beams.length >= 200) this.beams.shift();
    this.beams.push({ ax: a.x, ay: a.y, az: a.z, bx: b.x, by: b.y, bz: b.z, age: 0, life, width, color, jag });
  }
  spray(x: number, y: number, z: number, n: number, speed: number, color: THREE.Color, size = 0.16, life = 0.6): void {
    for (let i = 0; i < n; i++) {
      if (this.sparks.length >= MAX_SPARKS) this.sparks.shift();
      const a = Math.random() * Math.PI * 2, v = speed * (0.3 + Math.random() * 0.7);
      this.sparks.push({ x, y, z, vx: Math.cos(a) * v, vy: speed * (0.4 + Math.random()), vz: Math.sin(a) * v, age: 0, life: life * (0.5 + Math.random() * 0.7), size: size * (0.6 + Math.random() * 0.8), color });
    }
  }
  private readonly m = new THREE.Matrix4();
  dome(x: number, y: number, z: number, r: number, height: number, color: THREE.Color): void {
    if (this.domeCount >= 24) return;
    this.domes.setMatrixAt(this.domeCount, this.m.makeScale(r, height, r).setPosition(x, y, z));
    this.domes.setColorAt(this.domeCount++, color);
  }
  marker(kind: 0 | 1 | 2 | 3 | 4, x: number, y: number, z: number, r: number, color: THREE.Color, alpha: number, phase = 0): void {
    this.ground.push([x, y + 0.05, z, r], [kind, r, phase, 0], [color.r, color.g, color.b, alpha]);
  }
  bar(x: number, y: number, z: number, width: number, health: number, shield: number, color: THREE.Color, segments: number, thick = 0.13): void {
    this.bars.push([x, y, z, width], [health, shield, thick, segments], [color.r, color.g, color.b, 1]);
  }

  flush(dt: number, time: number): void {
    const keep = <T extends { age: number; life: number }>(list: T[]): void => { let n = 0; for (const e of list) { e.age += dt; if (e.age < e.life) list[n++] = e; } list.length = n; };
    keep(this.bursts); keep(this.beams); keep(this.sparks);
    for (const b of this.bursts) {
      const a = this.assets.manifest.vfx[b.fx], f = a.loop ? Math.floor(b.age * a.fps) % a.columns : Math.min(a.columns - 1, Math.floor((b.age / b.life) * a.columns));
      this.atlases.get(b.fx)!.push([b.x, b.y, b.z, b.size], [f, b.rot, b.flat ? 1 : 0, b.alpha * (a.loop ? Math.min(1, (b.life - b.age) * 4) : 1)], [b.tint.r, b.tint.g, b.tint.b, 1]);
    }
    for (const b of this.beams) this.beamQuads.push([b.ax, b.ay, b.az, b.width], [b.bx, b.by, b.bz, b.jag], [b.color.r, b.color.g, b.color.b, 1 - b.age / b.life]);
    for (const s of this.sparks) {
      s.vy -= 14 * dt; s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
      if (s.y < 0.05) { s.y = 0.05; s.vy *= -0.35; s.vx *= 0.6; s.vz *= 0.6; }
      this.sparkQuads.push([s.x, s.y, s.z, s.size], [s.color.r, s.color.g, s.color.b, 1 - s.age / s.life]);
    }
    for (const q of this.atlases.values()) q.flush();
    this.beamQuads.flush(); this.sparkQuads.flush(); this.ground.flush(); this.bars.flush();
    this.domes.count = this.domeCount; this.domes.visible = this.domeCount > 0; this.domeCount = 0;
    this.domes.instanceMatrix.needsUpdate = true; this.domes.instanceColor!.needsUpdate = true;
    (this.domes.material as THREE.ShaderMaterial).uniforms.uTime.value = time;
  }
  dispose(): void { for (const q of [...this.atlases.values(), this.beamQuads, this.sparkQuads, this.ground, this.bars]) q.dispose(); this.domes.removeFromParent(); this.domes.geometry.dispose(); (this.domes.material as THREE.Material).dispose(); }
}
