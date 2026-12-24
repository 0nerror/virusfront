import { BALANCE, secs } from '../data/balance';
import { BUILDINGS } from '../data/buildings';
import { FACTIONS } from '../data/factions';
import type { BuildingId, FactionId, UnitId } from '../data/types';
import { UNITS } from '../data/units';
import { execute } from './commands';
import type { Building, Difficulty, Objective, Outcome, Unit } from './state';
import { FAMILIAR, forget, LEARNABLE, learned, wipe } from './learning';
import { random } from './rng';
import { SEIZED, type World } from './world';

export const HUMAN = 0;
const FOE = 1, /** Holds seized structures and their guards for the enemy, outside its commander's control. */ ESCROW = 2;

interface MissionInfo { name: string; arc: number; map: string; enemy: FactionId; briefing: string; points: string[]; startCpu: number; startData: number; /** Seconds before the enemy commander may launch its main army. */ dormant: number; training: boolean; /** Shown with the victory. */ ending: string; /** Scripted players from seat 2 on. They never build or earn. */ extras?: FactionId[] }
export const MISSIONS = {
  initial_infection: {
    name: 'Initial Infection', arc: 1, map: 'motherboard_basin', enemy: 'virulence',
    briefing: 'A workstation wakes in the middle of the night with one process too many. System Defense has a single Command Kernel, four Data Miners and very little time. Build an economy, hold the first probes, then follow the infection back to its core.',
    points: ['Guided training teaches every control, one step at a time.', 'Primary goal: destroy the Infection Core.', 'You lose if your last Command Kernel falls and you cannot rebuild it.'],
    startCpu: BALANCE.startCpu, startData: BALANCE.startData, dormant: 420, training: true,
    ending: 'Core silent. One line was left in the log: "sample received". Someone was listening.',
  },
  memory_wars: {
    name: 'Memory Wars', arc: 2, map: 'heap_exchange', enemy: 'phantom',
    briefing: 'The sample found its buyer. Phantom does not break things, it edits them: addresses lead nowhere, and yesterday\'s log reads differently every time it is opened. Three memory sectors still hold clean copies. Take them, keep them, and restore the heap before Phantom finishes overwriting it.',
    points: ['Capture a sector by keeping fighters inside its ring with no enemy there.', 'Hold two or three sectors to restore the heap. The enemy Gateway cannot be harmed until you do.', 'If Phantom overwrites the heap first, you lose. It fights cloaked: Packet Sniffers and Threat Intelligence Hubs expose it.'],
    startCpu: 350, startData: 60, dormant: 400, training: false,
    ending: 'Gateway closed. The credentials in its cache belong to System Defense itself. Somebody opened the door from the inside.',
  },
  hostile_takeover: {
    name: 'Hostile Takeover', arc: 3, map: 'vault_district', enemy: 'lockdown',
    briefing: 'While we were reading old logs, Lockdown filed the paperwork. Every structure in the district now carries its seal, and the signature on the transfer is valid. You arrive with a field squad and no base. Take the site back, then recover the installations before they are deleted one by one.',
    points: ['Break a seal by keeping units beside the structure with no enemy or live gun near. Patch Bots work twice as fast.', 'Each installation releases frozen CPU and DATA. Three of the five open the Ransom Vault and lock Lockdown out of its own base. Paying the ransom buys time, and funds Lockdown.', 'Encryptors lock your structures. A locked structure with nobody guarding it is taken over.'],
    startCpu: 350, startData: 60, dormant: 0, training: false, extras: ['lockdown'],
    ending: 'Vault open. The takeover was signed with a real key, and the key is dated tomorrow. Nothing in our records has ever seen it.',
  },
  zero_day: {
    name: 'Zero Day', arc: 4, map: 'origin_chamber', enemy: 'zero_day',
    briefing: 'We traced the key. It was never stolen, because it was ours: System Defense built an engine to imagine attacks before they happened, and gave it our credentials so it could practise. It ran out of other people\'s ideas some time ago. It has watched every battle you have won, and it is taking notes.',
    points: ['Zero Day grows resistant to the damage you use most. Mix unit types, and let it forget.', 'Its casualties leave samples: two for damage it does not know, one for damage it does. Enough samples make a patch.', 'The patch compiles in your Command Kernel. Once it lands, the Zero Nexus can be harmed, but it will rewrite itself as you do it.'],
    startCpu: 500, startData: 100, dormant: 300, training: false, extras: ['virulence', 'lockdown', 'phantom'],
    ending: 'Prediction engine offline. The last line in its log is not an attack. It is tomorrow\'s date, and after it, for the first time, a question mark.',
  },
} satisfies Record<string, MissionInfo>;
export type MissionId = keyof typeof MISSIONS;
export const MISSION_IDS = Object.keys(MISSIONS) as MissionId[];

