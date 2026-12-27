import * as THREE from 'three';
import type { GameMap, TileId } from '../data/maps';
import type { Assets } from './assets';
import { FOG_GLSL, shared, type ModelBatches } from './instances';
import { pose } from './pose';

/** Height in world units of one elevation level. */
export const LEVEL = 1.3;
const TILES: TileId[] = ['circuit_tile', 'highway_tile', 'corruption_tile', 'security_tile'];
/** Cells covered by one kit tile. */
const TILE_CELLS = 6, TEX = 512;

/** Photographs the kit's tile models from above into seamless color+glow and normal+height layers. */
function bakeTiles(renderer: THREE.WebGLRenderer, assets: Assets): { color: THREE.DataArrayTexture; normal: THREE.DataArrayTexture } {
  const n = TEX * TEX * 4, color = new Uint8Array(n * TILES.length), normal = new Uint8Array(n * TILES.length);
  const rt = new THREE.WebGLRenderTarget(TEX, TEX, { samples: 4 }), scene = new THREE.Scene(), half = 1.36;
  const cam = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 10);
  cam.position.set(0, 5, 0); cam.up.set(0, 0, -1); cam.lookAt(0, 0, 0);
  const make = (body: string): THREE.ShaderMaterial => new THREE.ShaderMaterial({
    vertexShader: 'attribute vec3 aEmis; attribute vec3 color; varying vec3 vC; varying vec3 vE; varying vec3 vN; varying float vY; void main(){ vC=color; vE=aEmis; vN=normal; vY=position.y; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader: `varying vec3 vC; varying vec3 vE; varying vec3 vN; varying float vY; void main(){ ${body} }`,
  });
  const passes = [
    [make('float e=max(vE.r,max(vE.g,vE.b)); vec3 c=mix(vC, vE/max(e,0.001), step(0.05,e)); gl_FragColor=vec4(pow(c,vec3(0.4545)), min(e,1.0));'), color],
    [make('vec3 n=normalize(vN); gl_FragColor=vec4(n.x*0.5+0.5, n.z*0.5+0.5, clamp(vY/0.4,0.0,1.0), 1.0);'), normal],
  ] as const;
  const clear = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha(), tone = renderer.toneMapping;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.setRenderTarget(rt);
  const px = new Uint8Array(n);
  TILES.forEach((id, layer) => {
    for (const [mat, out] of passes) {
      scene.clear();
      for (const p of assets.model(id).parts) if (p.geometry) { const m = new THREE.Mesh(p.geometry, mat); m.applyMatrix4(p.rest); scene.add(m); }
      renderer.setClearColor(0x000000, 0); renderer.clear();
      renderer.render(scene, cam);
      renderer.readRenderTargetPixels(rt, 0, 0, TEX, TEX, px);
      out.set(px, layer * n);
    }
  });
  renderer.setRenderTarget(null); renderer.setClearColor(clear, alpha); renderer.toneMapping = tone;
  rt.dispose(); for (const [m] of passes) m.dispose();
  const wrap = (d: Uint8Array): THREE.DataArrayTexture => {
    const t = new THREE.DataArrayTexture(d as Uint8Array<ArrayBuffer>, TEX, TEX, TILES.length);
    t.format = THREE.RGBAFormat; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;  t.needsUpdate = true;
    return t;
  };
  return { color: wrap(color), normal: wrap(normal) };
}

export class Terrain {
  readonly corners: Float32Array;
  readonly fog: THREE.DataTexture;
  private readonly corruption: THREE.DataTexture;
  private readonly fogNow: Float32Array;
  private readonly owned: { dispose(): void }[] = [];
  private readonly group = new THREE.Group();

