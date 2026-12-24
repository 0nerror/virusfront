/** Lets the AI play the human seat in a mission or survival, to check pacing.
 *  Usage: npx tsx tools/autoplay.ts initial_infection|memory_wars|survival [seed] [easy|normal|hard] */
import { secs, TICK_RATE } from '../src/data/balance';
import { createAi } from '../src/sim/ai';
import { contest, memorySectors, MISSIONS, type MissionId } from '../src/sim/missions';
import { Simulation } from '../src/sim/simulation';
import type { Difficulty } from '../src/sim/state';

const what = process.argv[2] ?? 'initial_infection', seed = +(process.argv[3] ?? 1), difficulty = (process.argv[4] ?? 'easy') as Difficulty;
if (what !== 'survival' && !(what in MISSIONS)) throw new Error(`Unknown mission: ${what}`);
const sim = what === 'survival'
  ? Simulation.create({ mode: 'survival', map: 'motherboard_basin', seed })
  : Simulation.create({ mode: 'campaign', mission: what as MissionId, difficulty, seed });
const w = sim.world, s = w.state, at = (): string => `${(s.tick / TICK_RATE / 60).toFixed(1)}m`;
s.ai.push(createAi(0, 'normal'));
const log: string[] = [];
while (s.mode.outcome === 'playing' && s.tick < 45 * 60 * TICK_RATE) {
  // The skirmish commander does not know about memory sectors, so its seat gets the same raiding orders the enemy has.
  if (what === 'memory_wars' && s.tick % secs(4) === 0 && s.tick > secs(150) && !s.mode.objectives[3].done) contest(w, 0, 8);
  for (const e of sim.tick()) {
    if (e.type === 'objective' && e.done) log.push(`${e.id} ${at()}`);
    if (e.type === 'sector' && process.env.VERBOSE) log.push(`${e.name}=${e.owner} ${at()}`);
  }
}
const extra = what === 'survival' ? `, wave ${s.mode.wave}` : `; ${log.join(', ')}`;
console.log(`${what} ${difficulty} #${seed}: ${s.mode.outcome} at ${at()}${extra}${memorySectors(w).length ? `; restored ${s.mode.flags.restore.toFixed(0)}%, overwritten ${s.mode.flags.overwrite.toFixed(0)}%` : ''}`);
