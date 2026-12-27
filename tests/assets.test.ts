import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { check, sync } from '../scripts/sync-assets.mjs';
import { REQUIRED_MODELS } from '../src/data/assets';

/** Header-only stand-ins: enough to test the tool, never used by the game. */
const png = (w: number, h: number, color = 6) => { const b = Buffer.alloc(33); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); b[24] = 8; b[25] = color; return b; };
const glb = (extra = 0) => { const b = Buffer.alloc(20); b.write('glTF', 0); b.writeUInt32LE(2, 4); b.writeUInt32LE(20 + extra, 8); return b; };

let dir = '', kit = '', out = '';
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'vf-kit-')); kit = path.join(dir, 'kit'); out = path.join(dir, 'out');
  for (const d of ['models', 'sprites', 'vfx', 'ui', 'source']) await mkdir(path.join(kit, d), { recursive: true });
  await writeFile(path.join(kit, 'models/a.glb'), glb());
  await writeFile(path.join(kit, 'sprites/a.png'), png(256, 1024));
  await writeFile(path.join(kit, 'source/a.blend'), 'x');
  await writeFile(path.join(kit, 'manifest.json'), JSON.stringify({ a: { model: 'models/a.glb', frameWidth: 128, frameHeight: 128, states: { idle: { texture: 'sprites/a.png', columns: 2, rows: 8 } } } }));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('asset sync', () => {
  it('copies runtime files only, is incremental, and drops stale copies', async () => {
    expect(await sync(kit, out)).toEqual({ total: 3, copied: 3, removed: 0 });
    expect(existsSync(path.join(out, 'source'))).toBe(false);
    expect(await sync(kit, out)).toEqual({ total: 3, copied: 0, removed: 0 });
    await writeFile(path.join(out, 'old.png'), 'x');
    expect((await sync(kit, out)).removed).toBe(1);
  });
  it('explains a missing kit', async () => { await expect(sync(path.join(dir, 'nope'), out)).rejects.toThrow(/Asset kit not found/); });
});

describe('asset check', () => {
  it('passes a sound kit', async () => { expect(await check(kit, ['a'])).toMatchObject({ models: 1, atlases: 1, refs: 2, problems: [] }); });
  it('reports missing files, wrong atlas sizes, lost alpha, truncated and absent models', async () => {
    await writeFile(path.join(kit, 'sprites/a.png'), png(256, 512, 2));
    await writeFile(path.join(kit, 'models/a.glb'), glb(99));
    const m = JSON.parse(await readFile(path.join(kit, 'manifest.json'), 'utf8')); m.b = { icon: 'ui/none.png' };
    await writeFile(path.join(kit, 'manifest.json'), JSON.stringify(m));
    const text = (await check(kit, ['a', 'b'])).problems.join('\n');
    for (const s of ['missing file ui/none.png', 'expected 256x1024', 'no alpha', 'truncated', 'no GLB for b']) expect(text).toContain(s);
  });
});

const real = path.resolve(__dirname, '../virusfront-kit');
describe.skipIf(!existsSync(real))('virusfront-kit', () => {
  it('has every required model and no broken references', async () => { expect((await check(real, REQUIRED_MODELS)).problems).toEqual([]); });
  it('keeps animated pivot counts within the runtime pose pool and embeds every buffer', async () => {
    const pivot = /^(Hip|Knee|Torso|Arm|WeaponPivot|Wheel|FlightBody|DroneBody|Scanner|Carapace|Limb)/;
    for (const id of REQUIRED_MODELS) {
      const bytes = await readFile(path.join(real, 'models', id + '.glb'));
      const size = bytes.readUInt32LE(12);
      const gltf = JSON.parse(bytes.subarray(20, 20 + size).toString('utf8'));
      expect(gltf.buffers.every((b: { uri?: string }) => !b.uri), id).toBe(true);
      const count = gltf.nodes.filter((n: { name?: string; mesh?: number }) => n.mesh === undefined && pivot.test(n.name ?? '')).length;
      expect(count + 1, id).toBeLessThanOrEqual(24);
    }
  });
});
