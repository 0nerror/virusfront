/**
 * Plays the game in Chromium with real mouse and keyboard input and checks what happened.
 *   node tools/play-check.mjs [screenshot folder]
 * Uses its own dev server, or BASE=http://host/path/ to test a build that is already being served.
 * ONLY=controls,lessons-move,lessons-build,lessons-fight,lessons-resume,memory,takeover,zeroday,endings,window,battle picks scenarios. Set CHROMIUM to a browser binary if the default is not present, SHOTS=1 for full-quality screenshots.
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
  await g.click('Campaign'); await page.getByRole('radio', { name: /Skip training/ }).click(); await g.click('Start mission'); await g.frames();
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
  await g.open(); await g.click('Campaign'); await page.getByRole('radio', { name: /Skip training/ }).click(); await g.click('Start mission'); await g.frames();
  await g.game((s) => { for (const b of s.world.state.buildings.values()) if (b.owner === 1) b.hp = 0; }); await g.skip(2);
  await page.locator('.dialog.victory').waitFor({ timeout: 15000 }); await g.shot('victory');
  expect((await page.evaluate(() => localStorage.getItem('virusfront.progress.v1'))).includes('initial_infection'), 'winning records the mission');
  expect(await page.getByRole('button', { name: 'Next mission' }).count() === 1, 'victory offers the next mission');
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

/** Follows the guided training the way a newcomer would: real mouse and keys, doing only what the coach asks. Three parts run side by side. */
const trainee = async (g, from) => {
  const { page, expect } = g, coach = page.locator('.coach');
  await g.open(); await g.click('Campaign'); if (!from) await g.shot('briefing');
  expect(await page.getByRole('radio', { name: /Teach me/ }).getAttribute('aria-checked') === 'true', 'training is on for a first game');
  await g.click('Start mission'); await g.frames(3);
  for (let i = 0; i < from; i++) { await coach.getByRole('button', { name: 'Skip step' }).click(); await g.frames(); }
  const step = () => page.locator('.coach h2').textContent(), seen = [];
  const reach = async (title) => { await page.waitForFunction((t) => document.querySelector('.coach h2')?.textContent === t && !document.querySelector('.coach.done'), title, { timeout: 15000 }).catch(() => {}); const now = await step(); seen.push(now); expect(now === title, `training reaches "${title}" (at "${now}")`); if (now !== title) throw new Error('stuck'); await g.frames(2); await g.shot(`train-${String(from + seen.length).padStart(2, '0')}`); };
  const says = async (re) => { await page.waitForFunction((r) => new RegExp(r).test(document.querySelector('.coach > p').textContent), re.source, { timeout: 6000 }).catch(() => {}); const t = await page.locator('.coach > p').first().textContent(); expect(re.test(t), `coach says ${re} (said "${t}")`); };
  const units = (worker) => g.game((s, w) => [...s.world.state.units.values()].filter((u) => u.owner === 0 && (u.def === 'data_miner') === w).map((u) => ({ id: u.id, x: u.x, z: u.z })), worker);
  /** Drags a box around units, clear of the panels. */
  const box = async (list) => { const p = []; for (const u of list) p.push(await g.at(u.x, u.z, 0.4)); const X = p.map((q) => q.x), Y = p.map((q) => q.y); await page.mouse.move(Math.max(300, Math.min(...X) - 25), Math.max(60, Math.min(...Y) - 25)); await page.mouse.down(); await page.mouse.move(Math.max(...X) + 25, Math.max(...Y) + 25, { steps: 4 }); await page.mouse.up(); await g.frames(); };
  const click = async (x, z, h = 0, o = {}) => { const p = await g.at(x, z, h); await page.mouse.move(p.x, p.y); await g.frames(); await page.mouse.click(p.x, p.y, o); await g.frames(); };
  const right = { button: 'right' };
  const core = await g.game((s) => { const c = s.world.cores(0)[0]; return { x: c.x, z: c.z }; });
  return { page, expect, coach, reach, says, units, box, click, right, core };
};
const lessonsMove = async (g) => {
  const { page, expect, reach, units, box, click, right, core } = await trainee(g, 0);
  await reach('Look around');
  await page.keyboard.down('ArrowRight'); await page.waitForFunction(() => document.querySelector('.coach.done'), null, { timeout: 15000 }); await page.keyboard.up('ArrowRight');
  await reach('Zoom'); await page.mouse.move(700, 300); for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, 100); await g.frames(); }
  await reach('Find your base'); await page.keyboard.press('h');
  await reach('Select one unit');
  // Stop the clock so that the click lands on the miner that was measured.
  await page.keyboard.press('p'); await g.frames(3);
  let u = (await units(true)); await click(u[0].x, u[0].z, 0.4);
  await reach('Select several units'); await box(await units(true));
  await page.keyboard.press('p');
  await reach('Move'); await click(core.x + 6, core.z - 5, 0, right);
  await reach('Mine CPU');
  const node = await g.game((s) => { const c = s.world.cores(0)[0], n = [...s.world.state.nodes.values()].filter((k) => k.def === 'processor_node').sort((a, b) => Math.hypot(a.x - c.x, a.z - c.z) - Math.hypot(b.x - c.x, b.z - c.z)); return n.map((k) => ({ x: k.x, z: k.z })).slice(0, 6); });
  expect((await g.game((s) => s.guide.length)) >= 4, 'nodes are marked');
  for (const n of node) { const p = await g.at(n.x, n.z, 0.4); if (p.x > 320 && p.y > 80 && p.y < 440) { await click(n.x, n.z, 0.4, right); break; } }
  await reach('Train a unit');
};
const lessonsBuild = async (g) => {
  const { page, expect, reach, says, units, click, core } = await trainee(g, 7);
  let u;
  await reach('Train a unit'); await click(core.x, core.z, 1); await says(/press Q/); await g.frames(8);
  expect(await page.locator('.cmd.guide').getAttribute('aria-label') === 'Data Miner', 'the right button glows');
  await page.keyboard.press('q');
  const place = async (label, x, z) => {
    await g.skip(20); await page.keyboard.press('Escape'); if (await page.locator('.menus.on').count()) await page.keyboard.press('Escape');
    await page.keyboard.press('p'); await g.frames(3); u = await units(true);
    let ok = false;
    for (const m of u) { await click(m.x, m.z, 0.4); if (await g.game((s) => s.units().length === 1)) { ok = true; break; } }
    expect(ok, 'a miner can be clicked'); await page.keyboard.press('p');
    await says(/Press B/); await page.keyboard.press('b'); await says(new RegExp(`Click ${label}`)); await g.frames(8);
    await page.locator('.cmd.guide').click(); await says(/Green means it fits/); await click(x, z); await says(/walking to the site|building it/); await g.skip(6); await g.frames(8); await says(/is building it/); await g.skip(45);
  };
  await reach('Build a Packet Factory'); await place('Packet Factory', core.x + 8, core.z + 2);
  await reach('Build a Network Relay'); await place('Network Relay', core.x + 6, core.z - 6);
  await reach('Train three fighters');
};
const lessonsFight = async (g) => {
  const { page, expect, coach, reach, says, units, box, click, right, core } = await trainee(g, 10);
  let u;
  await g.game((s) => { const w = s.world, c = w.cores(0)[0]; w.addBuilding('packet_factory', 0, c.cx + 6, c.cz + 2, true); w.addBuilding('network_relay', 0, c.cx + 7, c.cz - 4, true); w.navDirty = true; s.player.cpu = 600; }); await g.skip(1);
  await reach('Train three fighters'); await says(/press G/); await page.keyboard.press('g'); await says(/three times/);
  for (let i = 0; i < 4; i++) { await page.keyboard.press('q'); await g.skip(16); } await g.skip(10);
  await reach('Make a group'); const army = await units(false); await g.look(army[0].x, army[0].z); await box(army); await says(/Hold Alt/); await page.keyboard.press('Alt+Digit1'); await says(/Press 1/); await page.keyboard.press('1');
  await reach('Attack a target'); await g.frames(12); await says(/corrupted relay/);
  const t = await g.game((s) => s.guide[0]); await g.look(t.x, t.z); await click(t.x, t.z, 0.5, right); await g.skip(40);
  await reach('Fight off an attack'); await says(/Press A/); await page.keyboard.press('a'); await says(/left-click the ground/); await g.look(core.x + 8, core.z); await click(core.x + 11, core.z); await g.skip(60);
  await reach('Repair the damage'); await page.keyboard.press('p'); await g.frames(3); u = await units(true);
  for (const m of u) { await g.look(m.x, m.z); await click(m.x, m.z, 0.4); if (await g.game((s) => s.units().length === 1)) break; }
  await page.keyboard.press('p'); await says(/Right-click the damaged/); const hurt = await g.game((s) => s.guide[0]); await g.look(hurt.x, hurt.z); await click(hurt.x, hurt.z, 0.6, right);
  await reach('You are ready'); await coach.getByRole('button', { name: 'Start the mission' }).click(); await g.frames(10);
  expect(!(await coach.isVisible()) && await page.locator('.goals').isVisible(), 'the coach leaves and objectives appear');
  expect(await g.game((s) => s.world.state.mode.flags.training === 0 && s.world.cores(0).length === 1), 'the mission begins');
  await g.shot('train-end');
};
const lessonsResume = async (g) => {
  const { page, expect, coach, reach } = await trainee(g, 0);
  // Declining, skipping and resuming.
  await page.keyboard.press('Escape'); if (!(await page.locator('.menus.on').count())) await page.keyboard.press('Escape');
  await g.click('Restart'); await g.click('Restart'); await reach('Look around');
  await coach.getByRole('button', { name: 'Skip step' }).click(); await reach('Zoom');
  await page.keyboard.press('Escape'); await g.click('Save game'); await page.locator('.save-new input').fill('Lesson'); await page.locator('.save-new button').click(); await page.locator('.save', { hasText: 'Lesson' }).waitFor();
  await g.open(); await g.click('Load game'); await page.locator('.save', { hasText: 'Lesson' }).getByRole('button', { name: 'Load' }).click(); await reach('Zoom');
  await coach.getByRole('button', { name: 'End training' }).click(); await g.frames(10); expect(!(await coach.isVisible()), 'training can be ended early');
};

