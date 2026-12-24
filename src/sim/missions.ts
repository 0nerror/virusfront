import { BALANCE, secs } from '../data/balance';
import type { FactionId } from '../data/types';
import { UNITS } from '../data/units';
import { execute } from './commands';
import type { Difficulty, Objective, Outcome, Unit } from './state';
import type { World } from './world';

export const HUMAN = 0;
const FOE = 1;

interface MissionInfo { name: string; arc: number; map: string; enemy: FactionId; briefing: string; points: string[]; startCpu: number; startData: number; /** Seconds before the enemy commander may launch its main army. */ dormant: number; training: boolean }
export const MISSIONS = {
  initial_infection: {
    name: 'Initial Infection', arc: 1, map: 'motherboard_basin', enemy: 'virulence',
    briefing: 'A workstation wakes in the middle of the night with one process too many. System Defense has a single Command Kernel, four Data Miners and very little time. Build an economy, hold the first probes, then follow the infection back to its core.',
    points: ['Guided training teaches every control, one step at a time.', 'Primary goal: destroy the Infection Core.', 'You lose if your last Command Kernel falls and you cannot rebuild it.'],
    startCpu: BALANCE.startCpu, startData: BALANCE.startData, dormant: 420, training: true,
  },
  memory_wars: {
    name: 'Memory Wars', arc: 2, map: 'heap_exchange', enemy: 'phantom',
    briefing: 'The sample found its buyer. Phantom does not break things, it edits them: addresses lead nowhere, and yesterday\'s log reads differently every time it is opened. Three memory sectors still hold clean copies. Take them, keep them, and restore the heap before Phantom finishes overwriting it.',
    points: ['Capture a sector by keeping fighters inside its ring with no enemy there.', 'Hold two or three sectors to restore the heap. The enemy Gateway cannot be harmed until you do.', 'If Phantom overwrites the heap first, you lose. It fights cloaked: Packet Sniffers and Threat Intelligence Hubs expose it.'],
    startCpu: 350, startData: 60, dormant: 400, training: false,
  },
} satisfies Record<string, MissionInfo>;
export type MissionId = keyof typeof MISSIONS;
export const MISSION_IDS = Object.keys(MISSIONS) as MissionId[];

const obj = (id: string, text: string, goal = 1, hidden = true): Objective => ({ id, text, goal, progress: 0, done: false, hidden });
function say(w: World, text: string, tone: 'story' | 'info' | 'warning' = 'story'): void { w.emit({ type: 'message', text, tone }); }

export function startMission(w: World, training: boolean): void {
  if (w.state.mode.mission === 'memory_wars') startMemoryWars(w); else startInitialInfection(w, training);
}
/** Runs four times a second. Returns an outcome when the mission itself decides the match. */
export function updateMission(w: World): Outcome {
  if (w.tick % 5 !== 0) return 'playing';
  if (w.state.mode.mission === 'memory_wars') return memoryWars(w);
  initialInfection(w);
  return 'playing';
}

/** Completes objectives as soon as they are met, in any order, and reveals them one after another. */
function progress(w: World, now: Record<string, number>, onDone: (id: string) => void): void {
  const m = w.state.mode;
  for (const o of m.objectives) {
    if (o.done) continue;
    o.progress = Math.min(o.goal, now[o.id]);
    if (o.progress >= o.goal) { o.done = true; w.emit({ type: 'objective', id: o.id, done: true }); }
  }
  while (m.stage < m.objectives.length && m.objectives[m.stage].done) {
    const done = m.objectives[m.stage++].id, next = m.objectives[m.stage];
    if (next) { next.hidden = false; w.emit({ type: 'objective', id: next.id, done: false }); }
    onDone(done);
  }
}
const fighters = (w: World, owner: number): Unit[] => { const out: Unit[] = []; for (const u of w.state.units.values()) if (u.owner === owner && UNITS[u.def].weapon) out.push(u); return out; };

/** Places the current objective is about, for markers on the board and the minimap. */
export function objectiveSites(w: World): { x: number; z: number; r: number }[] {
  const m = w.state.mode, id = m.objectives[m.stage]?.id;
  if (m.id !== 'campaign' || m.flags.training) return [];
  if (id === 'scout' || id === 'nest') return [{ x: NEST.x + 2, z: NEST.z + 1, r: 5 }];
  if (id === 'core' || id === 'gateway') { const c = w.cores(FOE, false)[0]; return c ? [{ x: c.x, z: c.z, r: 4 }] : []; }
  return [];
}