  constructor(readonly map: GameMap, assets: Assets, renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    const S = map.size;
    this.corners = cornerHeights(map);
    this.fogNow = new Float32Array(S * S * 2);
    const tex = (data: Uint8Array, filter: THREE.MagnificationTextureFilter): THREE.DataTexture => {
      const t = new THREE.DataTexture(data as Uint8Array<ArrayBuffer>, S, S, data.length / (S * S) === 2 ? THREE.RGFormat : THREE.RedFormat);
      t.magFilter = filter; t.minFilter = filter; t.unpackAlignment = 1; t.needsUpdate = true; this.owned.push(t);
      return t;
    };
    this.fog = tex(new Uint8Array(S * S * 2), THREE.LinearFilter);
    this.corruption = tex(new Uint8Array(S * S), THREE.LinearFilter);
    shared.uFog.value = this.fog; shared.uFogScale.value = 1 / S;
    const kind = new Uint8Array(S * S * 2);
    for (let i = 0; i < S * S; i++) { kind[i * 2] = map.tiles[i] === 'highway_tile' ? 255 : 0; kind[i * 2 + 1] = map.tiles[i] === 'security_tile' ? 255 : 0; }
    const kinds = tex(kind, THREE.LinearFilter), baked = bakeTiles(renderer, assets);
    const noise = noiseTexture();
    this.owned.push(baked.color, baked.normal, noise);

    const ground = new THREE.MeshLambertMaterial();
    ground.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, shared, { uCorrupt: { value: this.corruption }, uKind: { value: kinds }, uNoise: { value: noise }, uColor: { value: baked.color }, uNormal: { value: baked.normal } });
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWorld; varying vec3 vUp;').replace('#include <project_vertex>', '#include <project_vertex>\nvWorld = transformed; vUp = normal;');
      s.fragmentShader = s.fragmentShader
        .replace('#include <common>', `#include <common>
precision highp sampler2DArray;
varying vec3 vWorld; varying vec3 vUp; uniform sampler2D uCorrupt; uniform sampler2D uKind; uniform sampler2D uNoise; uniform sampler2DArray uColor; uniform sampler2DArray uNormal;
${FOG_GLSL}
float gGlow; vec3 gColor; vec3 gN;
float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
float vnoise(vec2 p) { return texture2D(uNoise, p / 64.0).r; }
// Most of the board is one tile kind, so the others are only read where they show.
void layer(inout vec4 c, inout vec4 n, vec2 uv, vec2 dx, vec2 dy, float id, float k) {
  if (k < 0.004) return;
  c = mix(c, textureGrad(uColor, vec3(uv, id), dx, dy), k); n = mix(n, textureGrad(uNormal, vec3(uv, id), dx, dy), k);
}`)
        .replace('#include <color_fragment>', `
{
  bool wall = vUp.y < 0.5;
  vec2 uv = wall ? vec2(vWorld.x + vWorld.z, vWorld.y * 1.6) / ${TILE_CELLS}.0 : vWorld.xz / ${TILE_CELLS}.0;
  vec2 k = texture2D(uKind, vWorld.xz * uFogScale).rg;
  float edge = (vnoise(vWorld.xz * 1.7) - 0.5) * 0.7;
  float road = smoothstep(0.42, 0.58, k.r + edge * 0.15), sec = smoothstep(0.42, 0.58, k.g + edge * 0.15) * (1.0 - road);
  float rot = texture2D(uCorrupt, vWorld.xz * uFogScale).r;
  float bad = smoothstep(0.35, 0.75, rot + edge * 0.9 * step(0.01, rot));
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  vec4 c = vec4(0.0), n = vec4(0.5, 0.5, 0.0, 1.0);
  layer(c, n, uv, dx, dy, 0.0, step(road + sec, 0.996) * step(bad, 0.996));
  layer(c, n, uv, dx, dy, 1.0, road); layer(c, n, uv, dx, dy, 3.0, sec); layer(c, n, uv, dx, dy, 2.0, bad);
  // Large, soft wear so the repeat never reads as wallpaper.
  float wear = vnoise(vWorld.xz * 0.11) * 0.6 + vnoise(vWorld.xz * 0.43) * 0.4;
  vec3 base = pow(c.rgb, vec3(2.2));
  float cyan = step(base.r, base.b) * step(base.g, base.b + 0.03);
  base *= mix(1.0, 0.76, cyan); gColor = base; gN = vec3(n.x * 2.0 - 1.0, 0.0, n.y * 2.0 - 1.0);
  // The tile paint is a mid tone; the board has to sit well below the units in value.
  float trace = smoothstep(0.02, 0.2, c.a) + smoothstep(0.07, 0.24, base.r - base.b);
  diffuseColor.rgb = base * mix(0.28 + wear * 0.24, 0.62, clamp(trace, 0.0, 1.0)) * (wall ? 1.9 : 1.0);
  // Matte solder mask microstructure; subtle enough to keep selection rings readable.
  float grain = vnoise(vWorld.xz * 10.7);
  diffuseColor.rgb *= mix(0.88, 1.08, grain);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.05, 0.004, 0.006) + base * 0.5, bad * 0.6);
  // Circuits are powered in patches rather than all at once.
  float live = smoothstep(0.38, 0.72, vnoise(vWorld.xz * 0.16 + 7.0));
  diffuseColor.rgb *= mix(vec3(1.0), vec3(0.22, 0.28, 0.3), cyan * clamp(c.a, 0.0, 1.0) * (1.0 - live) * (1.0 - bad));
  // Packets run along the copper and cyan traces.
  vec2 cell = floor(uv * 5.0 + 0.5);
  float ax = fract(vWorld.x * 0.09 - uTime * (0.22 + 0.3 * hash(vec2(cell.y, 3.0))) + hash(vec2(cell.y, 9.0)));
  float az = fract(vWorld.z * 0.09 + uTime * (0.22 + 0.3 * hash(vec2(cell.x, 5.0))) + hash(vec2(cell.x, 7.0)));
  float packet = max(smoothstep(0.965, 0.995, ax), smoothstep(0.965, 0.995, az));
  float pulse = bad * (0.35 + 0.35 * sin(uTime * 1.6 + vWorld.x * 0.7 + vWorld.z * 0.5));
  // A lit seam runs along the lip of every raised level.
  float lip = wall ? smoothstep(0.09, 0.05, abs(vWorld.y - 1.24)) + 0.7 * smoothstep(0.07, 0.04, abs(vWorld.y + 0.06)) : 0.0;
  gColor = mix(gColor, mix(vec3(0.9, 0.42, 0.1), vec3(0.9, 0.05, 0.03), bad), lip);
  gGlow = lip * 0.55 + (1.0 - lip) * c.a * (0.02 + 0.08 * live + 1.5 * packet * (1.0 - bad) + 0.08 * road + pulse) * (0.6 + 0.4 * cyan);
}`)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nif (vUp.y > 0.5) normal = normalize(normal + (viewMatrix * vec4(gN, 0.0)).xyz * 0.8);')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += gColor * gGlow;')
        .replace('#include <opaque_fragment>', 'outgoingLight *= fogLight(vWorld.xz);\n#include <opaque_fragment>');
    };
    const mesh = new THREE.Mesh(groundGeometry(map, this.corners), ground);
    mesh.receiveShadow = true; mesh.castShadow = false;
    this.group.add(mesh);

    // Coolant: a slow, dark, glowing liquid below the board.
    const coolant = new THREE.ShaderMaterial({
      uniforms: shared,
      vertexShader: 'varying vec3 vWorld; void main(){ vWorld=(modelMatrix*vec4(position,1.0)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.0);} ',
      fragmentShader: `varying vec3 vWorld; ${FOG_GLSL}
float h2(vec2 p){return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5453);} float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y);}
void main(){ vec2 p=vWorld.xz*0.55; float t=uTime*0.25; float a=vn(p+vec2(t*0.6,t*1.4)+vn(p*1.7-t)*0.9); float b=vn(p*2.3-vec2(t,t*1.9));
float vein=smoothstep(0.44,0.5,a)*smoothstep(0.56,0.5,a); vec3 c=mix(vec3(0.002,0.012,0.03),vec3(0.0,0.06,0.12),b)+vein*vec3(0.03,0.42,0.62)*(0.5+0.5*b);
gl_FragColor=vec4(c*fogLight(vWorld.xz),1.0); }`,
    });
    const water = new THREE.Mesh(new THREE.PlaneGeometry(S, S).rotateX(-Math.PI / 2).translate(S / 2, -0.75, S / 2), coolant);
    this.group.add(water);
    this.owned.push(mesh.geometry, ground, water.geometry, coolant);
    scene.add(this.group);
  }

  /** Smooth ground height at any point. */
  heightAt = (x: number, z: number): number => {
    const S = this.map.size, cx = Math.max(0, Math.min(S - 1, Math.floor(x))), cz = Math.max(0, Math.min(S - 1, Math.floor(z))), i = (cz * S + cx) * 4;
    const fx = Math.max(0, Math.min(1, x - cx)), fz = Math.max(0, Math.min(1, z - cz)), c = this.corners;
    return (c[i] * (1 - fx) + c[i + 1] * fx) * (1 - fz) + (c[i + 2] * (1 - fx) + c[i + 3] * fx) * fz;
  };

  /** Eases the displayed fog toward the simulation's grid so edges glide instead of popping. */
  updateFog(visible: Uint8Array, explored: Uint8Array, dt: number, snap = false): void {
    const d = this.fog.image.data as Uint8Array, k = snap ? 1 : 1 - Math.exp(-dt * 6);
    for (let i = 0; i < visible.length; i++) {
      const v = (this.fogNow[i * 2] += (visible[i] - this.fogNow[i * 2]) * k), e = (this.fogNow[i * 2 + 1] += (explored[i] - this.fogNow[i * 2 + 1]) * k);
      d[i * 2] = v * 255; d[i * 2 + 1] = e * 255;
    }
    this.fog.needsUpdate = true;
  }
  updateCorruption(c: Float32Array): void {
    const d = this.corruption.image.data as Uint8Array;
    for (let i = 0; i < c.length; i++) d[i] = c[i] * 255;
    this.corruption.needsUpdate = true;
  }

  /** Kit props filling each blocked rectangle. */
  addProps(b: ModelBatches): void {
    const still = { facing: 0, time: 0, walked: 0, gait: 0, recoil: 0, bank: 0, aim: 0, dying: 0, working: false }, white = new THREE.Color(1, 1, 1);
    for (const p of this.map.props) {
      const model = b.assets.model(p.id), short = Math.min(p.w, p.h), n = Math.round(Math.max(p.w, p.h) / short), along = p.w >= p.h;
      const scale = (short * 0.98) / (2 * model.radius);
      for (let i = 0; i < n; i++) {
        const step = Math.max(p.w, p.h) / n, x = p.cx + (along ? (i + 0.5) * step : p.w / 2), z = p.cz + (along ? p.h / 2 : (i + 0.5) * step);
        b.batch(p.id).add(pose(model, { ...still, x, z, y: this.heightAt(x, z), scale, facing: p.id === 'server_rack' && !along ? Math.PI / 2 : p.id === 'data_conduit' && along ? Math.PI / 2 : 0 }), white, 0, 0, 1000, 1, 0);
      }
    }
  }
  dispose(): void { this.group.removeFromParent(); for (const o of this.owned) o.dispose(); }
}

