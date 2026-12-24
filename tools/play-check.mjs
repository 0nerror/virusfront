/**
 * Plays the game in Chromium with real mouse and keyboard input and checks what happened.
 *   node tools/play-check.mjs [screenshot folder]
 * Uses its own dev server, or BASE=http://host/path/ to test a build that is already being served.
 * ONLY=controls,endings,window,battle picks scenarios. Set CHROMIUM to a browser binary if the default is not present, SHOTS=1 for full-quality screenshots.
 */
import { existsSync, mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const out = process.argv[2], only = process.env.ONLY?.split(',');
if (out) mkdirSync(out, { recursive: true });
const exe = process.env.CHROMIUM ?? ['/opt/pw-browsers/chromium', '/usr/bin/chromium', '/usr/bin/google-chrome'].find((p) => existsSync(p));
const server = process.env.BASE ? null : await createServer({ logLevel: 'error', server: { port: 0, hmr: false } });
await server?.listen();
const base = process.env.BASE ?? `http://localhost:${server.httpServer.address().port}/`;
const browser = await chromium.launch({ executablePath: exe, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let failed = 0, passed = 0;

async function scenario(name, run, { quality = 'low', size = { width: 1100, height: 700 } } = {}) {
  if (only && !only.includes(name)) return;
  const context = await browser.newContext({ viewport: size }), page = await context.newPage(), t0 = Date.now();
  const expect = (ok, what) => { if (ok) passed++; else { failed++; console.error(`FAIL ${name}: ${what}`); } };
  page.on('pageerror', (e) => expect(false, `page error: ${e.stack}`));
  page.on('console', (m) => { if (m.type() === 'error' || (m.type() === 'warning' && !/GL Driver Message|AudioContext/.test(m.text()))) expect(false, `console: ${m.text().slice(0, 400)}`); });
  page.on('response', (r) => { if (r.status() >= 400) expect(false, `${r.status()} ${r.url()}`); });
  await page.addInitScript((q) => { if (!localStorage.getItem('virusfront.settings.v1')) localStorage.setItem('virusfront.settings.v1', JSON.stringify({ quality: q, edgeScroll: false, resolution: q === 'low' ? 0.2 : 1 })); }, quality);
  const g = {
    page, expect,
    open: async () => { await page.goto(base); await page.waitForFunction(() => document.body.dataset.ready || document.body.dataset.error, null, { timeout: 45000 }); },
    click: (label) => page.locator('.menus').getByRole('button', { name: label }).first().click(),
    game: (f, a) => page.evaluate(`(${f})(window.virusfront.debug.session, ${JSON.stringify(a ?? null)}, window.virusfront)`),
    skip: (s) => page.evaluate((x) => window.virusfront.skip(x), s),
    /** Waits for the page to draw, so input lands on what is shown. */
    frames: (n = 2) => page.evaluate((k) => new Promise((r) => { const f = () => (k-- > 0 ? requestAnimationFrame(f) : r()); f(); }), n),
    at: (x, z, h = 0) => page.evaluate(([a, b, c]) => { const s = window.virusfront.debug.session; return s.view.stage.project(a, s.view.terrain.heightAt(a, b) + c, b); }, [x, z, h]),
    look: async (x, z) => { await page.evaluate(([a, b]) => window.virusfront.debug.session.lookAt(a, b), [x, z]); await g.frames(); },
    shot: async (n) => { if (out) await page.screenshot({ path: `${out}/${n}.png` }); },
  };
  try { await run(g); } catch (e) { expect(false, e.message.split('\n').slice(0, 4).join(' | ')); await g.shot(`${name}-failure`).catch(() => {}); }
  console.log(`${name}: ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  await context.close();
}

const controls = async (g) => {
  const { page, expect } = g;
  await g.open();
  expect(await page.evaluate(() => window.virusfront.debug.audio === null), 'sound must wait for a gesture');
  await g.click('Campaign'); await g.click('Start mission'); await g.frames();
  expect(await page.evaluate(() => window.virusfront.debug.audio?.ctx.state === 'running'), 'sound runs after the first click');
  const core = await g.game((s) => { const c = s.world.cores(0)[0]; return { x: c.x, z: c.z, id: c.id }; });

  let p = await g.at(core.x, core.z, 1);
  await page.mouse.click(p.x, p.y); await g.frames();
  expect(await g.game((s, id) => s.selected[0] === id, core.id), 'left click selects the core');
  await page.locator('.cmd[aria-label^="Data Miner"]').click();
  expect(await g.game((s, id) => s.world.state.buildings.get(id).queue.length === 1, core.id), 'train button queues a miner');
  await page.keyboard.press('q');
  expect(await g.game((s, id) => s.world.state.buildings.get(id).queue.length === 2, core.id), 'train hotkey');
  // Paused, so nothing but the refund can change the bank.
  await page.keyboard.press('p'); await g.frames(8);
  const bank = () => g.game((s, id) => [s.player.cpu, s.world.state.buildings.get(id).queue.length], core.id), b0 = await bank();
  await page.locator('.queue button').nth(1).click();
  const b1 = await bank();
  expect(b0[1] === 2 && b1[1] === 1 && b1[0] - b0[0] === 50, `queue click cancels and refunds in full ${JSON.stringify([b0, b1])}`);
  await page.keyboard.press('p');
  const node = await g.game((s) => { const n = [...s.world.state.nodes.values()].find((k) => k.def === 'memory_bank' && s.world.canSee(0, k)); return { x: n.x, z: n.z, id: n.id }; });
  p = await g.at(node.x, node.z, 0.4);
  await page.mouse.click(p.x, p.y, { button: 'right' });
  expect(await g.game((s, a) => s.world.state.buildings.get(a[0]).rally?.target === a[1], [core.id, node.id]), 'right click sets a rally point on a node');

  // Box selection picks up the four miners.
  await page.keyboard.press('Escape');
  const a = await g.at(core.x, core.z - 15), b = await g.at(core.x, core.z + 15), l = await g.at(core.x - 15, core.z), r = await g.at(core.x + 15, core.z);
  const box = [Math.max(290, Math.min(a.x, b.x, l.x)), Math.max(150, Math.min(a.y, b.y, l.y, r.y)), Math.min(1090, Math.max(b.x, r.x, a.x)), Math.min(500, Math.max(a.y, b.y, l.y, r.y))];
  if (await page.locator('.menus.on').count()) { await page.keyboard.press('Escape'); await g.frames(); }
  await page.mouse.move(box[0], box[1]); await page.mouse.down(); await page.mouse.move(box[2], box[3], { steps: 4 }); await page.mouse.up(); await g.frames();
  expect(await g.game((s) => s.units().length >= 3), 'drag box selects miners');
  await page.keyboard.press('Alt+Digit1');
  const one = await g.game((s) => { const u = s.units()[0]; return { id: u.id }; });
  await page.locator('.many button').first().click({ modifiers: ['Shift'] });
  const n0 = await g.game((s) => s.groups[1].length);
  expect(await g.game((s, n) => s.selected.length === n - 1, n0), 'shift click removes one from the group');
  await page.keyboard.press('1');
  expect(await g.game((s, n) => s.selected.length === n, n0), 'number recalls the group');

  // Build a factory through the menu, on a real spot.
  await g.game((s, id) => s.select([id]), one.id);
  await page.keyboard.press('b'); await g.frames(12);
  expect(await page.locator('.cmd[aria-label^="Packet Factory"]').count() === 1, 'B opens the build list');
  const clipped = await page.evaluate(() => [...document.querySelectorAll('.cmd:not(.empty) span')].filter((n) => n.scrollHeight > n.clientHeight + 1 || n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent));
  expect(!clipped.length, `button labels fit: ${clipped}`);
  const locked = page.locator('.cmd[aria-label^="Sandbox Facility"]');
  expect(await locked.getAttribute('aria-disabled') === 'true' && /Requires/.test(await locked.getAttribute('aria-label')), 'locked structures say why');
  await page.locator('.cmd[aria-label^="Packet Factory"]').click();
  p = await g.at(core.x, core.z); await page.mouse.move(p.x, p.y); await g.frames(3);
  expect(await page.locator('.aim-help.bad').textContent() === 'Blocked', 'bad placement explains itself');
  await page.mouse.click(p.x, p.y);
  expect(await g.game((s) => s.world.state.buildings.size && s.mode.type === 'build'), 'refused placement keeps the ghost');
  p = await g.at(core.x + 8, core.z + 2); await page.mouse.move(p.x, p.y); await g.frames(3); await g.shot('ghost');
  await page.mouse.click(p.x, p.y); await g.frames();
  const fac = await g.game((s) => { const f = [...s.world.state.buildings.values()].find((k) => k.owner === 0 && k.def === 'packet_factory'); return f && { id: f.id, x: f.x, z: f.z }; });
  expect(!!fac, 'left click places the factory');
  await g.skip(50);
  expect(await g.game((s, id) => s.world.state.buildings.get(id).built, fac.id), 'the miner builds it');
  await page.keyboard.press('g'); await g.frames(8);
  expect(await g.game((s, id) => s.selected[0] === id, fac.id), 'G selects the factory');
  await page.keyboard.press('q'); await page.keyboard.press('q'); await g.skip(45);
  const army = await g.game((s) => [...s.world.state.units.values()].filter((u) => u.owner === 0 && u.def === 'spam_blocker').map((u) => ({ id: u.id, x: u.x, z: u.z })));
  expect(army.length === 2, `factory trains two Spam Blockers (${army.length})`);

  await g.look(army[0].x, army[0].z);
  p = await g.at(army[0].x, army[0].z, 0.5);
  await page.mouse.dblclick(p.x, p.y); await g.frames();
  expect(await g.game((s) => s.units().length === 2 && s.units().every((u) => u.def === 'spam_blocker')), 'double click selects the type');
  await page.keyboard.press('a'); p = await g.at(army[0].x + 3, army[0].z + 3); await page.mouse.click(p.x, p.y);
  expect(await g.game((s) => s.units().every((u) => u.orders[0]?.type === 'attack_move')), 'A then click attack-moves');
  p = await g.at(army[0].x + 5, army[0].z); await page.keyboard.down('Shift'); await page.mouse.click(p.x, p.y, { button: 'right' }); await page.keyboard.up('Shift');
  expect(await g.game((s) => s.units().every((u) => u.orders.length === 2)), 'Shift queues an order');
  await page.keyboard.press('s');
  expect(await g.game((s) => s.units().every((u) => !u.orders.length)), 'S stops');
  await page.keyboard.press('d'); await g.frames(8); await g.shot('selection');
  expect(await g.game((s) => s.units().every((u) => u.orders[0]?.type === 'hold')), 'D holds');

  // Camera, zoom, page scroll.
  const cam = () => g.game((s) => ({ x: s.view.stage.target.x, z: s.view.stage.target.z, span: s.view.stage.span }));
  let c0 = await cam(); await page.mouse.move(550, 350); await page.mouse.wheel(0, 300); await g.frames();
  let c1 = await cam(); expect(c1.span > c0.span && (await page.evaluate(() => scrollY)) === 0, 'wheel zooms and the page stays put');
  await page.mouse.down({ button: 'middle' }); await page.mouse.move(650, 300, { steps: 3 }); await page.mouse.up({ button: 'middle' }); await g.frames();
  c0 = c1; c1 = await cam(); expect(Math.abs(c1.x - c0.x) + Math.abs(c1.z - c0.z) > 1, 'middle drag pans');
  const mm = await page.locator('.minimap').boundingBox();
  await page.mouse.click(mm.x + mm.width / 2, mm.y + mm.height / 2); await g.frames();
  c1 = await cam(); expect(Math.abs(c1.x - 48) < 2 && Math.abs(c1.z - 48) < 2, `minimap click moves the view (${c1.x.toFixed(0)}, ${c1.z.toFixed(0)})`);
  await page.keyboard.press('h'); await g.frames(); c1 = await cam(); expect(Math.abs(c1.x - core.x) < 1, 'H returns to headquarters');

  // Fog: the enemy core cannot be clicked, targeted or found through selection.
  const foe = await g.game((s) => { const c = s.world.cores(1)[0]; return { x: c.x, z: c.z, id: c.id }; });
  await g.look(foe.x, foe.z); p = await g.at(foe.x, foe.z, 1); await page.mouse.click(p.x, p.y); await g.frames();
  expect(await g.game((s) => s.selected.length === 0), 'enemy structures under fog cannot be selected'); await g.shot('fog');
  await page.keyboard.press('h');

  const leak = await g.game((s) => { const n = document.querySelectorAll('.row').length; s.onEvents([{ type: 'alert', owner: 1, kind: 'base_attacked', x: 80, z: 20 }]); return [n, document.querySelectorAll('.row').length, s.lastAlert?.x === 80]; });
  expect(leak[0] === leak[1] && !leak[2], 'enemy alerts stay private');

  // Pause, speed, save, reload, load.
  await page.keyboard.press('p'); await g.frames(3);
  const t0 = await g.game((s) => s.world.tick); await g.frames(6);
  expect(await g.game((s, t) => s.world.tick === t, t0), 'P pauses'); await page.keyboard.press('p');
  await page.keyboard.press('+'); expect(await g.game((s) => s.speed === 1.5), 'speed changes');
  await page.keyboard.press('Escape'); if (await g.game((s) => s.mode.type === 'select') && !(await page.locator('.menus.on').count())) await page.keyboard.press('Escape');
  await g.click('Save game'); await page.locator('.save-new input').fill('Check'); await page.locator('.save-new button').click(); await page.locator('.save', { hasText: 'Check' }).waitFor();
  const before = await g.game((s) => s.sim.save());
  await g.open(); await g.click('Load game'); await page.locator('.save', { hasText: 'Check' }).getByRole('button', { name: 'Load' }).click(); await g.frames();
  // Replay the state from before the reload to the same tick: both games must match exactly.
  const same = await g.game((s, json) => {
    const ref = s.sim.constructor.load(json), from = ref.world.tick;
    while (ref.world.tick < s.world.tick) ref.tick();
    const plain = (sim) => JSON.stringify({ ...JSON.parse(sim.save()), savedAt: '' });
    return { ok: plain(ref) === plain(s.sim), from, to: s.world.tick };
  }, before);
  expect(same.ok && same.from > 1000, `a reload continues the identical match ${JSON.stringify(same)}`);
};

const endings = async (g) => {
  const { page, expect } = g;
  await g.open(); await g.click('Campaign'); await g.click('Start mission'); await g.frames();
  await g.game((s) => { for (const b of s.world.state.buildings.values()) if (b.owner === 1) b.hp = 0; }); await g.skip(2);
  await page.locator('.dialog.victory').waitFor({ timeout: 15000 }); await g.shot('victory');
  expect((await page.evaluate(() => localStorage.getItem('virusfront.progress.v1'))).includes('initial_infection'), 'winning records the mission');
  await g.click('Play again'); await g.frames();
  expect(await g.game((s) => s.world.tick < 100 && s.world.state.mode.outcome === 'playing'), 'play again starts over');
  await g.game((s) => { for (const e of [...s.world.state.buildings.values(), ...s.world.state.units.values()]) if (e.owner === 0) e.hp = 0; }); await g.skip(2);
  await page.locator('.dialog.defeat').waitFor({ timeout: 15000 }); await g.shot('defeat');
  await g.click('Main menu'); await g.click('Survival'); await g.click('Start'); await g.skip(151);
  expect(await g.game((s) => s.world.state.mode.wave === 1), 'survival sends its first wave');
  await page.keyboard.press('Escape'); await g.click('Quit to main menu'); await g.click('Quit'); await g.click('Campaign');
  expect(/Completed/.test(await page.locator('.dialog').textContent()), 'the briefing remembers the win');
};

const window_ = async (g) => {
  const { page, expect } = g;
  await g.open(); await g.click('Skirmish'); await g.shot('skirmish'); await page.getByRole('radio', { name: /Phantom/ }).click(); await page.getByRole('radio', { name: /Cache Corridor/ }).click(); await g.click('Start'); await g.frames();
  expect(await g.game((s) => s.world.map.id === 'cache_corridor' && s.world.state.players[1].faction === 'phantom'), 'skirmish options apply');
  for (const [w, h] of [[1920, 1080], [900, 600], [1280, 720]]) {
    await page.setViewportSize({ width: w, height: h }); await g.game((s) => s.headquarters()); await g.frames(8);
    const r = await page.evaluate(() => {
      const c = document.querySelector('#view canvas'), box = (q) => { const b = document.querySelector(q).getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; };
      return { c: [c.clientWidth, c.clientHeight], ratio: c.width / c.height, parts: { res: box('.resources'), sys: box('.system'), map: box('.map-box'), info: box('.info'), card: box('.card') } };
    });
    expect(r.c[0] === w && r.c[1] === h && Math.abs(r.ratio - w / h) < 0.02, `canvas follows ${w}x${h}`);
    const parts = Object.entries(r.parts);
    for (const [k, b] of parts) expect(b[0] >= 0 && b[1] >= 0 && b[2] <= w + 0.5 && b[3] <= h + 0.5, `${k} on screen at ${w}x${h}: ${b.map(Math.round)}`);
    for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) { const [a, b] = [parts[i][1], parts[j][1]]; expect(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1], `${parts[i][0]} and ${parts[j][0]} overlap at ${w}x${h}`); }
    await g.shot(`size-${w}`);
  }
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape').catch(() => {});
  if (!(await page.locator('.menus.on').count())) { await page.keyboard.press('Escape'); }
  await g.click('Settings'); await g.shot('settings');
  const tick = await g.game((s) => s.world.tick);
  await page.getByRole('radio', { name: /Medium/ }).click(); await g.frames(2);
  expect(await g.game((s, t) => s.view.stage.quality === 'medium' && s.world.tick >= t, tick), 'graphics change mid-match keeps the game');
  await page.locator('input[type=range]').first().fill('0.3');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('virusfront.settings.v1')).volumes.master === 0.3), 'settings persist');
};

const battle = async (g) => {
  const { page, expect } = g;
  await g.open(); await g.click('Skirmish'); await g.click('Start'); await g.frames();
  await g.game((s) => {
    const w = s.world, own = ['spam_blocker', 'firewall_trooper', 'umbrella_interceptor', 'packet_sniffer', 'sandbox_unit', 'quarantine_drone', 'ddos_sinkhole', 'rootkit_hunter'], foe = ['worm_runner', 'infection_brood', 'malware_spore', 'encryptor', 'cipher_siege', 'rootkit_stalker', 'zero_titan', 'zero_hydra'];
    for (let i = 0; i < 200; i++) { const mine = i % 2 === 0, k = i >> 1; const u = w.spawnUnit((mine ? own : foe)[k % 8], mine ? 0 : 1, (mine ? 38 : 58) + (k % 5) * 1.6 * (mine ? -1 : 1), 32 + Math.floor(k / 5) * 1.5); u.orders = [{ type: 'attack_move', x: 48, z: 48 }]; }
    s.lookAt(48, 47); s.view.stage.span = 24;
  });
  await g.skip(6); await g.frames(4);
  // Script time only: this machine has no GPU, so drawing time would say nothing about a player's.
  const t = await g.game((s) => {
    const cost = [];
    for (let i = 0; i < 40; i++) { const gl = s.view.stage.renderer, real = s.view.stage.render; s.view.stage.render = () => {}; const a = performance.now(); s.frame(1 / 60); cost.push(performance.now() - a); s.view.stage.render = real; void gl; }
    cost.sort((a, b) => a - b);
    return { median: cost[20], p95: cost[38], units: s.world.state.units.size, calls: s.view.stage.renderer.info.render.calls, tris: s.view.stage.renderer.info.render.triangles };
  });
  console.log(`battle: ${t.units} units, frame script median ${t.median.toFixed(1)} ms, p95 ${t.p95.toFixed(1)} ms, ${t.calls} draw calls, ${(t.tris / 1e6).toFixed(2)}M triangles`);
  expect(t.p95 < 16, `200-unit frame stays under 16 ms of script (p95 ${t.p95.toFixed(1)})`);
  await g.shot('battle');
};

const heavy = { quality: 'medium', size: { width: 1440, height: 860 } };
await Promise.all([scenario('controls', controls), scenario('endings', endings), scenario('window', window_), scenario('battle', battle, process.env.SHOTS ? heavy : {})]);
await browser.close(); await server?.close();
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