// ---------------------------------------------------------------------- Initial Infection
export const NEST_TAG = 'nest';
const NEST = { x: 70, z: 82 }, PRACTICE_TAG = 'practice', PRACTICE = { cx: 20, cz: 54 };

/**
 * Steps of the guided training. The interface decides when a step has been done, because looking around
 * and selecting are not commands; it reports the step with a `training` command, so saves and replays agree.
 */
export const LESSONS = ['look', 'zoom', 'home', 'select', 'box', 'move', 'gather', 'train', 'factory', 'relay', 'squad', 'group', 'target', 'defend', 'repair', 'finish'] as const;
export type LessonId = (typeof LESSONS)[number];

function startInitialInfection(w: World, training: boolean): void {
  const m = w.state.mode;
  m.objectives = [
    obj('mine', 'Bank 200 CPU from the processor nodes', 200, false),
    obj('factory', 'Build a Packet Factory'),
    obj('relay', 'Build a Network Relay for more Bandwidth'),
    obj('squad', 'Train 6 combat units', 6),
    obj('scout', 'Find the infection nest across the South Bridge'),
    obj('nest', 'Destroy the nest', 2),
    obj('core', 'Destroy the Infection Core'),
  ];
  if (training) { m.flags.training = 1; m.flags.lesson = 0; m.flags.staged = -1; }
  m.flags.probeAt = secs(170);
  for (const [def, dx, dz] of [['network_relay', 0, 0], ['cpu_cluster', 5, 1]] as const) {
    const b = w.addBuilding(def, FOE, NEST.x + dx, NEST.z + dz, true, NEST_TAG);
    b.maxHp = Math.round(b.maxHp * 0.7); b.hp = b.maxHp;
  }
  for (const [def, dx, dz] of [['worm_runner', -3, 2], ['worm_runner', -3, 4], ['worm_runner', 3, 5], ['infection_brood', -2, -2]] as const) w.spawnUnit(def, FOE, NEST.x + dx, NEST.z + dz, NEST_TAG);
  say(w, 'Kernel online. At 03:14 a process with no parent began writing to memory. It has not stopped.');
  if (!training) say(w, 'Get the Data Miners working. We need cycles before we need soldiers.', 'info');
}

function initialInfection(w: World): void {
  const m = w.state.mode, p = w.state.players[HUMAN];
  let nestLeft = 0, nestSeen = false;
  for (const b of w.state.buildings.values()) if (b.tag === NEST_TAG) { nestLeft++; if (w.canSee(HUMAN, b)) nestSeen = true; }
  progress(w, {
    mine: p.stats.cpuMined,
    factory: w.ownedBuildings(HUMAN, 'packet_factory').length,
    relay: w.ownedBuildings(HUMAN, 'network_relay').length,
    squad: fighters(w, HUMAN).length,
    scout: nestSeen || nestLeft === 0 ? 1 : 0,
    nest: 2 - nestLeft,
    core: w.state.players[FOE].defeated ? 1 : 0,
  }, (done) => {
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
  });
  if (m.flags.training) training(w);
  // First probe arrives early enough to teach defense, small enough to survive.
  else if (!m.flags.probe && w.tick >= m.flags.probeAt) probe(w);
}

function probe(w: World): void {
  w.state.mode.flags.probe = 1;
  const ids = [0, 1, 2].map((i) => w.spawnUnit('worm_runner', FOE, 47 + i, 79, 'probe').id);
  const core = w.cores(HUMAN, false)[0];
  if (core) execute(w, FOE, { type: 'attack_move', units: ids, x: core.x, z: core.z });
  say(w, 'Contacts on the South Bridge, moving toward the kernel.', 'warning');
}