const memory = async (g) => {
  const { page, expect } = g;
  await g.open(); await g.click('Campaign'); await page.getByRole('radio', { name: /Memory Wars/ }).click(); await g.shot('memory-briefing');
  expect(/heap/.test(await page.locator('.briefing').textContent()) && !(await page.getByRole('radio', { name: /Teach me/ }).count()), 'the second mission has its own briefing');
  await page.getByRole('radio', { name: /Easy/ }).click(); await g.click('Start mission'); await g.frames(10);
  expect(await g.game((s) => s.world.map.id === 'heap_exchange' && s.world.state.mode.mission === 'memory_wars' && s.world.state.ai[0].difficulty === 'easy'), 'Memory Wars starts');
  expect(await page.locator('.clock .status').textContent() === 'Memory Wars' && await page.locator('.sectors button').count() === 3, 'sector display'); await g.shot('memory-start');
  // March the starting squad into the west sector with real orders.
  await page.keyboard.press('p'); await g.game((s) => s.select([...s.world.state.units.values()].filter((u) => u.owner === 0 && u.def !== 'data_miner').map((u) => u.id)));
  await page.locator('.sectors button').first().click(); await g.frames(3); await page.keyboard.press('a'); let p = await g.at(24, 24); await page.mouse.click(p.x, p.y); await page.keyboard.press('p');
  await g.skip(45); await g.frames(10); await g.shot('memory-sector');
  expect(await g.game((s) => s.world.state.mode.flags.owner0 === 0) && await page.locator('.sectors button.ours').count() === 1, 'the squad captures the west sector');
  expect(/West sector captured/.test(await page.locator('.log').textContent()), 'the log reports it');
  await g.game((s) => { const w = s.world; for (const [d, x, z] of [['firewall_trooper', 46, 46], ['spam_blocker', 47, 44]]) w.spawnUnit(d, 0, x, z); for (const x of [64, 68]) w.spawnUnit('rootkit_stalker', 1, x, 69).tag = 'x'; }); await g.skip(14); await g.frames(12);
  expect(await page.locator('.sectors .ours').count() === 2 && await page.locator('.sectors .theirs').count() === 1 && await g.game((s) => s.world.state.mode.flags.restore > 0), 'two sectors restore the heap, one is lost');
  await g.look(44, 44); await g.frames(8); await g.shot('memory-center');
  { const c = await g.game((s) => { const k = s.world.cores(1)[0]; s.world.spawnUnit('packet_sniffer', 0, k.x - 6, k.z).hp = 1e6; return { x: k.x, z: k.z }; }); await g.skip(2); await g.look(c.x, c.z); p = await g.at(c.x, c.z, 1); await page.mouse.click(p.x, p.y); await g.frames(10); expect(/Masked/.test(await page.locator('.info').textContent()), 'the Gateway explains that it is masked'); await g.look(44, 44); }
  await g.game((s) => { s.world.state.mode.flags.restore = 99.9; }); await g.skip(3); await g.frames(10); await g.shot('memory-restored');
  await g.game((s) => { const w = s.world; w.state.players[0].stats.dataMined = 60; w.spawnUnit('packet_sniffer', 0, 20, 60); }); await g.skip(1); await g.frames(8);
  expect(await g.game((s) => s.guide.length === 1), 'the gateway is marked');
  await g.game((s) => { for (const c of s.world.cores(1)) c.hp = 0; }); await g.skip(2); await page.locator('.dialog.victory').waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: 'Next mission' }).click(); await g.frames();
  expect(/Lockdown/.test(await page.locator('.briefing').textContent()), 'the next mission is Hostile Takeover');
};