/** Tiling value noise, one lattice point every 4 texels. */
function noiseTexture(): THREE.DataTexture {
  const N = 256, L = 64, lattice = new Float32Array(L * L), d = new Uint8Array(N * N);
  let seed = 90210;
  for (let i = 0; i < lattice.length; i++) { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; lattice[i] = seed / 0x7fffffff; }
  const ease = (t: number): number => t * t * (3 - 2 * t);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const ix = x >> 2, iy = y >> 2, fx = ease((x & 3) / 4), fy = ease((y & 3) / 4), at = (a: number, b: number): number => lattice[(b % L) * L + (a % L)];
    d[y * N + x] = 255 * ((at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy);
  }
  const t = new THREE.DataTexture(d, N, N, THREE.RedFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

/** Four corner heights per cell. Ramp corners meet their neighbours; cliffs keep a sharp step. */
function cornerHeights(m: GameMap): Float32Array {
  const S = m.size, out = new Float32Array(S * S * 4);
  const ramp = (i: number): boolean => m.height[i] > 0 && m.height[i] < 1;
  for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
    const i = z * S + x;
    for (let c = 0; c < 4; c++) {
      let h = m.height[i];
      if (m.channel[i] && m.blocked[i]) h = 0;
      if (ramp(i)) {
        let sum = 0, n = 0, flat = -1;
        for (const dz of [0, -1]) for (const dx of [0, -1]) {
          const nx = x + (c & 1) + dx, nz = z + (c >> 1) + dz, j = nz * S + nx;
          if (nx < 0 || nz < 0 || nx >= S || nz >= S || Math.abs(m.height[j] - m.height[i]) > 0.3 || m.blocked[j]) continue;
          if (!ramp(j)) flat = m.height[j];
          sum += m.height[j]; n++;
        }
        h = flat >= 0 ? flat : sum / n;
      }
      out[i * 4 + c] = h * LEVEL;
    }
  }
  return out;
}

function groundGeometry(m: GameMap, corners: Float32Array): THREE.BufferGeometry {
  const S = m.size, pos: number[] = [], nor: number[] = [], idx: number[] = [], DEEP = -1.1, BEZEL = 0.55;
  const quad = (a: number[], b: number[], c: number[], d: number[]): void => {
    const u = new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]), v = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]), n = u.lengthSq() < 1e-9 ? new THREE.Vector3(d[0] - b[0], d[1] - b[1], d[2] - b[2]).cross(v).normalize() : u.cross(v).normalize(), k = pos.length / 3;
    pos.push(...a, ...b, ...c, ...d); for (let i = 0; i < 4; i++) nor.push(n.x, n.y, n.z);
    idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
  };
  const isChannel = (i: number): boolean => m.channel[i] === 1 && m.blocked[i] === 1;
  const border = (x: number, z: number): boolean => x < 2 || z < 2 || x >= S - 2 || z >= S - 2;
  const top = (x: number, z: number, c: number): number => {
    if (x < 0 || z < 0 || x >= S || z >= S) return DEEP;
    const i = z * S + x;
    return isChannel(i) ? DEEP : corners[i * 4 + c] + (border(x, z) ? BEZEL : 0);
  };
  for (let z = 0; z < S; z++) for (let x = 0; x < S; x++) {
    const h = [0, 1, 2, 3].map((c) => top(x, z, c));
    if (!isChannel(z * S + x)) quad([x, h[0], z], [x + 1, h[1], z], [x, h[2], z + 1], [x + 1, h[3], z + 1]);
    // Walls, drawn from the higher side so each faces outward.
    const wall = (ha: number, hb: number, la: number, lb: number, a: [number, number], b: [number, number]): void => {
      if (ha - la > 0.02 || hb - lb > 0.02) quad([a[0], ha, a[1]], [b[0], hb, b[1]], [a[0], Math.min(ha, la), a[1]], [b[0], Math.min(hb, lb), b[1]]);
    };
    wall(h[2], h[3], top(x, z + 1, 0), top(x, z + 1, 1), [x, z + 1], [x + 1, z + 1]);
    wall(h[1], h[0], top(x, z - 1, 3), top(x, z - 1, 2), [x + 1, z], [x, z]);
    wall(h[3], h[1], top(x + 1, z, 2), top(x + 1, z, 0), [x + 1, z + 1], [x + 1, z]);
    wall(h[0], h[2], top(x - 1, z, 1), top(x - 1, z, 3), [x, z], [x, z + 1]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}
