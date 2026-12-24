/**
 * Renders the real audio code offline in Chromium and measures it.
 *   node tools/audio-check.mjs [preview.wav]
 * Set CHROMIUM to a browser binary if the default is not present.
 */
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const exe = process.env.CHROMIUM ?? ['/opt/pw-browsers/chromium', '/usr/bin/chromium', '/usr/bin/google-chrome'].find((p) => existsSync(p));
const server = await createServer({ logLevel: 'error', server: { port: 0 }, appType: 'custom' });
await server.listen();
const browser = await chromium.launch({ executablePath: exe, args: ['--autoplay-policy=document-user-activation-required'] });
let failed = 0;
const expect = (ok, text) => { if (!ok) { failed++; console.error(`FAIL ${text}`); } };
try {
  const base = `http://localhost:${server.httpServer.address().port}`;
  const open = async () => {
    const page = await browser.newPage();
    await page.route(`${base}/check.html`, (r) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><button>start</button><script>window.before = new AudioContext().state</script>' }));
    await page.goto(`${base}/check.html`);
    return page;
  };

  // Independent sections render side by side, one page each.
  const checkCues = async () => {
  const page = await open();
  const cues = await page.evaluate(async () => {
    const { Mixer } = await import('/src/audio/mixer.ts'), { CUES, Sfx } = await import('/src/audio/sfx.ts');
    const out = [];
    for (const id of Object.keys(CUES)) {
      const ctx = new OfflineAudioContext(2, 44100 * 4, 44100), sfx = new Sfx(new Mixer(ctx));
      sfx.play(id, undefined, 0.3);
      const d = (await ctx.startRendering()).getChannelData(0);
      let peak = 0, sum = 0, last = 0, cross = 0;
      for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); peak = Math.max(peak, a); sum += d[i] * d[i]; if (a > 0.004) last = i; if (i && d[i] * d[i - 1] < 0 && a > 0.002) cross++; }
      out.push({ id, peak: +peak.toFixed(3), energy: +Math.sqrt(sum / 44100).toFixed(3), length: +(last / 44100 - 0.3).toFixed(2), crossings: Math.round(cross / Math.max(0.05, last / 44100 - 0.3)) });
    }
    return out;
  });
  console.table(cues);
  for (const c of cues) { expect(c.peak > 0.02 && c.peak <= 1, `${c.id} peak ${c.peak}`); expect(c.length > 0.01 && c.length < 4.5, `${c.id} length ${c.length}`); }
  const by = Object.fromEntries(cues.map((c) => [c.id, c]));
  expect(by.cannon.energy > by.burst.energy * 1.5, 'cannon outweighs burst');
  expect(by.death_building.energy > by.death_unit.energy * 1.5, 'a structure falling outweighs a unit');
  expect(by.click.peak < by.alert.peak, 'alerts stand above clicks');
  };

  const checkMix = async () => {
  const page = await open();
  const stress = await page.evaluate(async () => {
    const { AudioDirector } = await import('/src/audio/director.ts');
    const ctx = new OfflineAudioContext(2, 44100 * 10, 44100), d = new AudioDirector(ctx, 'virulence', { master: 1, effects: 1, music: 1, ambience: 1 });
    d.startAmbience(0); d.music.intensity = 1; d.music.start(0); d.music.schedule(10);
    const ids = ['cannon', 'death_building', 'hit_heavy', 'arc', 'rail', 'burst', 'death_unit'];
    let most = 0;
    for (let i = 0; i < 1200; i++) { d.sfx.play(ids[i % ids.length], { pan: Math.sin(i), distance: 0 }, i / 120); most = Math.max(most, d.sfx.voices); }
    const b = await ctx.startRendering();
    let peak = 0, over = 0;
    for (const c of [0, 1]) for (const v of b.getChannelData(c)) { peak = Math.max(peak, Math.abs(v)); if (Math.abs(v) >= 0.999) over++; }
    return { peak: +peak.toFixed(3), over, most };
  });
  console.log('Everything at once, all sliders at maximum:', stress);
  expect(stress.over === 0 && stress.peak < 1, 'mix never clips');
  expect(stress.most <= 36, 'voice cap holds');
  };

  const checkMusic = async () => {
  const page = await open();
  const music = await page.evaluate(async () => {
    const { AudioDirector } = await import('/src/audio/director.ts');
    const level = async (intensity, faction) => {
      const ctx = new OfflineAudioContext(2, 44100 * 24, 22050 * 2), d = new AudioDirector(ctx, faction);
      d.music.intensity = intensity; d.music.start(0); d.music.schedule(24);
      const x = (await ctx.startRendering()).getChannelData(0), rms = (a, b) => { let s = 0; for (let i = a * 44100; i < b * 44100; i++) s += x[i] * x[i]; return Math.sqrt(s / ((b - a) * 44100)); };
      let quietest = 1; for (let i = 1; i < 23; i++) quietest = Math.min(quietest, rms(i, i + 1));
      let hash = 0; for (let i = 0; i < x.length; i += 97) hash = (hash * 31 + Math.round(x[i] * 1000)) | 0;
      return { rms: +rms(1, 23).toFixed(4), quietest: +quietest.toFixed(4), hash };
    };
    return { calm: await level(0.08, 'system_defense'), contact: await level(0.5, 'system_defense'), battle: await level(1, 'system_defense'), battlePhantom: await level(1, 'phantom') };
  });
  console.log('Music:', music);
  expect(music.calm.quietest > 0.003, 'calm music never drops out');
  expect(music.contact.rms > music.calm.rms * 1.25 && music.battle.rms > music.contact.rms * 1.1, 'music grows with intensity');
  expect(music.battle.hash !== music.battlePhantom.hash, 'factions change the score');
  };

  // The live path. `before` is set by the page itself, because Playwright's evaluate counts as a user gesture.
  const checkUnlock = async () => {
  const page = await open();
  await page.evaluate(async () => {
    const { AudioDirector } = await import('/src/audio/director.ts');
    document.querySelector('button').onclick = async () => { window.d = await AudioDirector.unlock('virulence'); };
  });
  await page.click('button');
  await page.waitForFunction(() => window.d);
  const live = await page.evaluate(async () => { for (let i = 0; i < 8; i++) { window.d.update(0.1); await new Promise((r) => setTimeout(r, 100)); } return { before: window.before, after: window.d.ctx.state, time: window.d.ctx.currentTime }; });
  console.log('Unlock:', live);
  expect(live.before === 'suspended' && live.after === 'running' && live.time > 0.3, 'audio starts on a gesture');
  };

  const preview = async () => {
    const page = await open();
    const wav = await page.evaluate(async () => {
      const { AudioDirector } = await import('/src/audio/director.ts'), { Simulation } = await import('/src/sim/simulation.ts');
      // A staged fight run by the real simulation, scored by the real director.
      const sim = Simulation.create({ mode: 'skirmish', map: 'motherboard_basin', enemy: 'virulence', difficulty: 'easy', seed: 7 }), w = sim.world;
      w.state.ai.length = 0;
      w.addBuilding('firewall_array', 0, 20, 56, true); const nest = w.addBuilding('packet_factory', 1, 22, 38, true); nest.hp = 420; w.nav.rebuild();
      const mine = [], theirs = [], add = (l, d, o, x, z) => l.push(w.spawnUnit(d, o, x, z).id);
      for (let i = 0; i < 10; i++) add(mine, ['spam_blocker', 'firewall_trooper', 'rootkit_hunter', 'spam_blocker', 'sandbox_unit'][i % 5], 0, 14 + i, 57);
      add(mine, 'ddos_sinkhole', 0, 17, 59);
      for (let i = 0; i < 16; i++) add(theirs, i % 4 ? 'worm_runner' : 'infection_brood', 1, 16 + (i % 8), 32 + Math.floor(i / 8));
      const seconds = 48, rate = 32000, ctx = new OfflineAudioContext(2, seconds * rate, rate), d = new AudioDirector(ctx, 'virulence');
      d.startAmbience(0); d.music.start(0.1);
      const l = { player: 0, x: 19, z: 50, reach: 16, heard: () => true };
      for (let t = 1; t < seconds * 20; t++) ctx.suspend(t / 20).then(() => {
        if (t === 10 * 20) sim.issue(1, { type: 'attack_move', units: theirs, x: 19, z: 57 });
        if (t === 22 * 20) sim.issue(0, { type: 'attack_move', units: mine, x: 24, z: 42 });
        d.handle(sim.tick(), l); d.update(0.05); ctx.resume();
      });
      const b = await ctx.startRendering(), L = b.getChannelData(0), R = b.getChannelData(1), pcm = new Int16Array(L.length * 2);
      for (let i = 0; i < L.length; i++) { pcm[i * 2] = L[i] * 32767; pcm[i * 2 + 1] = R[i] * 32767; }
      const bytes = new Uint8Array(pcm.buffer); let s = '';
      for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
      return { rate, data: btoa(s), kills: w.state.players[0].stats.kills, razed: w.state.players[0].stats.buildingsRazed };
    });
    const pcm = Buffer.from(wav.data, 'base64'), h = Buffer.alloc(44);
    h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22);
    h.writeUInt32LE(wav.rate, 24); h.writeUInt32LE(wav.rate * 4, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
    await writeFile(process.argv[2], Buffer.concat([h, pcm]));
    console.log(`Wrote ${process.argv[2]} (${wav.kills} kills, ${wav.razed} structures razed)`);
  };
  await Promise.all([checkCues(), checkMix(), checkMusic(), ...(process.argv[2] ? [preview()] : [])]);
  await checkUnlock(); // real time, so it runs alone
} finally { await browser.close(); await server.close(); }
console.log(failed ? `${failed} audio checks failed` : 'All audio checks passed');
process.exitCode = failed ? 1 : 0;