/** Sets the scene for each step. The enemy commander sleeps until training ends. */
function training(w: World): void {
  const m = w.state.mode, f = m.flags;
  if (f.lesson < 0) {
    f.training = 0;
    f.probeAt = Math.max(f.probeAt, w.tick + secs(60));
    // Its miners worked through the lessons; do not let that become a head start.
    const foe = w.state.players[FOE], ai = w.state.ai[0];
    foe.cpu = Math.min(foe.cpu, BALANCE.startCpu); foe.data = Math.min(foe.data, 50);
    if (ai) ai.dormantUntil = w.tick + secs(MISSIONS.initial_infection.dormant);
    for (const b of w.state.buildings.values()) if (b.tag === PRACTICE_TAG) b.hp = 0;
    return;
  }
  const lesson = LESSONS[f.lesson], first = f.staged !== f.lesson;
  f.staged = f.lesson;
  if (lesson === 'target') {
    if (first) {
      const b = w.addBuilding('network_relay', FOE, PRACTICE.cx, PRACTICE.cz, true, PRACTICE_TAG);
      b.maxHp = 160; b.hp = 160; w.navDirty = true;
    }
    const b = practiceTarget(w);
    if (b && !w.state.zones.some((z) => z.type === 'scan' && z.owner === HUMAN && z.x === b.x)) w.state.zones.push({ id: w.newId(), type: 'scan', owner: HUMAN, x: b.x, z: b.z, r: 5, until: w.tick + secs(8), pool: 0 });
  }
  if (lesson === 'defend' && first && !f.probe) probe(w);
  if (lesson === 'repair' && first) {
    const own = w.ownedBuildings(HUMAN);
    if (!own.some((b) => b.hp < b.maxHp)) { const b = own.find((x) => x.def === 'network_relay') ?? own[0]; if (b) b.hp = Math.round(b.maxHp * 0.6); }
  }
}
export const practiceTarget = (w: World) => { for (const b of w.state.buildings.values()) if (b.tag === PRACTICE_TAG) return b; return undefined; };

// ---------------------------------------------------------------------- Memory Wars
/** Memory sectors lie on the line between the two bases, so each side has one close by across open ground. */
const SECTORS = [{ name: 'West sector', x: 22, z: 22 }, { name: 'Central sector', x: 44, z: 44 }, { name: 'East sector', x: 66, z: 66 }];
const SECTOR_R = 6, CAPTURE = 10, RAID = 'raid';
/** Restoration and overwriting per second for two and three held sectors. */
const RESTORE = [0, 0, 0.32, 0.52], OVERWRITE = [0, 0, 0.26, 0.46];
const PRESSURE: Record<Difficulty, { from: number; party: number; grows: number; overwrite: number }> = {
  easy: { from: 260, party: 3, grows: 260, overwrite: 0.7 }, normal: { from: 170, party: 5, grows: 200, overwrite: 1 }, hard: { from: 110, party: 7, grows: 140, overwrite: 1.25 },
};

export interface Sector { name: string; x: number; z: number; r: number; /** Player who holds it, or -1. */ owner: number; /** -1 enemy to 1 ours. */ hold: number }
export function memorySectors(w: World): Sector[] {
  const f = w.state.mode.flags;
  return w.state.mode.mission === 'memory_wars' ? SECTORS.map((s, i) => ({ ...s, r: SECTOR_R, owner: f[`owner${i}`], hold: f[`hold${i}`] / 100 })) : [];
}

function startMemoryWars(w: World): void {
  const m = w.state.mode, home = w.map.starts[0], X = Math.floor(home.x), Z = Math.floor(home.z);
  m.objectives = [
    obj('data', 'Bring in 60 DATA from the memory banks', 60, false),
    obj('sniffer', 'Train a Packet Sniffer to expose cloaked enemies'),
    obj('sector', 'Capture a memory sector'),
    obj('restore', 'Hold two or more sectors to restore the heap', 100),
    obj('gateway', 'Destroy the Phantom Gateway'),
  ];
  SECTORS.forEach((_, i) => { m.flags[`hold${i}`] = 0; m.flags[`owner${i}`] = -1; });
  Object.assign(m.flags, { restore: 0, overwrite: 0, told: 0, /** Structure that cannot be harmed for now. */ masked: w.cores(FOE, false)[0]?.id ?? 0, beat: 0, warned: 0, ghosts: 0, raidAt: 0 });
  w.addBuilding('packet_factory', HUMAN, X + 6, Z - 7, true);
  w.addBuilding('network_relay', HUMAN, X + 6, Z + 1, true);
  for (const [i, def] of (['spam_blocker', 'spam_blocker', 'spam_blocker', 'firewall_trooper'] as const).entries()) w.spawnUnit(def, HUMAN, X - 1 + i * 1.3, Z - 6);
  say(w, 'This is the heap exchange. Three sectors still hold clean copies of memory. Everything else has started to forget.');
  say(w, 'Set at least two miners on the green memory banks. DATA pays for the units that can see what Phantom hides.', 'info');
}

