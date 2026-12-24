/** Screenshots pages of a running dev server: node tools/shot.mjs outDir name=path ... */
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
const [out, ...jobs] = process.argv.slice(2), base = process.env.BASE ?? 'http://localhost:5173';
const exe = process.env.CHROMIUM ?? ['/opt/pw-browsers/chromium', '/usr/bin/chromium', '/usr/bin/google-chrome'].find((p) => existsSync(p));
const b = await chromium.launch({ executablePath: exe, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
await Promise.all(jobs.map(async (j) => {
  const i = j.indexOf('='), p = await b.newPage({ viewport: { width: 1280, height: 760 } });
  p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(j.slice(0, i), m.text().slice(0, 600)); });
  p.on('pageerror', (e) => console.log(j.slice(0, i), 'PAGEERROR', e.message));
  await p.goto(base + j.slice(i + 1));
  await p.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 80000 }).catch(() => console.log('timeout', j));
  await p.waitForTimeout(1500);
  await p.screenshot({ path: `${out}/${j.slice(0, i)}.png` });
}));
await b.close();
