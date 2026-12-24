import * as THREE from 'three';
import { type GLTF, GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ASSET_ROOT, REQUIRED_MODELS } from '../data/assets';

export interface Atlas { texture: string; frameWidth: number; frameHeight: number; columns: number; rows: number; fps: number; loop: boolean; anchor: { x: number; y: number } }
export interface AssetEntry {
  id: string; type: string; faction: string; model: string; frameWidth: number; frameHeight: number; anchor: { x: number; y: number };
  pixelsPerWorldUnit: number; directions: string[]; animations: Record<string, Omit<Atlas, 'frameWidth' | 'frameHeight' | 'anchor'> & { framesPerDirection: number }>;
  runtimeFallbacks: Record<string, string>;
}
export interface Manifest { schemaVersion: number; assets: Record<string, AssetEntry>; vfx: Record<string, Atlas>; ui: Record<string, string> }

/** One rigid piece of a model: everything that moves together, merged into a single mesh. */
export interface Part {
  name: string;
  parent: number;
  /** Transform relative to the parent part at rest. */
  rest: THREE.Matrix4;
  geometry: THREE.BufferGeometry | null;
}
export interface Model { id: string; parts: Part[]; height: number; radius: number }

const PIVOT = /^(Hip|Knee|Torso|Arm|WeaponPivot|Wheel|FlightBody|DroneBody|Scanner|Carapace|Limb)/;

/** Resolves against the page, so the game runs from any folder. */
export const assetUrl = (path: string): string => `${import.meta.env.BASE_URL}${ASSET_ROOT}${path}`;

/** Merges a glTF scene into one geometry per pivot, moving material values into vertex attributes. */
function bake(id: string, gltf: GLTF): Model {
  const root = gltf.scene, nodes = gltf.parser.json.nodes as { mesh?: number }[];
  // Pivots are the kit's empty nodes; meshes reuse the same names and must stay with their pivot.
  const isPivot = (o: THREE.Object3D): boolean => {
    const i = gltf.parser.associations.get(o)?.nodes;
    return i !== undefined && nodes[i].mesh === undefined && PIVOT.test(o.name);
  };
  root.updateMatrixWorld(true);
  const parts: Part[] = [], owner = new Map<THREE.Object3D, number>(), meshes: { mesh: THREE.Mesh; part: number }[] = [];
  const visit = (o: THREE.Object3D, part: number): void => {
    if (part < 0 || isPivot(o)) {
      const p = part < 0 ? new THREE.Matrix4() : [...owner].find(([, i]) => i === part)![0].matrixWorld.clone().invert();
      parts.push({ name: part < 0 ? 'root' : o.name, parent: part, rest: p.multiply(o.matrixWorld), geometry: null });
      part = parts.length - 1;
      owner.set(o, part);
    }
    if ((o as THREE.Mesh).isMesh) meshes.push({ mesh: o as THREE.Mesh, part });
    for (const c of o.children) visit(c, part);
  };
  visit(root, -1);
  const box = new THREE.Box3().setFromObject(root), objects = [...owner.keys()];
  parts.forEach((p, i) => {
    const own = meshes.filter((m) => m.part === i);
    if (!own.length) return;
    let verts = 0, idx = 0;
    for (const { mesh } of own) { verts += mesh.geometry.attributes.position.count; idx += mesh.geometry.index?.count ?? mesh.geometry.attributes.position.count; }
    const pos = new Float32Array(verts * 3), nor = new Float32Array(verts * 3), col = new Float32Array(verts * 3), emi = new Float32Array(verts * 3), mat = new Float32Array(verts * 2);
    const index = verts > 65535 ? new Uint32Array(idx) : new Uint16Array(idx);
    const inv = objects[i].matrixWorld.clone().invert(), m = new THREE.Matrix4(), n3 = new THREE.Matrix3(), v = new THREE.Vector3();
    let vo = 0, io = 0;
    for (const { mesh } of own) {
      const g = mesh.geometry, s = mesh.material as THREE.MeshStandardMaterial, count = g.attributes.position.count;
      m.multiplyMatrices(inv, mesh.matrixWorld); n3.getNormalMatrix(m);
      for (let k = 0; k < count; k++) {
        const a = (vo + k) * 3;
        v.fromBufferAttribute(g.attributes.position, k).applyMatrix4(m).toArray(pos, a);
        v.fromBufferAttribute(g.attributes.normal, k).applyMatrix3(n3).normalize().toArray(nor, a);
        s.color.toArray(col, a);
        emi[a] = s.emissive.r * s.emissiveIntensity; emi[a + 1] = s.emissive.g * s.emissiveIntensity; emi[a + 2] = s.emissive.b * s.emissiveIntensity;
        mat[(vo + k) * 2] = s.roughness; mat[(vo + k) * 2 + 1] = s.metalness;
      }
      const flip = m.determinant() < 0, n = g.index?.count ?? count;
      for (let k = 0; k < n; k++) { const q = flip ? k - (k % 3) + (2 - (k % 3)) : k; index[io + k] = vo + (g.index ? g.index.getX(q) : q); }
      vo += count; io += n;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aEmis', new THREE.BufferAttribute(emi, 3));
    geo.setAttribute('aMat', new THREE.BufferAttribute(mat, 2));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    p.geometry = geo;
  });
  return { id, parts, height: box.max.y, radius: Math.max(box.max.x, -box.min.x, box.max.z, -box.min.z) };
}

/** Everything the renderer needs, loaded and verified before play starts. */
export class Assets {
  readonly models = new Map<string, Model>();
  readonly textures = new Map<string, THREE.Texture>();
  private constructor(readonly manifest: Manifest) {}

  static async load(progress: (done: number, total: number) => void = () => {}): Promise<Assets> {
    const res = await fetch(assetUrl('manifest.json'));
    if (!res.ok) throw new Error(`The asset kit is missing (${res.status}). Run "npm run assets:sync".`);
    const manifest = (await res.json()) as Manifest;
    if (manifest.schemaVersion !== 1) throw new Error(`Unsupported asset manifest version ${manifest.schemaVersion}`);
    const a = new Assets(manifest), gltf = new GLTFLoader(), tex = new THREE.TextureLoader();
    const jobs: (() => Promise<void>)[] = [];
    for (const id of REQUIRED_MODELS) jobs.push(async () => {
      const e = manifest.assets[id];
      if (!e) throw new Error(`Asset manifest has no entry for ${id}`);
      const g = await gltf.loadAsync(assetUrl(e.model));
      a.models.set(id, bake(id, g));
    });
    for (const [id, v] of Object.entries(manifest.vfx)) jobs.push(async () => {
      const t = await tex.loadAsync(assetUrl(v.texture));
      t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.LinearFilter;
      a.textures.set(id, t);
    });
    let done = 0, next = 0;
    const worker = async (): Promise<void> => { while (next < jobs.length) { await jobs[next++](); progress(++done, jobs.length); } };
    await Promise.all(Array.from({ length: 8 }, worker));
    return a;
  }

  model(id: string): Model {
    const m = this.models.get(id);
    if (!m) throw new Error(`Model not loaded: ${id}`);
    return m;
  }

  /** HUD picture: the kit's icon for units, its rendered sprite for structures and resources. */
  portrait(id: string): string { return assetUrl(this.manifest.ui[`unit_${id}`] ?? this.manifest.assets[id].animations.idle.texture); }
  icon(id: string): string {
    const p = this.manifest.ui[id];
    if (!p) throw new Error(`No icon: ${id}`);
    return assetUrl(p);
  }
}
