import { BALANCE, secs } from '../data/balance';
import { BUILDINGS } from '../data/buildings';
import { FACTIONS } from '../data/factions';
import type { FactionId, UnitId } from '../data/types';
import { UNITS } from '../data/units';
import { execute } from './commands';
import { random, randInt } from './rng';
import type { ModeState, Objective, Unit } from './state';
import type { World } from './world';

export const HUMAN = 0;

export function createMode(id: ModeState['id'], mission = ''): ModeState {
  return { id, mission, outcome: 'playing', endedAt: 0, objectives: [], stage: 0, flags: {}, wave: 0, nextWave: 0 };
}

export function updateMode(w: World): void {
  const m = w.state.mode;
  if (m.outcome !== 'playing') return;
  if (w.tick % 5 === 0) eliminate(w);
  if (m.id === 'survival') survival(w);
  if (m.id === 'campaign') initialInfection(w);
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

// ---------------------------------------------------------------------- campaign: Initial Infection
export const NEST_TAG = 'nest';
const NEST = { x: 70, z: 82 };

const obj = (id: string, text: string, goal = 1, hidden = true): Objective => ({ id, text, goal, progress: 0, done: false, hidden });

export function startInitialInfection(w: World): void {
  w.state.mode.objectives = [
    obj('mine', 'Bank 200 CPU from the processor nodes', 200, false),
    obj('factory', 'Build a Packet Factory'),
    obj('relay', 'Build a Network Relay for more Bandwidth'),
    obj('squad', 'Train 6 combat units', 6),
    obj('scout', 'Find the infection nest across the South Bridge'),
    obj('nest', 'Destroy the nest', 2),
    obj('core', 'Destroy the Infection Core'),
  ];
  const cell = (dx: number, dz: number): { cx: number; cz: number } => ({ cx: NEST.x + dx, cz: NEST.z + dz });
  for (const [def, dx, dz] of [['network_relay', 0, 0], ['cpu_cluster', 5, 1]] as const) {
    const at = cell(dx, dz);
    const b = w.addBuilding(def, 1, at.cx, at.cz, true, NEST_TAG);
    b.maxHp = Math.round(b.maxHp * 0.7); b.hp = b.maxHp;
  }
  for (const [def, dx, dz] of [['worm_runner', -3, 2], ['worm_runner', -3, 4], ['worm_runner', 3, 5], ['infection_brood', -2, -2]] as const) w.spawnUnit(def, 1, NEST.x + dx, NEST.z + dz, NEST_TAG);
  say(w, 'Kernel online. At 03:14 a process with no parent began writing to memory. It has not stopped.');
  say(w, 'Get the Data Miners working. We need cycles before we need soldiers.', 'info');
}

function say(w: World, text: string, tone: 'story' | 'info' | 'warning' = 'story'): void { w.emit({ type: 'message', text, tone }); }

function initialInfection(w: World): void {
  const m = w.state.mode;
  if (w.tick % 5 !== 0) return;
  const p = w.state.players[HUMAN];
  let army = 0;
  for (const u of w.state.units.values()) if (u.owner === HUMAN && UNITS[u.def].weapon) army++;
  let nestLeft = 0, nestSeen = false;
  for (const b of w.state.buildings.values()) if (b.tag === NEST_TAG) { nestLeft++; if (w.canSee(HUMAN, b)) nestSeen = true; }
  const progress: Record<string, number> = {
    mine: p.stats.cpuMined,
    factory: w.ownedBuildings(HUMAN, 'packet_factory').length,
    relay: w.ownedBuildings(HUMAN, 'network_relay').length,
    squad: army,
    scout: nestSeen || nestLeft === 0 ? 1 : 0,
    nest: 2 - nestLeft,
    core: w.state.players[1].defeated ? 1 : 0,
  };
  // Objectives complete whenever they are met, so an experienced player is never held back.
  for (const o of m.objectives) {
    if (o.done) continue;
    o.progress = Math.min(o.goal, progress[o.id]);
    if (o.progress >= o.goal) { o.done = true; w.emit({ type: 'objective', id: o.id, done: true }); }
  }
  while (m.stage < m.objectives.length && m.objectives[m.stage].done) {
    const done = m.objectives[m.stage++].id, next = m.objectives[m.stage];
    if (next) { next.hidden = false; w.emit({ type: 'objective', id: next.id, done: false }); }
    if (done === 'mine') say(w, 'Cycles are flowing. A Packet Factory will give us something to defend them with.', 'info');
    if (done === 'factory') say(w, 'Factory verified. Bandwidth limits how many processes we can run; a Network Relay raises it.', 'info');
    if (done === 'squad') say(w, 'Something is copying itself across the South Bridge. Take a squad and look, but keep someone home.');
    if (done === 'scout') say(w, 'There. It has rewritten two of our own structures. It learned that by watching us.', 'warning');
    if (done === 'nest') {
      say(w, 'The nest was only a relay. The signal comes from the north-east sector: an Infection Core, already awake.', 'warning');
      const ai = w.state.ai[0];
      if (ai) ai.dormantUntil = Math.min(ai.dormantUntil, w.tick + secs(45));
    }
    if (done === 'core') say(w, 'Core silent. One line was left in the log: "sample received". Someone was listening.');
  }
  // First probe arrives early enough to teach defense, small enough to survive.
  if (!m.flags.probe && w.tick >= secs(170)) {
    m.flags.probe = 1;
    const ids = [0, 1, 2].map((i) => w.spawnUnit('worm_runner', 1, 47 + i, 79, 'probe').id);
    const core = w.cores(HUMAN, false)[0];
    if (core) execute(w, 1, { type: 'attack_move', units: ids, x: core.x, z: core.z });
    say(w, 'Contacts on the South Bridge, moving toward the kernel.', 'warning');
  }
}

export const MISSIONS = {
  initial_infection: {
    name: 'Initial Infection', arc: 1, map: 'motherboard_basin', enemy: 'virulence' as FactionId,
    briefing: 'A workstation wakes in the middle of the night with one process too many. System Defense has a single Command Kernel, four Data Miners and very little time. Build an economy, hold the first probes, then follow the infection back to its core.',
    startCpu: BALANCE.startCpu, dormant: 420,
  },
} as const;
export type MissionId = keyof typeof MISSIONS;