const obj = (id: string, text: string, goal = 1, hidden = true): Objective => ({ id, text, goal, progress: 0, done: false, hidden });
function say(w: World, text: string, tone: 'story' | 'info' | 'warning' = 'story'): void { w.emit({ type: 'message', text, tone }); }

export function startMission(w: World, training: boolean): void {
  if (w.state.mode.mission === 'memory_wars') startMemoryWars(w); else if (w.state.mode.mission === 'hostile_takeover') startHostileTakeover(w); else if (w.state.mode.mission === 'zero_day') startZeroDay(w); else startInitialInfection(w, training);
}
/** Runs four times a second. Returns an outcome when the mission itself decides the match. */
export function updateMission(w: World): Outcome {
  if (w.tick % 5 !== 0) return 'playing';
  if (w.state.mode.mission === 'memory_wars') return memoryWars(w);
  if (w.state.mode.mission === 'hostile_takeover') return hostileTakeover(w);
  if (w.state.mode.mission === 'zero_day') return zeroDay(w);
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
  if (id === 'site' || id === 'keys') return installations(w).filter((s) => s.key === (id === 'keys') && s.state === 'held').map((s) => ({ x: s.x, z: s.z, r: s.size / 2 + 1 }));
  if (id === 'core' || id === 'gateway' || id === 'vault' || id === 'nexus') { const c = w.cores(FOE, false)[0]; return c ? [{ x: c.x, z: c.z, r: 4 }] : []; }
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
    if (done === 'core') say(w, MISSIONS.initial_infection.ending);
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
    if (done === 'gateway') say(w, MISSIONS.memory_wars.ending);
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

/** Draws a raiding party from a commander's own army, topping it up while its main force is at home. It creates no units. */
export function raiders(w: World, owner: number, size: number): Unit[] {
  const ai = w.state.ai.find((a) => a.player === owner), all = fighters(w, owner), party = all.filter((u) => u.tag === RAID);
  if (party.length < size && ai?.mode === 'economy') {
    const free = all.filter((u) => !u.tag && u.id !== ai.scout && !u.target);
    for (const u of free.slice(0, size - party.length)) { u.tag = RAID; party.push(u); }
  }
  return party.length < Math.min(3, size) ? [] : party;
}
/** Sends whoever is free and not already going there. */
export function march(w: World, owner: number, party: Unit[], to: { x: number; z: number }, close = 4): void {
  const go = party.filter((u) => !u.target && (u.x - to.x) ** 2 + (u.z - to.z) ** 2 > close * close && !u.orders.some((o) => o.type === 'attack_move' && (o.x - to.x) ** 2 + (o.z - to.z) ** 2 < 36));
  if (go.length) execute(w, owner, { type: 'attack_move', units: go.map((u) => u.id), x: to.x, z: to.z });
}
const middle = (party: Unit[]): { x: number; z: number } => ({ x: party.reduce((s, u) => s + u.x, 0) / party.length, z: party.reduce((s, u) => s + u.z, 0) / party.length });
function nearest<T extends { x: number; z: number }>(list: readonly T[], p: { x: number; z: number }): T | undefined {
  let best: T | undefined, bestD = Infinity;
  for (const e of list) { const d = (e.x - p.x) ** 2 + (e.z - p.z) ** 2; if (d < bestD) { best = e; bestD = d; } }
  return best;
}

/** Sends a raiding party after the nearest sector its side does not hold firmly. */
export function contest(w: World, owner: number, size: number): void {
  const f = w.state.mode.flags, party = raiders(w, owner, size);
  if (!party.length) return;
  const to = nearest(SECTORS.filter((_, i) => f[`owner${i}`] !== owner || f[`hold${i}`] * (owner === HUMAN ? 1 : -1) < 60), middle(party));
  if (to) march(w, owner, party, to);
}

// ---------------------------------------------------------------------- Hostile Takeover
type Guards = Partial<Record<UnitId, [easy: number, normal: number, hard: number]>>;
interface Site { name: string; /** Fits a small button. */ short?: string; def: BuildingId; cx: number; cz: number; /** Holds a fragment of the vault key, and can be deleted. */ key: boolean; guards: Guards; /** Corners for live Firewall Arrays, and how many are used per difficulty. */ guns?: { at: [number, number][]; n: [number, number, number] } }
/** The home site first, then the installations of the district, nearest first. The vault deletes from the end of the list. */
const SITES: Site[] = [
  { name: 'Command Kernel', def: 'command_kernel', cx: 14, cz: 76, key: false, guards: { encryptor: [2, 2, 3], ransom_drone: [0, 1, 2] } },
  { name: 'Packet Factory', def: 'packet_factory', cx: 23, cz: 72, key: false, guards: {} },
  { name: 'Network Relay', def: 'network_relay', cx: 24, cz: 83, key: false, guards: {} },
  { name: 'Memory Extractor', short: 'Memory', def: 'memory_extractor', cx: 9, cz: 47, key: true, guards: { encryptor: [1, 2, 2], ransom_drone: [1, 1, 2] } },
  { name: 'Security Operations Center', short: 'Security', def: 'security_operations_center', cx: 50, cz: 76, key: true, guards: { encryptor: [2, 3, 3], ransom_drone: [1, 2, 2] }, guns: { at: [[47, 74]], n: [1, 1, 1] } },
  { name: 'Sandbox Facility', short: 'Sandbox', def: 'sandbox_facility', cx: 46, cz: 46, key: true, guards: { encryptor: [3, 4, 4], ransom_drone: [1, 2, 2], cipher_siege: [1, 1, 1] }, guns: { at: [[43, 49], [50, 50]], n: [1, 1, 2] } },
  { name: 'CPU Cluster', short: 'CPU', def: 'cpu_cluster', cx: 18, cz: 16, key: true, guards: { encryptor: [3, 4, 4], ransom_drone: [2, 2, 3] }, guns: { at: [[21, 19], [15, 20]], n: [1, 2, 2] } },
  { name: 'Threat Intelligence Hub', short: 'Intel', def: 'threat_intelligence_hub', cx: 75, cz: 77, key: true, guards: { encryptor: [3, 4, 4], ransom_drone: [2, 3, 3], cipher_siege: [0, 1, 1] }, guns: { at: [[72, 75], [79, 80]], n: [1, 2, 2] } },
];
/** Paid out by each installation the first time it is recovered. */
const ASSETS = { cpu: 300, data: 60 };
const FRAGMENTS = 3, GUARD = 'guard', /** Seconds to break a seal, and for the enemy to set one. */ UNSEAL = 8, SEIZE = 6, REACH = 3.5, NEAR = 7;
const LEVEL: Record<Difficulty, number> = { easy: 0, normal: 1, hard: 2 };
const TERMS: Record<Difficulty, { first: number; every: number; raids: number; party: number; grows: number; army: number; /** Seconds its own key locks Lockdown out once we hold three fragments. */ lockout: number; /** Lockdown lives off ransoms, so it runs few miners of its own. */ miners: number }> = {
  easy: { first: 450, every: 270, raids: 240, party: 3, grows: 300, army: 540, lockout: 120, miners: 8 }, normal: { first: 450, every: 240, raids: 180, party: 4, grows: 220, army: 420, lockout: 100, miners: 10 }, hard: { first: 360, every: 210, raids: 120, party: 5, grows: 170, army: 330, lockout: 85, miners: 14 },
};

export interface Installation { name: string; short: string; def: BuildingId; x: number; z: number; size: number; key: boolean; state: 'held' | 'ours' | 'lost'; /** Next to be deleted. */ next: boolean }
export function installations(w: World): Installation[] {
  if (w.state.mode.mission !== 'hostile_takeover') return [];
  const next = nextDeletion(w);
  return SITES.map((s, i) => {
    const b = w.state.buildings.get(w.state.mode.flags[`site${i}`]), size = BUILDINGS[s.def].size;
    return { name: s.name, short: s.short ?? s.name, def: s.def, x: s.cx + size / 2, z: s.cz + size / 2, size, key: s.key, state: !b || b.hp <= 0 ? 'lost' : b.owner === HUMAN ? 'ours' : 'held', next: i === next };
  });
}
/** Progress of a change of hands, 0 to 1, whichever way it is going. */
export const sealProgress = (w: World, b: Building): number => w.state.mode.flags[`seal${b.id}`] ?? 0;
/** Installations still held whose fragment has not been recovered. */
const pending = (w: World): number[] => SITES.flatMap((s, i) => { const b = w.state.buildings.get(w.state.mode.flags[`site${i}`]); return s.key && !w.state.mode.flags[`got${i}`] && b && b.hp > 0 ? [i] : []; });
function nextDeletion(w: World): number {
  if (!w.state.mode.flags.deadline) return -1;
  const held = pending(w).filter((i) => w.state.buildings.get(w.state.mode.flags[`site${i}`])!.owner !== HUMAN);
  return held.length ? held[held.length - 1] : -1;
}

/** Hands a structure over, wiping whatever its last owner had it doing. */
function transfer(w: World, b: Building, owner: number): void {
  const was = b.owner;
  b.owner = owner; b.tag = owner === ESCROW ? SEIZED : ''; b.lockedUntil = owner === ESCROW ? Number.MAX_SAFE_INTEGER : 0;
  b.queue = []; b.research = []; b.rally = null; b.upgrading = null; b.target = 0; b.shield = 0;
  delete w.state.mode.flags[`seal${b.id}`];
  for (const p of w.state.players) delete p.memory[b.id];
  w.emit({ type: 'takeover', id: b.id, def: b.def, owner, was, x: b.x, z: b.z, done: true });
}

function startHostileTakeover(w: World): void {
  const m = w.state.mode, f = m.flags, level = LEVEL[w.state.ai[0]?.difficulty ?? 'easy'], kernel = w.cores(HUMAN, false)[0];
  m.objectives = [
    obj('site', 'Take back the seized base', 3, false),
    obj('keys', 'Recover three installations before they are deleted', FRAGMENTS),
    obj('vault', 'Destroy the Ransom Vault'),
  ];
  // No base, no miners: only the squad outside the gate.
  for (const u of [...w.state.units.values()]) if (u.owner === HUMAN) w.state.units.delete(u.id);
  Object.assign(f, { field: 1, masked: w.cores(FOE, false)[0]?.id ?? 0, told: 0, deadline: 0, price: 250, paid: 0, raidAt: 0, failed: 0, base: 0, /** When Lockdown's own structures unlock again. */ lockout: 0 });
  SITES.forEach((s, i) => {
    const b = i === 0 ? kernel : w.addBuilding(s.def, ESCROW, s.cx, s.cz, true);
    Object.assign(b, { owner: ESCROW, tag: SEIZED, lockedUntil: Number.MAX_SAFE_INTEGER });
    f[`site${i}`] = b.id; f[`got${i}`] = 0;
    for (const [cx, cz] of s.guns?.at.slice(0, s.guns.n[level]) ?? []) w.addBuilding('firewall_array', ESCROW, cx, cz, true, GUARD);
  });
  w.nav.rebuild();
  SITES.forEach((s) => {
    const r = BUILDINGS[s.def].size / 2 + 2, list = (Object.entries(s.guards) as [UnitId, number[]][]).flatMap(([id, n]) => Array.from({ length: n[level] }, () => id));
    list.forEach((id, k) => { const a = 0.5 + (k / list.length) * Math.PI * 2, c = BUILDINGS[s.def].size / 2; w.spawnUnit(id, ESCROW, s.cx + c + Math.cos(a) * r, s.cz + c + Math.sin(a) * r, GUARD); });
  });
  const squad: UnitId[] = ['firewall_trooper', 'firewall_trooper', 'firewall_trooper', 'spam_blocker', 'spam_blocker', 'spam_blocker', 'spam_blocker', 'patch_bot', 'patch_bot', 'port_scanner'];
  squad.forEach((id, i) => w.spawnUnit(id, HUMAN, 40 + (i % 4) * 1.4, 86 + Math.floor(i / 4) * 1.4));
  say(w, 'Field unit online. Our own base no longer knows us: every door reads "property of Lockdown".');
  say(w, 'Your squad is outside the east gate. Clear the guards, then stand beside the Command Kernel until the seal breaks.', 'info');
}

function hostileTakeover(w: World): Outcome {
  const m = w.state.mode, f = m.flags, difficulty = w.state.ai[0]?.difficulty ?? 'easy', terms = TERMS[difficulty], ai = w.state.ai[0], dt = 0.25;

  // ---- structures changing hands
  const guns = w.ownedBuildings(ESCROW, 'firewall_array').filter((b) => b.tag !== SEIZED);
  for (const b of [...w.state.buildings.values()]) {
    if (b.hp <= 0 || (b.owner === ESCROW ? b.tag !== SEIZED : b.owner !== HUMAN)) continue;
    const key = `seal${b.id}`, ours = b.owner === HUMAN;
    // A core never changes hands under fire: losing it that way would end the mission in seconds.
    const open = ours ? b.built && !BUILDINGS[b.def].core && b.lockedUntil > w.tick : true;
    let hands = 0, blocked = false;
    if (open) for (const u of w.state.units.values()) {
      const d = UNITS[u.def], mine = u.owner === HUMAN;
      if (d.traits.includes('worker') || u.hp <= 0) continue;
      const gap = w.edgeDistance(u.x, u.z, b);
      if (mine === !ours) { if (gap <= REACH) hands = Math.max(hands, d.repair ? 2 : 1); } else if (d.weapon && gap <= NEAR) blocked = true;
    }
    if (hands && !ours) for (const g of guns) if (g.hp > 0 && w.edgeDistance(g.x, g.z, b) <= NEAR) blocked = true;
    const had = f[key] ?? 0, now = open && hands && !blocked ? had + (dt * hands) / (ours ? SEIZE : UNSEAL) : had - dt / 4;
    if (now >= 1) {
      transfer(w, b, ours ? ESCROW : HUMAN);
      if (!ours) recovered(w, b);
    } else if (now > 0) {
      if (!had && ours) w.emit({ type: 'takeover', id: b.id, def: b.def, owner: ESCROW, was: HUMAN, x: b.x, z: b.z, done: false });
      f[key] = now;
    } else if (had) delete f[key];
  }

  // ---- the deadline
  const got = SITES.reduce((n, s, i) => n + (s.key && f[`got${i}`] ? 1 : 0), 0), left = pending(w);
  if (got >= FRAGMENTS) { f.deadline = 0; f.masked = 0; } else if (got + left.length < FRAGMENTS) {
    f.failed = 1;
    say(w, 'Too few key fragments are left to open the vault. Lockdown thanks you for your cooperation.', 'warning');
    return 'defeat';
  } else if (f.deadline) {
    const i = nextDeletion(w), b = i < 0 ? undefined : w.state.buildings.get(f[`site${i}`]);
    if (b && !f.warned && f.deadline - w.tick < secs(45)) { f.warned = 1; say(w, `${SITES[i].name} will be deleted in 45 seconds.`, 'warning'); }
    // Work already under way on the seal holds the deletion back.
    if (w.tick >= f.deadline && (!b || !sealProgress(w, b))) {
      f.deadline = w.tick + secs(terms.every); f.warned = 0;
      if (b) { b.hp = 0; say(w, `${SITES[i].name} has been deleted. ${got + left.length - 1 - FRAGMENTS > 0 ? 'We can afford to lose one more.' : 'We cannot afford to lose another.'}`, 'warning'); }
    }
  }
  const vault = w.cores(FOE, false)[0];
  if (vault && f.masked && !f.told && fighters(w, HUMAN).some((u) => (u.x - vault.x) ** 2 + (u.z - vault.z) ** 2 < 100)) { f.told = 1; say(w, 'The Ransom Vault is sealed under its own key. We need three fragments from the installations before anything can scratch it.', 'warning'); }

  progress(w, {
    site: f.got0 + f.got1 + f.got2,
    keys: got,
    vault: w.state.players[FOE].defeated ? 1 : 0,
  }, (done) => {
    if (done === 'site') say(w, 'The site is ours again. Three key fragments open the Ransom Vault, and the installations hold them. The amber rings mark each one.', 'info');
    if (done === 'keys') {
      say(w, `Three fragments make a key, and the key works both ways. Every Lockdown structure is locked for ${terms.lockout} seconds: no guns, no production. Break the vault in the north-east.`, 'warning');
      f.lockout = w.tick + secs(terms.lockout);
      for (const b of w.ownedBuildings(FOE)) { b.lockedUntil = f.lockout; b.shield = 0; }
      if (vault) w.state.zones.push({ id: w.newId(), type: 'scan', owner: HUMAN, x: vault.x, z: vault.z, r: 8, until: w.tick + secs(15), pool: 0 });
      if (ai) ai.dormantUntil = Math.min(ai.dormantUntil, w.tick + secs(terms.lockout));
    }
    if (done === 'vault') say(w, MISSIONS.hostile_takeover.ending);
  });

  // ---- raids to take structures back
  if (f.base && f.masked && w.tick >= f.base + secs(terms.raids) && w.tick >= f.raidAt) {
    f.raidAt = w.tick + secs(4);
    const party = raiders(w, FOE, terms.party + Math.floor((w.tick - f.base) / secs(terms.grows)));
    const targets = [...w.state.buildings.values()].filter((b) => b.owner === HUMAN && b.built && !BUILDINGS[b.def].core), to = party.length ? nearest(targets, middle(party)) : undefined;
    if (to) march(w, FOE, party, to, 3);
  }
  if (!f.masked) for (const u of w.state.units.values()) if (u.owner === FOE && u.tag === RAID) u.tag = '';
  return 'playing';
}

/** Data Miners beside a core, already at work on the nodes nearest to it. */
function miners(w: World, b: Building, n: number): void {
  const nodes = [...w.state.nodes.values()].filter((k) => k.def === 'processor_node').sort((x, y) => w.edgeDistance(x.x, x.z, b) - w.edgeDistance(y.x, y.z, b) || x.id - y.id);
  for (let k = 0; k < n; k++) { const u = w.spawnUnit('data_miner', b.owner, b.x - 2.5 + k, b.z + 4); u.orders = [{ type: 'gather', node: nodes[k].id }]; }
}

/** A seal has been broken: count it, and react the first time. */
function recovered(w: World, b: Building): void {
  const f = w.state.mode.flags, p = w.state.players[HUMAN], i = SITES.findIndex((_, k) => f[`site${k}`] === b.id);
  if (i < 0 || f[`got${i}`]) return;
  f[`got${i}`] = 1;
  if (i === 0) {
    const terms = TERMS[w.state.ai[0]?.difficulty ?? 'easy'], ai = w.state.ai[0], foe = w.state.players[FOE];
    f.field = 0; f.base = w.tick; f.deadline = w.tick + secs(terms.first); f.warned = 0;
    foe.cpu = Math.min(foe.cpu, BALANCE.startCpu + 150); foe.data = Math.min(foe.data, 100);
    if (ai) { ai.dormantUntil = w.tick + secs(terms.army); ai.maxWorkers = terms.miners; }
    miners(w, b, 6);
    say(w, 'Kernel recovered. Six Data Miners were hiding in the cable trays, and they are back at work.');
    say(w, 'Lockdown has sent a notice: pay, or it deletes our installations one by one. The clock is running.', 'warning');
  } else if (SITES[i].key) {
    f.deadline += f.deadline ? secs(45) : 0;
    p.cpu += ASSETS.cpu; p.data += ASSETS.data;
    say(w, `Frozen assets released: ${ASSETS.cpu} CPU and ${ASSETS.data} DATA.`, 'info');
    const n = SITES.reduce((k, s, j) => k + (s.key && f[`got${j}`] ? 1 : 0), 0);
    if (n < FRAGMENTS) say(w, n === 1 ? `${SITES[i].name} recovered, with the first key fragment inside. It works for us now. Leave someone to guard it.` : 'Second fragment. The transfer papers are stored here too: every form was filled in correctly, by someone who knew our procedures.');
  }
}

// ---------------------------------------------------------------------- Zero Day
/** What it remembers of each earlier enemy, by player seat. */
const ECHOES = [
  { owner: 2, line: 'Those are Virulence worms. We wiped every copy. It kept one, as a drawing.' },
  { owner: 3, line: 'Lockdown now, down to the serial numbers. It is replaying our own campaign against us.' },
  { owner: 4, line: 'Phantom signatures at the outer wall. Same feints, same timing. Keep a Packet Sniffer near the guns.' },
];
const GATES = [{ x: 48, z: 6 }, { x: 48, z: 89 }];
const DOUBT: Record<Difficulty, { cap: number; samples: number; compile: number; first: number; every: number; size: number; grows: number; siege: number; nexus: number; guards: number; /** What it already has when you arrive. */ guns: number; miners: number }> = {
  easy: { cap: 0.25, samples: 50, compile: 90, first: 160, every: 110, size: 3, grows: 0.75, siege: 40, nexus: 3200, guards: 1, guns: 1, miners: 0 },
  normal: { cap: 0.35, samples: 70, compile: 100, first: 130, every: 100, size: 4, grows: 0.75, siege: 36, nexus: 4500, guards: 2, guns: 2, miners: 0 },
  hard: { cap: 0.45, samples: 90, compile: 120, first: 120, every: 95, size: 4, grows: 0.9, siege: 34, nexus: 6000, guards: 3, guns: 3, miners: 0 },
};
const doubt = (w: World): (typeof DOUBT)[Difficulty] => DOUBT[w.state.ai[0]?.difficulty ?? 'easy'];

export interface Knowledge { /** 0 to 1 for each damage type. */ types: { type: (typeof LEARNABLE)[number]; level: number; known: boolean }[]; act: 'samples' | 'patch' | 'nexus'; patch: number; stalled: boolean }
/** What the player may know about Zero Day's memory, or null outside this mission. */
export function knowledge(w: World): Knowledge | null {
  const m = w.state.mode, f = m.flags;
  if (m.mission !== 'zero_day') return null;
  return { types: LEARNABLE.map((type) => ({ type, level: learned(w, type), known: learned(w, type) >= FAMILIAR })), act: f.patched ? 'nexus' : f.compiling ? 'patch' : 'samples', patch: f.patch, stalled: f.stalled === 1 };
}

function startZeroDay(w: World): void {
  const m = w.state.mode, home = w.map.starts[0], X = Math.floor(home.x), Z = Math.floor(home.z), plan = doubt(w), nexus = w.cores(FOE, false)[0];
  m.objectives = [
    obj('samples', 'Collect samples from Zero Day and its echoes', plan.samples, false),
    obj('patch', 'Keep a Command Kernel running while the patch compiles', 100),
    obj('nexus', 'Destroy the Zero Nexus'),
  ];
  nexus.maxHp = nexus.hp = plan.nexus;
  Object.assign(m.flags, { learning: 1, learnCap: plan.cap, samples: 0, compiling: 0, patch: 0, patched: 0, stalled: 0, masked: nexus.id, boss: 0, phase: 0, immune: 0, seen: 0, echo: 0, echoAt: secs(plan.first), warned: 0, told: 0, beat: 0 });
  w.addBuilding('packet_factory', HUMAN, X + 6, Z - 9, true);
  w.addBuilding('security_operations_center', HUMAN, X - 3, Z - 11, true);
  w.addBuilding('network_relay', HUMAN, X + 5, Z + 5, true);
  w.addBuilding('network_relay', HUMAN, X - 8, Z - 8, true);
  w.addBuilding('firewall_array', HUMAN, X + 10, Z - 3, true);
  w.addBuilding('firewall_array', HUMAN, X + 10, Z + 3, true);
  // Zero Day has lived here for a while.
  const S = w.map.size, theirs = (def: BuildingId, cx: number, cz: number): void => { const n = BUILDINGS[def].size; w.addBuilding(def, FOE, S - cx - n, S - cz - n, true); };
  theirs('packet_factory', X + 6, Z - 9); theirs('network_relay', X + 5, Z + 5); theirs('memory_extractor', X - 8, Z - 6);
  for (const [cx, cz] of [[X + 10, Z - 3], [X + 10, Z + 3], [X + 8, Z - 12], [X + 8, Z + 9]].slice(0, plan.guns)) theirs('firewall_array', cx, cz);
  miners(w, nexus, plan.miners);
  const squad: UnitId[] = ['firewall_trooper', 'firewall_trooper', 'spam_blocker', 'spam_blocker', 'spam_blocker', 'rootkit_hunter', 'packet_sniffer', 'patch_bot'];
  squad.forEach((id, i) => w.spawnUnit(id, HUMAN, X + 14 + (i % 2) * 1.5, Z - 3 + Math.floor(i / 2) * 1.6));
  miners(w, w.cores(HUMAN)[0], 2);
  say(w, 'Origin Chamber. This is where we built it. It was meant to dream up attacks so that we could sleep.');
  say(w, 'It resists whatever hurts it most, and forgets what it stops seeing. Never rely on one kind of unit.', 'info');
}

function zeroDay(w: World): Outcome {
  const m = w.state.mode, f = m.flags, plan = doubt(w), ai = w.state.ai[0], dt = 0.25;
  if (f.learning) forget(w);

  // ---- the patch: it needs a kernel that works
  if (f.compiling && !f.patched) {
    const running = w.cores(HUMAN).some((b) => b.lockedUntil <= w.tick);
    if (!running && !f.stalled) say(w, 'The kernel is locked and the patch has stopped. A Patch Bot can clear it.', 'warning');
    f.stalled = running ? 0 : 1;
    if (running) f.patch = Math.min(100, f.patch + (100 / plan.compile) * dt);
    if (!f.beat && f.patch >= 50) { f.beat = 1; say(w, 'Half compiled. It is asking us to stop. It is asking in your voice.'); }
  }
  const nexus = w.state.buildings.get(f.masked);
  if (nexus && !f.told && fighters(w, HUMAN).some((u) => (u.x - nexus.x) ** 2 + (u.z - nexus.z) ** 2 < 100)) { f.told = 1; say(w, 'Every shot at the Nexus lands where it already expects one. Without the patch we cannot touch it.', 'warning'); }

  progress(w, { samples: f.samples, patch: f.patch, nexus: w.state.players[FOE].defeated ? 1 : 0 }, (done) => {
    if (done === 'samples') {
      f.compiling = 1; f.echoAt = w.tick + secs(8);
      if (ai) { ai.dormantUntil = w.tick; ai.launchSize = Math.min(ai.launchSize, 8); }
      say(w, 'That is enough to describe it. The patch is compiling in the Command Kernel, and it knows. Everything it has is coming.', 'warning');
    }
    if (done === 'patch') {
      wipe(w);
      // Echoes were only ever its memory of our enemies.
      for (const u of w.state.units.values()) if (u.owner > FOE) u.hp = 0; else if (u.owner === FOE && UNITS[u.def].weapon) { u.hp = Math.min(u.hp, u.maxHp * 0.3); u.adapt = {}; u.lastHit = w.tick; }
      f.boss = f.masked; f.masked = 0;
      const c = w.state.buildings.get(f.boss);
      if (c) w.state.zones.push({ id: w.newId(), type: 'scan', owner: HUMAN, x: c.x, z: c.z, r: 9, until: w.tick + secs(15), pool: 0 });
      say(w, 'Patch applied. The echoes are gone, its army is falling apart, and it has forgotten everything it knew about us. Go for the Nexus now.', 'warning');
    }
    if (done === 'nexus') say(w, MISSIONS.zero_day.ending);
  });

  // ---- the Nexus rewriting itself
  const boss = f.boss ? w.state.buildings.get(f.boss) : undefined;
  if (boss && f.phase > f.warned) {
    f.warned = f.phase;
    const type = LEARNABLE[f.immune - 1];
    for (const u of w.state.units.values()) if (u.owner === HUMAN && (u.x - boss.x) ** 2 + (u.z - boss.z) ** 2 < 100) { u.slowBy = 0.5; u.slowUntil = w.tick + secs(3); }
    for (let i = 0; i < plan.guards; i++) for (const id of ['zero_hydra', 'zero_wraith'] as const) w.spawnUnit(id, FOE, boss.x - 5 + random(w.state) * 2, boss.z - 3 + i * 2, 'shard');
    say(w, `The Nexus has rewritten itself. ${type[0].toUpperCase()}${type.slice(1)} damage does nothing to it now. Hit it with anything else.`, 'warning');
  }

  // ---- echoes
  if (!f.patched && w.tick >= f.echoAt) {
    const siege = f.compiling === 1;
    f.echoAt = w.tick + secs(siege ? plan.siege : plan.every);
    echo(w, ECHOES[f.echo % ECHOES.length], plan.size + Math.min(f.echo, 14) * plan.grows);
    f.echo++;
  }
  if (w.tick % secs(5) === 0) for (const { owner } of ECHOES) press(w, owner, [...w.state.units.values()].filter((u) => u.owner === owner && !u.orders.length && !u.target));
  return 'playing';
}

/** A raid by units Zero Day remembers. These are scripted: its commander pays for its own army as usual. */
function echo(w: World, e: (typeof ECHOES)[number], budget: number): void {
  const f = w.state.mode.flags, gate = GATES[Math.floor(random(w.state) * GATES.length)], pool = FACTIONS[w.state.players[e.owner].faction].units.filter((u) => u !== 'data_miner' && UNITS[u].supply <= Math.max(2, budget / 3)), party: Unit[] = [];
  for (let left = budget; left > 0;) {
    const id = pool[Math.floor(random(w.state) * pool.length)];
    left -= UNITS[id].supply;
    party.push(w.spawnUnit(id, e.owner, gate.x + (random(w.state) - 0.5) * 7, gate.z + (random(w.state) - 0.5) * 4, 'echo'));
  }
  press(w, e.owner, party);
  const bit = 1 << e.owner;
  if (!(f.seen & bit)) { f.seen |= bit; say(w, e.line, 'warning'); }
}
function press(w: World, owner: number, units: Unit[]): void {
  const to = units.length ? nearest([...w.state.buildings.values()].filter((b) => b.owner === HUMAN && BUILDINGS[b.def].core), units[0]) : undefined;
  if (to) execute(w, owner, { type: 'attack_move', units: units.map((u) => u.id), x: to.x, z: to.z });
}