const takeover = async (g) => {
  const { page, expect } = g, info = () => page.locator('.info').textContent();
  await g.open(); await g.click('Campaign'); await page.getByRole('radio', { name: /Hostile Takeover/ }).click(); await g.shot('takeover-briefing');
  await page.getByRole('radio', { name: /Easy/ }).click(); await g.click('Start mission'); await g.frames(10);
  expect(await g.game((s) => s.world.map.id === 'vault_district' && s.world.state.mode.mission === 'hostile_takeover'), 'Hostile Takeover starts');
  expect(await g.game((s) => { const u = [...s.world.state.units.values()].find((k) => k.owner === 0); return Math.hypot(u.x - s.view.stage.target.x, u.z - s.view.stage.target.z) < 12; }), 'the camera starts on the squad');
  expect(await page.locator('.sites .sealed').count() === 5 && !(await page.locator('.ransom').isVisible()), 'five sealed installations and no demand yet'); await g.shot('takeover-start');
  // A sealed structure explains itself, and a right click sends the squad to it.
  await page.keyboard.press('p');
  const relay = await g.game((s) => { const w = s.world; for (const u of [...w.state.units.values()]) if (u.owner === 2 && u.x < 32 && u.z > 60) w.state.units.delete(u.id); w.state.zones.push({ id: w.newId(), type: 'scan', owner: 0, x: 22, z: 78, r: 12, until: w.tick + 1200, pool: 0 }); w.refreshFog(); const b = w.ownedBuildings(2, 'network_relay')[0]; return { x: b.x, z: b.z, id: b.id }; });
  await g.look(relay.x, relay.z); let p = await g.at(relay.x, relay.z, 0.8); await page.mouse.click(p.x, p.y); await g.frames(10); await g.shot('takeover-sealed');
  expect(/Sealed\. Clear the guards/.test(await info()) && !(await page.locator('.card.on').count()), 'a sealed structure explains itself and offers no commands');
  await g.game((s) => s.select([...s.world.state.units.values()].filter((u) => u.owner === 0).map((u) => u.id)));
  await page.mouse.click(p.x, p.y, { button: 'right' }); await page.keyboard.press('p'); await g.skip(9); await g.frames(8); await g.shot('takeover-breaking');
  await g.skip(9); await g.frames(10);
  expect(await g.game((s, id) => s.world.state.buildings.get(id).owner === 0, relay.id), 'standing beside it breaks the seal');
  expect(/Network Relay recovered/.test(await page.locator('.log').textContent()), 'the log reports it');
  const kernel = await g.game((s) => { const b = s.world.ownedBuildings(2, 'command_kernel')[0]; return b ? { x: b.x, z: b.z } : null; });
  if (kernel) { await g.look(kernel.x, kernel.z); p = await g.at(kernel.x, kernel.z, 1); await page.mouse.click(p.x, p.y, { button: 'right' }); await g.skip(22); await g.frames(10); }
  expect(await g.game((s) => s.world.cores(0).length === 1 && [...s.world.state.units.values()].filter((u) => u.owner === 0 && u.def === 'data_miner').length === 6), 'the kernel and its miners are back');
  // The demand: a clock, and a button that says why it cannot be pressed.
  await g.game((s) => { s.player.cpu = 0; }); await g.frames(12); const pay = page.locator('.ransom button');
  expect(await page.locator('.ransom').isVisible() && await page.locator('.sites .next').count() === 1, 'the next deletion is announced');
  expect(await pay.getAttribute('aria-disabled') === 'true' && /more CPU/.test(await pay.getAttribute('title')), 'the ransom button explains what is missing');
  await page.keyboard.press('p'); await g.game((s) => { s.player.cpu = 900; }); await g.frames(12); await g.shot('takeover-ransom');
  const due = await g.game((s) => s.world.state.mode.flags.deadline); await pay.click(); await g.frames(8);
  expect(await g.game((s, d) => s.world.state.mode.flags.deadline - d === 1800 && s.player.cpu === 650, due) && /400 CPU/.test(await pay.textContent()), 'paying buys 90 seconds and raises the price');
  await page.keyboard.press('p');
  await g.game((s) => { s.world.state.mode.flags.deadline = s.world.tick + 5; }); await g.skip(1); await g.frames(10); await g.shot('takeover-deleted');
  expect(await page.locator('.sites .gone').count() === 1, 'an installation is deleted');
  // Lockdown takes back what it has locked.
  await g.game((s) => { const w = s.world, b = w.ownedBuildings(0, 'network_relay')[0]; for (const u of w.state.units.values()) if (u.owner === 0 && u.def !== 'data_miner') { u.x = 40; u.z = 88; u.orders = []; u.homeX = 40; u.homeZ = 88; } b.lockedUntil = w.tick + 400; for (let i = 0; i < 2; i++) { const e = w.spawnUnit('ransom_drone', 1, b.x + 2, b.z + i); e.tag = 'x'; e.hp = e.maxHp = 1e6; } }); await g.look(relay.x, relay.z); await g.skip(3); await g.frames(10); await g.shot('takeover-seized');
  expect(/is being taken over/.test(await page.locator('.log').textContent()), 'a takeover is announced while it can still be stopped');
  await g.skip(6); await g.frames(8); expect(await g.game((s, id) => s.world.state.buildings.get(id)?.owner === 2, relay.id), 'an unguarded locked structure is taken over');
  // Three fragments turn the key around.
  await g.game((s) => { const w = s.world; for (const u of [...w.state.units.values()]) if (u.owner === 2) w.state.units.delete(u.id); for (const b of w.ownedBuildings(2, 'firewall_array')) w.removeBuilding(b); for (const d of ['memory_extractor', 'security_operations_center', 'sandbox_facility', 'packet_factory']) { const b = w.ownedBuildings(2, d)[0]; if (b) for (let i = 0; i < 2; i++) { const u = w.spawnUnit('patch_bot', 0, b.x + b.size / 2 + 1, b.z + i); u.orders = [{ type: 'hold' }]; } } }); await g.skip(6); await g.frames(10);
  expect(await page.locator('.sites .ours').count() === 3 && !(await page.locator('.ransom button').isVisible()) && /Lockdown locked out/.test(await page.locator('.ransom').textContent()), 'three fragments end the demand and show the lockout');
  const vault = await g.game((s) => { const b = s.world.cores(1)[0]; return { x: b.x, z: b.z, locked: b.lockedUntil > s.world.tick }; }); expect(vault.locked, 'Lockdown is locked out');
  await g.look(vault.x, vault.z); await g.frames(6); await g.shot('takeover-vault');
  await g.game((s) => { s.world.state.players[1].cpu = 0; for (const b of s.world.cores(1)) b.hp = 0; });
  await g.skip(2); await page.locator('.dialog.victory').waitFor({ timeout: 15000 });
  expect(/dated tomorrow/.test(await page.locator('.epilogue').textContent()), 'the victory screen carries the story on');
  await page.getByRole('button', { name: 'Next mission' }).click(); await g.frames();
  expect(/imagine attacks/.test(await page.locator('.briefing').textContent()), 'the next mission is Zero Day');
};

