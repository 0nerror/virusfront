/** Lets the AI play the human seat in a mission or survival, to check pacing.
 *  Usage: npx tsx tools/autoplay.ts initial_infection|memory_wars|hostile_takeover|zero_day|survival [seed] [easy|normal|hard]
 *  VERBOSE=1 lists changes of hands; FORCES=60 prints both sides every 60 seconds. */
import { secs, TICK_RATE } from '../src/data/balance';
import { UNITS } from '../src/data/units';
import { createAi } from '../src/sim/ai';
import { contest, installations, knowledge, march, memorySectors, MISSIONS, type MissionId, raiders } from '../src/sim/missions';
import { Simulation } from '../src/sim/simulation';
import type { Difficulty } from '../src/sim/state';

const what = process.argv[2] ?? 'initial_infection', seed = +(process.argv[3] ?? 1), difficulty = (process.argv[4] ?? 'easy') as Difficulty;
if (what !== 'survival' && !(what in MISSIONS)) throw new Error(`Unknown mission: ${what}`);
const sim = what === 'survival'
  ? Simulation.create({ mode: 'survival', map: 'motherboard_basin', seed })
  : Simulation.create({ mode: 'campaign', mission: what as MissionId, difficulty, seed });
const w = sim.world, s = w.state, at = (): string => `${(s.tick / TICK_RATE / 60).toFixed(1)}m`;
const commander = createAi(0, 'normal');
s.ai.push(commander);
const log: string[] = [];

/** The skirmish commander knows nothing of seals, so its seat gets the orders a player would give. */
function takeover(): void {
  const all = [...s.units.values()].filter((u) => u.owner === 0 && !UNITS[u.def].traits.includes('worker')), field = s.mode.flags.field === 1 || !s.mode.objectives[0].done;
  if (!field && s.mode.flags.deadline - s.tick < secs(20) && s.players[0].cpu > s.mode.flags.price + 100 && sim.issue(0, { type: 'ransom' }).ok) log.push(`paid ${at()}`);
  const target = installations(w).find((q) => q.state === 'held' && q.key !== field);
  if (!target) return;
  const party = field ? all : raiders(w, 0, 16);
  // Leaves for an installation only at full strength.
  if (field || party.length >= 11 || party.some((u) => (u.x - target.x) ** 2 + (u.z - target.z) ** 2 < 400)) march(w, 0, party, target, target.size / 2 + 1.5);
}

/** Uses the time the enemy base is locked, then leaves the army to its commander again. */
function assault(): void {
  const all = [...s.units.values()].filter((u) => u.owner === 0 && UNITS[u.def].weapon), vault = w.cores(1)[0];
  const now = vault && vault.lockedUntil > s.tick;
  for (const u of all) u.tag = now ? 'assault' : ''; // tagged units are out of the commander's hands
  if (now) march(w, 0, all, vault, 5);
}

while (s.mode.outcome === 'playing' && s.tick < 45 * 60 * TICK_RATE) {
  if (what === 'memory_wars' && s.tick % secs(4) === 0 && s.tick > secs(150) && !s.mode.objectives[3].done) contest(w, 0, 8);
  if (what === 'hostile_takeover' && s.tick % secs(2) === 0) { if (s.mode.flags.masked) takeover(); else assault(); }
  if (process.env.FORCES && s.tick % secs(+process.env.FORCES) === 0) {
    const side = (o: number): string => { const c: Record<string, number> = {}; for (const u of s.units.values()) if (u.owner === o) c[u.def] = (c[u.def] ?? 0) + UNITS[u.def].supply; const n = Object.values(c).reduce((a, b) => a + b, 0) - (c.data_miner ?? 0); return `${c.data_miner ?? 0} miners, ${n} army, ${s.players[o].cpu | 0}/${s.players[o].data | 0}`; };
    console.log(`${at()}  vault ${w.cores(1)[0]?.hp ?? 0}  us: ${side(0)}  |  them: ${side(1)}  ${s.ai[0].mode}${knowledge(w) ? `  samples ${s.mode.flags.samples}, patch ${s.mode.flags.patch | 0}, knows ${knowledge(w)!.types.map((t) => `${t.type} ${(t.level * 100) | 0}`).join(' ')}` : ''}`);
  }
  for (const e of sim.tick()) {
    if (e.type === 'objective' && e.done) log.push(`${e.id} ${at()}`);
    if (!process.env.VERBOSE) continue;
    if (e.type === 'sector') log.push(`${e.name}=${e.owner} ${at()}`);
    if (e.type === 'takeover' && e.done) log.push(`${e.def}=${e.owner} ${at()}`);
    if (e.type === 'rewrite') log.push(`immune to ${e.immune} ${at()}`);
    if (e.type === 'message' && /deleted\./.test(e.text)) log.push(`${e.text.split('.')[0]} ${at()}`);
  }
}
const extra = what === 'survival' ? `, wave ${s.mode.wave}` : `; ${log.join(', ')}`;
console.log(`${what} ${difficulty} #${seed}: ${s.mode.outcome} at ${at()}${extra}${memorySectors(w).length ? `; restored ${s.mode.flags.restore.toFixed(0)}%, overwritten ${s.mode.flags.overwrite.toFixed(0)}%` : ''}`);
