#!/usr/bin/env node
/**
 * Copies runtime assets from virusfront-kit/ (tracked, never modified) to public/assets/virusfront/ (ignored).
 *   node scripts/sync-assets.mjs            copy what changed, drop what no longer exists
 *   node scripts/sync-assets.mjs --check    validate the kit against its manifest, copy nothing
 * --kit <dir> and --out <dir> override the locations.
 */
import { existsSync } from 'node:fs';
import { copyFile, mkdir, open, readdir, readFile, rm, stat, utimes } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNTIME_DIRS = ['models', 'sprites', 'vfx', 'ui'];
const RUNTIME_EXT = new Set(['.glb', '.gltf', '.bin', '.png', '.webp', '.jpg', '.jpeg', '.svg', '.json', '.ktx2']);

async function walk(dir, base = dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p, base)));
    else if (e.isFile()) out.push(path.relative(base, p));
  }
  return out;
}

export async function runtimeFiles(kit) {
  if (!existsSync(path.join(kit, 'manifest.json'))) {
    throw new Error(`Asset kit not found: ${path.join(kit, 'manifest.json')} is missing.\nThe virusfront-kit/ folder must sit in the project root. See README.md, "Asset kit".`);
  }
  const files = ['manifest.json'];
  for (const d of RUNTIME_DIRS) {
    const dir = path.join(kit, d);
    if (!existsSync(dir)) throw new Error(`Asset kit is incomplete: ${d}/ is missing`);
    for (const f of await walk(dir)) if (RUNTIME_EXT.has(path.extname(f).toLowerCase())) files.push(path.join(d, f));
  }
  return files;
}

export async function sync(kit, out) {
  const files = await runtimeFiles(kit), keep = new Set(files);
  let copied = 0, removed = 0;
  for (const f of files) {
    const from = path.join(kit, f), to = path.join(out, f), a = await stat(from);
    const b = existsSync(to) ? await stat(to) : null;
    if (b && b.size === a.size && Math.abs(b.mtimeMs - a.mtimeMs) < 2000) continue;
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to);
    await utimes(to, a.atime, a.mtime);
    copied++;
  }
  if (existsSync(out)) for (const f of await walk(out)) if (!keep.has(f)) { await rm(path.join(out, f)); removed++; }
  return { total: files.length, copied, removed };
}

async function header(file, n) {
  const h = await open(file);
  try { const b = Buffer.alloc(n); await h.read(b, 0, n, 0); return b; } finally { await h.close(); }
}

/** Follows every file path in the manifest and checks atlases and models for structural faults. */
export async function check(kit, requiredModels = []) {
  const files = new Set((await runtimeFiles(kit)).map((f) => f.split(path.sep).join('/')));
  const manifest = JSON.parse(await readFile(path.join(kit, 'manifest.json'), 'utf8'));
  const problems = [];
  let refs = 0, atlases = 0;
  const resolve = (s) => s.replace(/^\.?\//, '').replace(/^virusfront-kit\//, '');
  const pngSize = async (f) => {
    const b = await header(path.join(kit, f), 26);
    if (b.readUInt32BE(0) !== 0x89504e47) return null;
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), alpha: b[25] === 6 || b[25] === 4 };
  };
  const visit = async (node, at, frame) => {
    if (typeof node === 'string') {
      if (!RUNTIME_EXT.has(path.extname(node).toLowerCase())) return;
      refs++;
      const f = resolve(node);
      if (!files.has(f) && !existsSync(path.join(kit, f))) problems.push(`${at}: missing file ${node}`);
      return;
    }
    if (!node || typeof node !== 'object') return;
    const fw = node.frameWidth ?? frame.fw, fh = node.frameHeight ?? frame.fh;
    if (typeof node.texture === 'string' && node.columns && node.rows && fw && fh && files.has(resolve(node.texture))) {
      atlases++;
      const s = await pngSize(resolve(node.texture));
      if (!s) problems.push(`${at}: ${node.texture} is not a PNG`);
      else {
        if (s.w !== fw * node.columns || s.h !== fh * node.rows) problems.push(`${at}: ${node.texture} is ${s.w}x${s.h}, expected ${fw * node.columns}x${fh * node.rows}`);
        if (!s.alpha) problems.push(`${at}: ${node.texture} has no alpha channel`);
      }
    }
    for (const [k, v] of Object.entries(node)) await visit(v, `${at}.${k}`, { fw, fh });
  };
  await visit(manifest, 'manifest', {});
  const models = new Set();
  for (const f of files) {
    if (!f.endsWith('.glb')) continue;
    models.add(path.posix.basename(f, '.glb'));
    const b = await header(path.join(kit, f), 12), size = (await stat(path.join(kit, f))).size;
    if (b.toString('latin1', 0, 4) !== 'glTF' || b.readUInt32LE(4) !== 2) problems.push(`${f}: not a glTF 2.0 binary`);
    else if (b.readUInt32LE(8) !== size) problems.push(`${f}: truncated (${size} of ${b.readUInt32LE(8)} bytes)`);
  }
  for (const id of requiredModels) if (!models.has(id)) problems.push(`models: no GLB for ${id}`);
  return { files: files.size, refs, atlases, models: models.size, problems };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (n, d) => { const i = process.argv.indexOf(n); return i > 0 ? path.resolve(process.argv[i + 1]) : d; };
  const kit = arg('--kit', path.join(root, 'virusfront-kit')), out = arg('--out', path.join(root, 'public/assets/virusfront'));
  try {
    if (process.argv.includes('--check')) {
      const r = await check(kit);
      console.log(`Kit: ${r.files} runtime files, ${r.models} models, ${r.atlases} atlases, ${r.refs} manifest references`);
      for (const p of r.problems) console.error(`  ${p}`);
      if (r.problems.length) process.exitCode = 1;
    } else {
      const r = await sync(kit, out);
      console.log(`Assets: ${r.total} files, ${r.copied} copied, ${r.removed} removed`);
    }
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
