import * as THREE from 'three';
import type { Assets, Model } from './assets';

/** Values shared by every lit material: fog of war and time. */
export const shared = { uFog: { value: null as THREE.Texture | null }, uFogScale: { value: 1 / 96 }, uTime: { value: 0 } };

const FOG_GLSL = /* glsl */ `
uniform sampler2D uFog; uniform float uFogScale; uniform float uTime;
float fogLight(vec2 xz) { vec2 f = texture2D(uFog, xz * uFogScale).rg; return 0.02 + 0.36 * f.g + 0.62 * f.r; }
`;
export { FOG_GLSL };

/**
 * One material for every kit model. Vertex attributes carry the original colors, roughness, metalness and glow;
 * instance attributes carry team color and state.
 *   iTint: team color, strength     iFx: hit flash, build cut height, visibility 0..1, lockdown 0..1
 */
export function createModelMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, envMapIntensity: 0.55 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec3 aEmis; attribute vec2 aMat; attribute vec4 iTint; attribute vec4 iFx;
varying vec3 vEmis; varying vec2 vMat; varying vec4 vTint; varying vec4 vFx; varying vec3 vWorld;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vEmis = aEmis; vMat = aMat; vTint = iTint; vFx = iFx; vWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vEmis; varying vec2 vMat; varying vec4 vTint; varying vec4 vFx; varying vec3 vWorld;
${FOG_GLSL}
float dither(vec2 p) { return fract(52.9829189 * fract(dot(floor(p), vec2(0.06711056, 0.00583715)))); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
if (vWorld.y > vFx.y) discard;
if (vFx.z < 0.99 && dither(gl_FragCoord.xy) > vFx.z) discard;
{
  // Team variants recolor only the painted blue panels; steel, white trim and copper stay as authored.
  float blue = smoothstep(0.02, 0.14, diffuseColor.b - diffuseColor.r) * vTint.a;
  float lum = dot(diffuseColor.rgb, vec3(0.3, 0.5, 0.35));
  diffuseColor.rgb = mix(diffuseColor.rgb, vTint.rgb * (lum * 1.5 + 0.03), blue);
}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vMat.x, 0.18, 1.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vMat.y * 0.85;')
      .replace('#include <emissivemap_fragment>', `
{
  float e = max(vEmis.r, max(vEmis.g, vEmis.b));
  vec3 glow = mix(vEmis, vTint.rgb * e, vTint.a * step(0.02, vEmis.b - vEmis.r));
  float off = vFx.w * (0.75 + 0.25 * sin(uTime * 9.0));
  totalEmissiveRadiance += glow * 0.4 * (1.0 - off * 0.9) + off * vec3(0.5, 0.16, 0.02) * 0.35;
  totalEmissiveRadiance += vFx.x * vec3(0.42, 0.3, 0.24);
  if (vFx.y < 500.0) totalEmissiveRadiance += vec3(1.0, 0.55, 0.15) * 2.2 * smoothstep(0.14, 0.0, vFx.y - vWorld.y);
}`)
      .replace('#include <opaque_fragment>', `
float rim = pow(1.0 - saturate(dot(normalize(vViewPosition), normal)), 3.0);
outgoingLight += rim * vec3(0.04, 0.08, 0.13);
outgoingLight *= fogLight(vWorld.xz);
#include <opaque_fragment>`);
  };
  return m;
}

const ROOM = 16;
/** Draws any number of copies of a model, one instanced mesh per moving part. */
class Batch {
  readonly meshes: (THREE.InstancedMesh | null)[] = [];
  private tint!: THREE.InstancedBufferAttribute;
  private fx!: THREE.InstancedBufferAttribute;
  private capacity = 0;
  count = 0;
  constructor(readonly model: Model, private readonly material: THREE.Material, private readonly scene: THREE.Object3D, private readonly shadows: boolean) { this.grow(ROOM); }

  private grow(n: number): void {
    const oldT = this.tint, oldF = this.fx, old = [...this.meshes];
    this.capacity = n;
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    this.fx = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    if (oldT) { (this.tint.array as Float32Array).set(oldT.array); (this.fx.array as Float32Array).set(oldF.array); }
    this.tint.setUsage(THREE.DynamicDrawUsage); this.fx.setUsage(THREE.DynamicDrawUsage);
    this.model.parts.forEach((p, i) => {
      if (!p.geometry) { this.meshes[i] = null; return; }
      // Share vertex buffers; only the per-instance attributes belong to this batch.
      const g = new THREE.BufferGeometry();
      g.index = p.geometry.index;
      for (const k of Object.keys(p.geometry.attributes)) g.setAttribute(k, p.geometry.attributes[k]);
      g.setAttribute('iTint', this.tint); g.setAttribute('iFx', this.fx);
      const m = new THREE.InstancedMesh(g, this.material, n);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false; m.castShadow = this.shadows; m.receiveShadow = true;
      const o = old[i];
      if (o) { (m.instanceMatrix.array as Float32Array).set(o.instanceMatrix.array); this.scene.remove(o); o.dispose(); }
      this.scene.add(m);
      this.meshes[i] = m;
    });
  }

  add(parts: readonly THREE.Matrix4[], tint: THREE.Color, strength: number, flash: number, cut: number, alpha: number, locked: number): void {
    if (this.count === this.capacity) this.grow(this.capacity * 2);
    const i = this.count++;
    this.meshes.forEach((m, k) => m && parts[k].toArray(m.instanceMatrix.array as Float32Array, i * 16));
    this.tint.setXYZW(i, tint.r, tint.g, tint.b, strength);
    this.fx.setXYZW(i, flash, cut, alpha, locked);
  }
  flush(): void {
    for (const m of this.meshes) if (m) { m.count = this.count; m.visible = this.count > 0; m.instanceMatrix.needsUpdate = true; }
    this.tint.needsUpdate = true; this.fx.needsUpdate = true;
  }
  dispose(): void { for (const m of this.meshes) if (m) { this.scene.remove(m); m.dispose(); } }
}

/** Per-frame collection of model copies. Call begin, add..., end. */
export class ModelBatches {
  private readonly batches = new Map<string, Batch>();
  readonly material = createModelMaterial();
  constructor(readonly assets: Assets, private readonly scene: THREE.Object3D, private readonly shadows = true) {}
  begin(): void { for (const b of this.batches.values()) b.count = 0; }
  batch(id: string): Batch {
    let b = this.batches.get(id);
    if (!b) this.batches.set(id, (b = new Batch(this.assets.model(id), this.material, this.scene, this.shadows)));
    return b;
  }
  end(): void { for (const b of this.batches.values()) b.flush(); }
  dispose(): void { for (const b of this.batches.values()) b.dispose(); this.batches.clear(); this.material.dispose(); }
}
