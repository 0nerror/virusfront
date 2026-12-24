/** Lets the AI play the human seat in the campaign and survival, to check pacing.
 *  Usage: npx tsx tools/autoplay.ts campaign|survival [seed] */
import { TICK_RATE } from '../src/data/balance';
import { createAi } from '../src/sim/ai';
import { Simulation } from '../src/sim/simulation';

const mode = process.argv[2] ?? 'campaign', seed = +(process.argv[3] ?? 1);
const sim = mode === 'survival'
  ? Simulation.create({ mode: 'survival', map: 'motherboard_basin', seed })
  : Simulation.create({ mode: 'campaign', mission: 'initial_infection', difficulty: 'easy', seed });
const s = sim.world.state, at = (): string => `${(s.tick / TICK_RATE / 60).toFixed(1)}m`;
s.ai.push(createAi(0, 'normal'));
const log: string[] = [];
while (s.mode.outcome === 'playing' && s.tick < 45 * 60 * TICK_RATE) for (const e of sim.tick()) if (e.type === 'objective' && e.done) log.push(`${e.id} ${at()}`);
console.log(`${mode} #${seed}: ${s.mode.outcome} at ${at()}${mode === 'survival' ? `, wave ${s.mode.wave}` : `; ${log.join(', ')}`}`);
