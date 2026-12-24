import type { Building, GameState, ResourceNode, Unit } from './state';
import type { World } from './world';

export const SAVE_VERSION = 1;

export interface SaveFile {
  version: number;
  savedAt: string;
  state: Omit<GameState, 'units' | 'buildings' | 'nodes' | 'corruption'> & { units: Unit[]; buildings: Building[]; nodes: ResourceNode[]; corruption: [number, number][] };
  /** Units compare their route against this to know when to re-check it. */
  navVersion: number;
  /** Run-length encoded per player: value then count, repeated. */
  fog: { visible: number[]; detected: number[]; explored: number[] }[];
}

function pack(a: ArrayLike<number>): number[] {
  const out: number[] = [];
  for (let i = 0; i < a.length;) { let j = i + 1; while (j < a.length && a[j] === a[i]) j++; out.push(a[i], j - i); i = j; }
  return out;
}
function unpack(src: number[], out: Uint8Array): void {
  let i = 0;
  for (let k = 0; k < src.length; k += 2) { out.fill(src[k], i, i + src[k + 1]); i += src[k + 1]; }
  if (i !== out.length) throw new Error('Save file is damaged: fog size mismatch');
}

export function toSave(w: World, now = new Date()): SaveFile {
  const s = w.state, corruption: [number, number][] = [];
  s.corruption.forEach((v, i) => { if (v > 0) corruption.push([i, v]); });
  // Deep-copied so the running game cannot change a save after it is taken.
  return structuredClone({
    version: SAVE_VERSION, savedAt: now.toISOString(),
    state: { ...s, units: [...s.units.values()], buildings: [...s.buildings.values()], nodes: [...s.nodes.values()], corruption },
    navVersion: w.nav.version,
    fog: w.fog.map((f) => ({ visible: pack(f.visible), detected: pack(f.detected), explored: pack(f.explored) })),
  });
}

export function parseSave(json: string): SaveFile {
  let f: SaveFile;
  try { f = JSON.parse(json) as SaveFile; } catch { throw new Error('Save file is not readable'); }
  if (typeof f?.version !== 'number' || !f.state || !Array.isArray(f.fog)) throw new Error('Not a Silicon Siege save');
  if (f.version !== SAVE_VERSION) throw new Error(`Save version ${f.version} is not supported (expected ${SAVE_VERSION})`);
  return f;
}

export function stateFromSave(f: SaveFile, mapSize: (id: string) => number): GameState {
  const s = structuredClone(f.state), n = mapSize(s.map) ** 2, corruption = new Float32Array(n);
  for (const [i, v] of s.corruption) corruption[i] = v;
  const byId = <T extends { id: number }>(a: T[]): Map<number, T> => new Map(a.map((e) => [e.id, e]));
  return { ...s, corruption, units: byId(s.units), buildings: byId(s.buildings), nodes: byId(s.nodes) };
}

export function restoreDerived(w: World, f: SaveFile): void {
  w.nav.version = f.navVersion;
  if (f.fog.length !== w.fog.length) throw new Error('Save file is damaged: player count mismatch');
  f.fog.forEach((src, i) => { unpack(src.visible, w.fog[i].visible); unpack(src.detected, w.fog[i].detected); unpack(src.explored, w.fog[i].explored); });
}
