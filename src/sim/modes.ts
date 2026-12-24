import { secs } from '../data/balance';
import { BUILDINGS } from '../data/buildings';
import { FACTIONS } from '../data/factions';
import type { FactionId, UnitId } from '../data/types';
import { UNITS } from '../data/units';
import { execute } from './commands';
import { HUMAN, updateMission } from './missions';
import { random, randInt } from './rng';
import type { ModeState, Unit } from './state';
import type { World } from './world';

export function createMode(id: ModeState['id'], mission = ''): ModeState {
  return { id, mission, outcome: 'playing', endedAt: 0, objectives: [], stage: 0, flags: {}, wave: 0, nextWave: 0 };
}

export function updateMode(w: World): void {
  const m = w.state.mode;
  if (m.outcome !== 'playing') return;
  if (w.tick % 5 === 0) eliminate(w);
  if (m.id === 'survival') survival(w);
  if (m.id === 'campaign') { const r = updateMission(w); if (r !== 'playing') { finish(w, r); return; } }
  if (w.tick % 5 !== 0) return;
  if (m.id === 'survival') {
    if (!w.cores(HUMAN, false).length) finish(w, 'defeat');
    return;
  }
  if (w.state.players[HUMAN].defeated) finish(w, 'defeat');
  else if (w.state.players.every((p) => p.team === w.state.players[HUMAN].team || p.defeated)) finish(w, 'victory');
}

/**
 * A commander is out once it has no core and cannot replace it. Holding a worker and the price of a
 * new core counts as a way back; the enemy gets no such grace, so razing every core always wins.
 */
function eliminate(w: World): void {
  for (const p of w.state.players) {
    if (p.defeated || p.scripted) continue;
    if (w.cores(p.id, false).length) continue;
    // A field squad without a base is still in the game while anyone can fight.
    if (p.id === HUMAN && w.state.mode.flags.field) { if (![...w.state.units.values()].some((u) => u.owner === p.id && UNITS[u.def].weapon)) p.defeated = true; continue; }
    const cost = BUILDINGS[FACTIONS[p.faction].core].cost.cpu;
    let workers = false;
    for (const u of w.state.units.values()) if (u.owner === p.id && UNITS[u.def].traits.includes('worker')) { workers = true; break; }
    const ai = w.state.ai.some((a) => a.player === p.id);
    if (ai || !workers || p.cpu < cost) p.defeated = true;
  }
}

function finish(w: World, outcome: 'victory' | 'defeat'): void {
  w.state.mode.outcome = outcome;
  w.state.mode.endedAt = w.tick;
  w.emit({ type: 'outcome', outcome });
}

// ---------------------------------------------------------------------- survival
/** Supply value of a wave. Grows steadily, with a heavier boss wave every fifth. */
export const waveBudget = (n: number): number => Math.round((4 + n * 3 + n * n * 0.25) * (n % 5 === 0 ? 1.4 : 1));
const FIRST_WAVE = 150, WAVE_GAP = 75;
const WAVE_FACTIONS: FactionId[] = ['virulence', 'virulence', 'lockdown', 'phantom', 'zero_day'];

export function startSurvival(w: World): void {
  w.state.mode.nextWave = secs(FIRST_WAVE);
  w.state.mode.objectives = [{ id: 'survive', text: 'Keep a Command Kernel running', done: false, progress: 0, goal: 0, hidden: false }];
}

function survival(w: World): void {
  const m = w.state.mode;
  if (w.tick >= m.nextWave) {
    m.wave++;
    m.nextWave = w.tick + secs(WAVE_GAP);
    spawnWave(w, m.wave);
    m.objectives[0].progress = m.wave;
    w.emit({ type: 'wave', wave: m.wave });
  }
  // Stragglers keep pressing toward the base.
  if (w.tick % secs(5) === 0) {
    const idle: Unit[] = [];
    for (const u of w.state.units.values()) if (w.state.players[u.owner].scripted && !u.orders.length) idle.push(u);
    const core = w.cores(HUMAN, false)[0];
    if (core) for (const o of new Set(idle.map((u) => u.owner))) execute(w, o, { type: 'attack_move', units: idle.filter((u) => u.owner === o).map((u) => u.id), x: core.x, z: core.z });
  }
}

function spawnWave(w: World, n: number): void {
  const owner = 1 + ((n - 1) % WAVE_FACTIONS.length), faction = w.state.players[owner].faction;
  const S = w.map.size, core = w.cores(HUMAN, false)[0];
  if (!core) return;
  const edges = [{ x: S - 6, z: 8 }, { x: S - 6, z: S / 2 }, { x: S / 4, z: 6 }].filter((e) => (e.x - core.x) ** 2 + (e.z - core.z) ** 2 > 40 * 40);
  const gate = edges[randInt(w.state, edges.length)] ?? edges[0];
  const pool = FACTIONS[faction].units.filter((u): u is UnitId => u !== 'data_miner' && UNITS[u].supply <= 1 + n / 2);
  let budget = waveBudget(n);
  const ids: number[] = [];
  while (budget > 0 && pool.length) {
    const id = pool[randInt(w.state, pool.length)];
    budget -= UNITS[id].supply;
    ids.push(w.spawnUnit(id, owner, gate.x + (random(w.state) - 0.5) * 8, gate.z + (random(w.state) - 0.5) * 8).id);
  }
  execute(w, owner, { type: 'attack_move', units: ids, x: core.x, z: core.z });
}

export const SURVIVAL_FACTIONS = WAVE_FACTIONS;
