/** Every kit model on the real board, driven by the real simulation. Open /assets.html in development. */
import { BUILDING_IDS } from './data/buildings';
import { UNIT_IDS, UNITS } from './data/units';
import { Assets } from './render/assets';
import { GameView } from './render/view';
import { Simulation } from './sim/simulation';

const log = document.getElementById('log')!, q = new URLSearchParams(location.search), set = q.get('set') ?? 'units';
try {
  const assets = await Assets.load((d, t) => { log.textContent = `Loading ${d}/${t}`; });
  const sim = Simulation.create({ mode: 'skirmish', map: 'motherboard_basin', enemy: 'virulence', difficulty: 'easy', seed: 1 }), w = sim.world;
  w.state.ai.length = 0;
  const view = new GameView(document.getElementById('c') as HTMLCanvasElement, assets, w, 0, (q.get('quality') as 'high') ?? 'high');
  view.reveal = true;
  const ox = 14, oz = 44, ids: number[] = [];
  if (set === 'units') UNIT_IDS.forEach((id, i) => { const u = w.spawnUnit(id, i < 11 ? 0 : 1, ox + (i % 6) * 2.4, oz + Math.floor(i / 6) * 2.6); u.orders = [{ type: 'hold' }]; u.facing = (q.has('facing') ? +q.get('facing')! : 0.785); u.readyAt = 1e9; ids.push(u.id); });
  if (set === 'buildings') BUILDING_IDS.forEach((id, i) => { w.addBuilding(id, i > 0 && i < 5 ? 1 : 0, 70 + (i % 4) * 6 - 2, 40 + Math.floor(i / 4) * 6 - 2, true); });
  if (set === 'walk') { UNIT_IDS.forEach((id, i) => { const u = w.spawnUnit(id, 0, ox + (i % 6) * 2.2, 40 + Math.floor(i / 6) * 2); ids.push(u.id); u.orders = [{ type: 'move', x: u.x + 9, z: u.z + 9 }]; }); }
  view.stage.target.set(+(q.get('x') ?? ox + 6), 0, +(q.get('z') ?? oz + 4)); view.stage.span = +(q.get('span') ?? 14);
  const nothing = { selected: new Set(set === 'units' ? ids.slice(0, 3) : []), hover: 0, ghost: null, aim: null, guide: [], showBars: true };
  let last = performance.now(), acc = 0, frames = 0;
  const frame = (now: number): void => {
    const dt = Math.max(0, Math.min(0.1, (now - last) / 1000)); last = now; acc += dt;
    while (acc >= 0.05) { acc -= 0.05; view.beforeTick(); const ev = sim.tick(); view.afterTick(); view.handle(ev); }
    view.render(acc / 0.05, dt, nothing);
    const i = view.stage.renderer.info;
    log.textContent = `${assets.models.size} models, ${Object.keys(UNITS).length} unit types\n${i.render.calls} draw calls`;
    if (++frames === 12) document.body.dataset.ready = '1';
    requestAnimationFrame(frame);
  };
  addEventListener('resize', () => view.stage.resize());
  requestAnimationFrame(frame);
} catch (e) { log.textContent = String(e); document.body.dataset.error = String(e); }
