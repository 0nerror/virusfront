import type { GameConfig } from '../sim/simulation';
import { DEFAULT_VOLUMES, type Volumes } from '../audio/mixer';
import type { Quality } from '../render/stage';

export interface Settings { volumes: Volumes; quality: Quality; /** Share of full resolution to draw at. */ resolution: number; edgeScroll: boolean; scrollSpeed: number; healthBars: boolean; shake: boolean }
const DEFAULTS: Settings = { volumes: DEFAULT_VOLUMES, quality: 'medium', resolution: 1, edgeScroll: true, scrollSpeed: 1, healthBars: true, shake: true };
// The game's first name. Changing these would lose everyone's saves, settings and progress.
const KEY = 'virusfront.settings.v1', PROGRESS = 'virusfront.progress.v1';

const read = (key: string): unknown => { try { return JSON.parse(localStorage.getItem(key) ?? 'null'); } catch { return null; } };
// Private windows can refuse storage; the game still plays, it just forgets.
const write = (key: string, v: unknown): void => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* not persisted */ } };

export function loadSettings(): Settings {
  const s = read(KEY) as Partial<Settings> | null, out: Settings = { ...DEFAULTS, volumes: { ...DEFAULTS.volumes } };
  if (!s || typeof s !== 'object') return out;
  const unit = (v: unknown, d: number, max = 1): number => (typeof v === 'number' && v >= 0 && v <= max ? v : d);
  for (const k of ['master', 'effects', 'music', 'ambience'] as const) out.volumes[k] = unit(s.volumes?.[k], out.volumes[k]);
  if (s.quality === 'low' || s.quality === 'medium' || s.quality === 'high') out.quality = s.quality;
  for (const k of ['edgeScroll', 'healthBars', 'shake'] as const) if (typeof s[k] === 'boolean') out[k] = s[k];
  out.resolution = Math.max(0.25, unit(s.resolution, 1));
  out.scrollSpeed = unit(s.scrollSpeed, 1, 3) || 1;
  return out;
}
export const saveSettings = (s: Settings): void => write(KEY, s);
export const missionsDone = (): string[] => { const p = read(PROGRESS); return Array.isArray(p) ? p.filter((x) => typeof x === 'string') : []; };
export const markMission = (id: string): void => write(PROGRESS, [...new Set([...missionsDone(), id])]);

export interface SaveSlot { id: string; name: string; detail: string; savedAt: number; config: GameConfig; data: string }

function db(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    const r = indexedDB.open('virusfront', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('saves', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error ?? new Error('Storage is unavailable'));
  });
}
async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  try {
    return await new Promise<T>((ok, fail) => {
      const t = d.transaction('saves', mode), r = f(t.objectStore('saves'));
      t.oncomplete = () => ok(r.result);
      t.onerror = t.onabort = () => fail(t.error ?? new Error('Storage failed'));
    });
  } finally { d.close(); }
}
export const putSave = (s: SaveSlot): Promise<unknown> => run('readwrite', (o) => o.put(s));
export const deleteSave = (id: string): Promise<unknown> => run('readwrite', (o) => o.delete(id));
export const listSaves = async (): Promise<SaveSlot[]> => (await run('readonly', (o) => o.getAll() as IDBRequest<SaveSlot[]>)).sort((a, b) => b.savedAt - a.savedAt);