function memoryWars(w: World): Outcome {
  const m = w.state.mode, f = m.flags, p = w.state.players[HUMAN], difficulty = w.state.ai[0]?.difficulty ?? 'easy', plan = PRESSURE[difficulty], dt = 0.25;
  // Presence decides who gains a sector. A cloaked unit counts, which is how the player learns to look for it.
  const here = SECTORS.map(() => [0, 0]);
  for (const u of w.state.units.values()) {
    if (!UNITS[u.def].weapon) continue;
    SECTORS.forEach((s, i) => { if ((u.x - s.x) ** 2 + (u.z - s.z) ** 2 < SECTOR_R * SECTOR_R) here[i][w.hostile(HUMAN, u.owner) ? 1 : 0]++; });
  }
  const held = [0, 0];
  SECTORS.forEach((s, i) => {
    const [us, them] = here[i], hk = `hold${i}`, ok = `owner${i}`, step = (100 / CAPTURE) * dt;
    // Contested ground does not move; an empty sector drifts back to whoever holds it.
    const pull = us && them ? 0 : us ? step : them ? -step : f[ok] === HUMAN ? step / 2 : f[ok] === FOE ? -step / 2 : -Math.sign(f[hk]) * Math.min(step / 2, Math.abs(f[hk]));
    f[hk] = Math.max(-100, Math.min(100, f[hk] + pull));
    const now = f[hk] >= 100 ? HUMAN : f[hk] <= -100 ? FOE : (f[ok] === HUMAN && f[hk] <= 0) || (f[ok] === FOE && f[hk] >= 0) ? -1 : f[ok];
    if (now !== f[ok]) { w.emit({ type: 'sector', name: s.name, owner: now, was: f[ok], x: s.x, z: s.z }); f[ok] = now; }
    if (now >= 0) held[now]++;
  });
  // A held sector streams a little DATA to its owner, whoever that is.
  if (w.tick % secs(2) === 0) SECTORS.forEach((_, i) => { if (f[`owner${i}`] >= 0) w.state.players[f[`owner${i}`]].data += 1; });

  const active = !m.objectives[3].done;
  if (!active) f.masked = 0;
  if (active) {
    // Until its real address is known, fire passes through the Gateway: the heap decides this mission, not a rush.
    const gate = w.cores(FOE, false)[0];
    if (gate) {
      if (!f.told && fighters(w, HUMAN).some((u) => (u.x - gate.x) ** 2 + (u.z - gate.z) ** 2 < 100)) { f.told = 1; say(w, 'Our fire goes straight through the Gateway. It is not where it says it is. Restore the heap and we will have its true address.', 'warning'); }
    }
    f.restore = Math.min(100, f.restore + RESTORE[held[0]] * dt);
    f.overwrite = Math.min(100, f.overwrite + OVERWRITE[held[1]] * dt * plan.overwrite);
    const beats = [[25, 'A quarter of the heap reads true again. These are our own logs, from before anyone edited them.'], [55, 'We have the original record of that night. The sample was not stolen. It was requested, with valid credentials.'], [80, 'Nearly whole. Phantom is pulling everything back toward its Gateway. It knows what we are about to read.']] as const;
    if (f.beat < beats.length && f.restore >= beats[f.beat][0]) say(w, beats[f.beat++][1]);
    const warnings = [40, 70, 90];
    if (f.warned < warnings.length && f.overwrite >= warnings[f.warned]) { say(w, `Phantom has overwritten ${warnings[f.warned]}% of the heap. Take sectors back before nothing is left to restore.`, 'warning'); f.warned++; }
    if (f.overwrite >= 100) { say(w, 'The heap is gone. Every log now agrees that nothing happened here.', 'warning'); return 'defeat'; }
  }
  progress(w, {
    // Restoring the heap without the early steps counts as having done them.
    data: f.restore >= 100 ? 60 : p.stats.dataMined,
    sniffer: f.restore >= 100 || fighters(w, HUMAN).some((u) => u.def === 'packet_sniffer') ? 1 : 0,
    sector: held[0] ? 1 : 0,
    restore: f.restore,
    gateway: w.state.players[FOE].defeated ? 1 : 0,
  }, (done) => {
    if (done === 'data') say(w, 'DATA is coming in. Train a Packet Sniffer at the factory and keep it with your fighters: it sees 9 cells into the dark.', 'info');
    if (done === 'sniffer') say(w, 'Sniffer online. Now take a sector: stand fighters inside the ring until it turns blue. The west one is closest.', 'info');
    if (done === 'sector') say(w, 'Clean memory, first in hours. Hold two sectors at once and we can rebuild the rest from them.');
    if (done === 'restore') {
      say(w, 'Restored. The request came through a Phantom Gateway in the north-east, and now we have its address. Shut it down.', 'warning');
      const c = w.cores(FOE, false)[0], ai = w.state.ai[0];
      if (c) w.state.zones.push({ id: w.newId(), type: 'scan', owner: HUMAN, x: c.x, z: c.z, r: 8, until: w.tick + secs(15), pool: 0 });
      if (ai) ai.dormantUntil = Math.min(ai.dormantUntil, w.tick + secs(20));
    }
    if (done === 'gateway') say(w, 'Gateway closed. The credentials in its cache belong to System Defense itself. Somebody opened the door from the inside.');
  });

  // Two cloaked saboteurs teach the lesson early, while the kernel's own guns can still handle them.
  if (!f.ghosts && w.tick >= secs(100)) {
    f.ghosts = 1;
    const at = { x: 32, z: 52 }, ids = [0, 1].map((i) => w.spawnUnit('rootkit_stalker', FOE, at.x + i, at.z, 'ghost').id), t = w.ownedBuildings(HUMAN, 'network_relay')[0] ?? w.cores(HUMAN, false)[0];
    if (t) execute(w, FOE, { type: 'attack_move', units: ids, x: t.x, z: t.z });
    say(w, 'Something just crossed the outer wall, and no camera has it. Watch your structures: Phantom only shows itself when it strikes.', 'warning');
  }
  if (active && w.tick >= secs(plan.from) && w.tick >= f.raidAt) {
    f.raidAt = w.tick + secs(4);
    contest(w, FOE, plan.party + Math.floor((w.tick / secs(1) - plan.from) / plan.grows));
  }
  // Once the heap is restored, raiding parties fall in with the main army.
  if (!active) for (const u of w.state.units.values()) if (u.owner === FOE && u.tag === RAID) u.tag = '';
  return 'playing';
}

