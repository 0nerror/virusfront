/** Plays AI-vs-AI matches without a renderer, for balance and regression checks.
 *  Usage: npm run sim -- [enemy|all] [difficulty] [matches] [map] */
import { TICK_RATE } from '../src/data/balance';
import { FACTION_IDS } from '../src/data/factions';
import type { FactionId } from '../src/data/types';
import { Simulation } from '../src/sim/simulation';
import type { Difficulty } from '../src/sim/state';

const [enemyArg = 'all', difficulty = 'normal', matches = '2', map = 'motherboard_basin'] = process.argv.slice(2);
const enemies = enemyArg === 'all' ? FACTION_IDS.filter((f) => f !== 'system_defense') : [enemyArg as FactionId];
for (const enemy of enemies) for (let seed = 1; seed <= +matches; seed++) {
  const sim = Simulation.create({ mode: 'skirmish', map, enemy, difficulty: difficulty as Difficulty, seed, player: { ai: difficulty as Difficulty } });
  const s = sim.world.state, t0 = performance.now();
  let peak = 0, worst = 0, deposits = 0, first = 0;
  while (s.mode.outcome === 'playing' && s.tick < 45 * 60 * TICK_RATE) {
    const a = performance.now();
    for (const e of sim.tick()) { if (e.type === 'deposit') deposits++; if (e.type === 'alert' && e.kind === 'base_attacked' && !first) first = s.tick; }
    worst = Math.max(worst, performance.now() - a);
    peak = Math.max(peak, s.units.size);
  }
  const ms = performance.now() - t0, min = (t: number): string => (t / TICK_RATE / 60).toFixed(1);
  const side = (i: number): string => { const x = s.players[i].stats; return `cpu ${x.cpuMined} data ${x.dataMined} built ${x.unitsBuilt} lost ${x.unitsLost} razed ${x.buildingsRazed}`; };
  console.log(`${enemy} ${difficulty} #${seed}: ${s.mode.outcome} at ${min(s.tick)}m, first base attack ${min(first)}m, peak ${peak} units, avg ${(ms / s.tick).toFixed(2)}ms worst ${worst.toFixed(1)}ms\n   SysDef: ${side(0)}\n   Enemy:  ${side(1)}`);
}