const zeroday = async (g) => {
  const { page, expect } = g, types = page.locator('.types > div');
  await g.open(); await g.click('Campaign'); await page.getByRole('radio', { name: /Zero Day/ }).click(); await g.shot('zeroday-briefing');
  await page.getByRole('radio', { name: /Easy/ }).click(); await g.click('Start mission'); await g.frames(10);
  expect(await g.game((s) => s.world.map.id === 'origin_chamber' && s.world.state.mode.mission === 'zero_day'), 'Zero Day starts');
  expect(await types.count() === 4 && /Firewall Trooper/.test(await types.nth(1).getAttribute('title')) && !(await page.locator('.goals .meter').isVisible()), 'four kinds of damage, each naming its units'); await g.shot('zeroday-start');
  // The squad fights with real orders, and what it uses becomes known.
  await g.game((s) => { const w = s.world; w.state.ai.length = 0; w.state.mode.flags.echoAt = 1e9; s.select([...w.state.units.values()].filter((u) => u.owner === 0 && u.def !== 'data_miner').map((u) => u.id)); for (let i = 0; i < 4; i++) { const u = w.spawnUnit('zero_hydra', 1, 41 + i, 48); u.tag = 'x'; u.orders = [{ type: 'hold' }]; } s.lookAt(40, 48); });
  await g.frames(3); await page.keyboard.press('a'); let p = await g.at(41, 48); await page.mouse.click(p.x, p.y); await g.skip(16); await g.frames(12); await g.shot('zeroday-fight');
  expect(await g.game((s) => s.world.state.mode.flags.samples > 0) && /\([1-9]\d*\/50\)/.test(await page.locator('.goals li').first().textContent()), 'kills give samples');
  expect(await g.game((s) => ['packet', 'arc', 'pierce'].some((k) => s.world.state.mode.flags[`learn_${k}`] > 0.005)) && (await types.allTextContents()).some((t) => /[1-9]\d*%/.test(t)), 'it has learned something from the fight');
  await g.game((s) => { s.world.state.mode.flags.learn_arc = 0.3; }); await g.frames(12); expect(await page.locator('.types .theirs').count() >= 1, 'well-known damage is highlighted');
  // The patch, and a kernel that is locked while it compiles.
  await g.game((s) => { s.world.state.mode.flags.samples = 50; }); await g.skip(4); await g.game((s) => { s.world.state.mode.flags.echoAt = 1e9; }); await g.frames(12);
  expect(/Compiling patch/.test(await page.locator('.goals .meter').textContent()), 'the patch compiles');
  await g.game((s) => { const c = s.world.cores(0)[0]; c.lockedUntil = s.world.tick + 60; }); await g.skip(1); await g.frames(12); expect(/kernel locked/.test(await page.locator('.goals .meter').textContent()), 'a locked kernel stops it'); await g.shot('zeroday-patch');
  const nexus = await g.game((s) => { const c = s.world.cores(1)[0], u = s.world.spawnUnit('packet_sniffer', 0, c.x - 9, c.z); u.hp = u.maxHp = 1e6; u.tag = 'x'; return { x: c.x, z: c.z }; });
  await g.skip(1); await g.look(nexus.x, nexus.z); p = await g.at(nexus.x, nexus.z, 1); await page.mouse.click(p.x, p.y); await g.frames(10);
  expect(/until the patch is applied/.test(await page.locator('.info').textContent()), 'the Nexus explains why it cannot be harmed');
  await g.game((s) => { s.world.state.mode.flags.patch = 100; }); await g.skip(1); await g.frames(10);
  expect(/no immunity yet/.test(await page.locator('.knows').textContent()) && await g.game((s) => s.guide.length === 1), 'the patch opens the Nexus and marks it');
  await g.game((s) => { const w = s.world, c = w.cores(1)[0]; for (const b of w.ownedBuildings(1)) if (b !== c) b.lockedUntil = 1e9; c.hp = c.maxHp * 0.67; for (let i = 0; i < 6; i++) { const u = w.spawnUnit('rootkit_hunter', 0, c.x - 8, c.z - 3 + i); u.hp = u.maxHp = 1e6; u.tag = 'x'; u.orders = [{ type: 'attack', target: c.id }]; } }); await g.skip(6); await g.frames(12); await g.shot('zeroday-rewrite');
  expect(await page.locator('.types .shut').count() === 1 && /immune to pierce/.test(await page.locator('.log').textContent()), 'the Nexus rewrites itself and says so');
  await g.game((s) => { s.world.state.players[1].cpu = 0; for (const b of s.world.cores(1)) b.hp = 0; }); await g.skip(2); await page.locator('.dialog.victory').waitFor({ timeout: 15000 }); await g.shot('zeroday-victory');
  expect(/campaign is complete/.test(await page.locator('.dialog.victory').textContent()) && /question mark/.test(await page.locator('.epilogue').textContent()), 'the campaign ends');
  expect(!(await page.getByRole('button', { name: 'Next mission' }).count()), 'no next mission after the last one');
};

const heavy = { quality: 'medium', size: { width: 1440, height: 860 } };
// Two batches: software rendering makes every open page compete for the processor.
await Promise.all([scenario('controls', controls), scenario('lessons-move', lessonsMove), scenario('lessons-build', lessonsBuild), scenario('lessons-fight', lessonsFight)]);
await Promise.all([scenario('lessons-resume', lessonsResume), scenario('memory', memory), scenario('takeover', takeover), scenario('zeroday', zeroday), scenario('endings', endings), scenario('window', window_)]);
await scenario('battle', battle, process.env.SHOTS ? heavy : {});
await browser.close(); await server?.close();
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
