import { TICK_RATE } from '../src/data/balance';
import type { FactionId } from '../src/data/types';
import { Simulation } from '../src/sim/simulation';
import type { SimEvent } from '../src/sim/state';

/** A skirmish with the enemy commander switched off, for testing rules in isolation. */
export function quiet(enemy: FactionId = 'virulence', seed = 7): Simulation {
  const sim = Simulation.create({ mode: 'skirmish', map: 'motherboard_basin', enemy, difficulty: 'easy', seed });
  sim.world.state.ai.length = 0;
  return sim;
}
export function run(sim: Simulation, seconds: number, until?: () => boolean): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = 0; i < seconds * TICK_RATE; i++) { out.push(...sim.tick()); if (until?.()) break; }
  return out;
}
export const mine = (sim: Simulation, def: string, owner = 0) => [...sim.world.state.units.values()].filter((u) => u.owner === owner && u.def === def);
export const core = (sim: Simulation, owner = 0) => sim.world.cores(owner)[0];
/** Open ground west of the plateau, away from both bases. */
export const FIELD = { x: 24, z: 56 };
export function give(sim: Simulation, cpu = 5000, data = 5000, owner = 0): void { const p = sim.world.state.players[owner]; p.cpu = cpu; p.data = data; }
/** Puts a finished structure on the board, bypassing the rules under test elsewhere. */
export function put(sim: Simulation, def: Parameters<Simulation['world']['addBuilding']>[0], cx: number, cz: number, owner = 0) {
  const b = sim.world.addBuilding(def, owner, cx, cz, true);
  sim.world.nav.rebuild(); sim.world.navDirty = false;
  sim.world.refreshFog();
  return b;
}
export function spawn(sim: Simulation, def: Parameters<Simulation['world']['spawnUnit']>[0], owner: number, x: number, z: number) {
  const u = sim.world.spawnUnit(def, owner, x, z);
  sim.world.spatial.rebuild(sim.world.state.units.values());
  sim.world.refreshFog();
  return u;
}