/** Sends part of a commander's existing army after sectors it does not hold. It gets no extra units for this. */
export function contest(w: World, owner: number, size: number): void {
  const f = w.state.mode.flags, ai = w.state.ai.find((a) => a.player === owner), all = fighters(w, owner), party = all.filter((u) => u.tag === RAID);
  if (party.length < size && ai?.mode === 'economy') {
    const free = all.filter((u) => !u.tag && u.id !== ai.scout && !u.target);
    for (const u of free.slice(0, size - party.length)) { u.tag = RAID; party.push(u); }
  }
  if (party.length < Math.min(3, size)) return;
  const x = party.reduce((s, u) => s + u.x, 0) / party.length, z = party.reduce((s, u) => s + u.z, 0) / party.length;
  let best = -1, bestD = Infinity;
  SECTORS.forEach((s, i) => { if (f[`owner${i}`] === owner && f[`hold${i}`] * (owner === HUMAN ? 1 : -1) >= 60) return; const d = (s.x - x) ** 2 + (s.z - z) ** 2; if (d < bestD) { best = i; bestD = d; } });
  if (best < 0) return;
  const s = SECTORS[best], go = party.filter((u) => !u.target && (u.x - s.x) ** 2 + (u.z - s.z) ** 2 > 16 && !u.orders.some((o) => o.type === 'attack_move' && (o.x - s.x) ** 2 + (o.z - s.z) ** 2 < 36));
  if (go.length) execute(w, owner, { type: 'attack_move', units: go.map((u) => u.id), x: s.x, z: s.z });
}
