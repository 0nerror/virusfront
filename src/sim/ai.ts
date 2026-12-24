import { BALANCE, DAMAGE_TABLE, secs } from '../data/balance';
import { BUILDINGS } from '../data/buildings';
import { FACTIONS } from '../data/factions';
import { TECH_IDS } from '../data/tech';
import type { BuildingId, UnitId } from '../data/types';
import { UNITS } from '../data/units';
import { buildProblem, execute, placementProblem, researchProblem, trainProblem } from './commands';
import { random, randInt } from './rng';
import type { AiMode, AiState, Building, Difficulty, Unit } from './state';
import type { World } from './world';

/**
 * A commander that plays by the player's rules: it issues the same commands, pays the same prices,
 * obeys the same supply cap and only knows what its own fog of war shows. Difficulty changes how
 * often it thinks, how large an economy it runs and how it coordinates, never its income or damage.
 */
interface Profile { think: number; workers: number; bases: number; factories: number; launch: number; launchGrowth: number; firstAttack: number; retreats: boolean; turrets: number; queueDepth: number }
export const AI_PROFILES: Record<Difficulty, Profile> = {
  easy: { think: 3, workers: 10, bases: 1, factories: 1, launch: 8, launchGrowth: 3, firstAttack: 330, retreats: false, turrets: 1, queueDepth: 1 },
  normal: { think: 1.5, workers: 18, bases: 2, factories: 2, launch: 14, launchGrowth: 5, firstAttack: 240, retreats: true, turrets: 2, queueDepth: 2 },
  hard: { think: 0.75, workers: 26, bases: 3, factories: 4, launch: 20, launchGrowth: 8, firstAttack: 180, retreats: true, turrets: 3, queueDepth: 2 },
};

/** Baseline army mix; the weights shift with observations for Zero Day and System Defense. */
const COMPOSITION: Record<string, Partial<Record<UnitId, number>>> = {
  system_defense: { spam_blocker: 4, firewall_trooper: 4, packet_sniffer: 0.7, patch_bot: 1, rootkit_hunter: 2, umbrella_interceptor: 1.5, sandbox_unit: 1, ddos_sinkhole: 0.8, quarantine_drone: 0.6 },
  virulence: { worm_runner: 7, infection_brood: 3, malware_spore: 2 },
  lockdown: { encryptor: 5, ransom_drone: 2, cipher_siege: 2 },
  phantom: { rootkit_stalker: 5, trojan_probe: 2, phantom_manta: 2.5 },
  zero_day: { zero_hydra: 5, zero_wraith: 2, zero_titan: 2 },
};

export function createAi(player: number, difficulty: Difficulty, dormantUntil = 0): AiState {
  const p = AI_PROFILES[difficulty];
  return {
    player, difficulty, mode: 'economy', modeSince: 0, nextThink: 0, dormantUntil, nextScout: secs(45), scout: 0, scoutCursor: 0, waves: 0,
    launchSize: p.launch, lane: -1, laneStep: 0, target: null, observed: {}, laneThreat: [], lastThreat: -1e6, maxWorkers: p.workers, saving: false,
  };
}

interface Census { workers: Unit[]; army: Unit[]; buildings: Building[]; cores: Building[]; home: Building }

export function updateAi(w: World): void {
  for (const ai of w.state.ai) {
    if (w.state.players[ai.player].defeated || w.tick < ai.nextThink) continue;
    ai.nextThink = w.tick + secs(AI_PROFILES[ai.difficulty].think);
    think(w, ai);
  }
}

function setMode(w: World, ai: AiState, mode: AiMode): void {
  if (ai.mode === mode) return;
  ai.mode = mode; ai.modeSince = w.tick;
}

function think(w: World, ai: AiState): void {
  const me = ai.player, buildings = w.ownedBuildings(me, undefined, false);
  const cores = buildings.filter((b) => BUILDINGS[b.def].core);
  const workers: Unit[] = [], army: Unit[] = [];
  for (const u of w.state.units.values()) {
    if (u.owner !== me) continue;
    if (UNITS[u.def].traits.includes('worker')) workers.push(u); else if (u.id !== ai.scout && !u.tag) army.push(u);
  }
  const home = cores.find((b) => b.built) ?? cores[0] ?? buildings[0];
  if (!home) return;
  const c: Census = { workers, army, buildings, cores, home };
  observe(w, ai);
  assignWorkers(w, ai, c);
  resumeSites(w, c);
  construct(w, ai, c);
  train(w, ai, c);
  if (w.state.players[me].faction === 'system_defense') research(w, c);
  scout(w, ai, c);
  command(w, ai, c);
}

// ---------------------------------------------------------------------- knowledge
function observe(w: World, ai: AiState): void {
  const me = ai.player;
  for (const k of Object.keys(ai.observed) as UnitId[]) { ai.observed[k]! *= 0.985; if (ai.observed[k]! < 0.05) delete ai.observed[k]; }
  const seen: Partial<Record<UnitId, number>> = {};
  for (const u of w.state.units.values()) if (w.canTarget(me, u) && UNITS[u.def].weapon) seen[u.def] = (seen[u.def] ?? 0) + 1;
  for (const k of Object.keys(seen) as UnitId[]) ai.observed[k] = Math.max(ai.observed[k] ?? 0, seen[k]!);
  // Remembered turrets make a lane less attractive.
  ai.laneThreat = w.map.lanes.map((lane) => {
    let t = 0;
    for (const m of Object.values(w.state.players[me].memory)) {
      if (!BUILDINGS[m.def].weapon) continue;
      if (lane.points.some((p) => (p.x - m.x) ** 2 + (p.z - m.z) ** 2 < 14 * 14)) t++;
    }
    return t;
  });
}

/** How well a unit's weapon answers the observed army, relative to an average of 1. */
function counterScore(ai: AiState, id: UnitId): number {
  const wp = UNITS[id].weapon;
  let sum = 0, n = 0;
  for (const k of Object.keys(ai.observed) as UnitId[]) {
    const foe = UNITS[k], count = ai.observed[k]!, weight = count * foe.supply;
    n += weight;
    if (!wp || !(foe.flying ? wp.air : wp.ground)) continue;
    sum += weight * DAMAGE_TABLE[wp.type][foe.armorClass] * (wp.bonusVs?.[foe.armorClass] ?? 1);
  }
  return n < 3 ? 1 : sum / n;
}

/** Current desired mix. Adaptation is capped at half to double the baseline so it stays readable and beatable. */
export function desiredMix(w: World, ai: AiState): Partial<Record<UnitId, number>> {
  const faction = w.state.players[ai.player].faction, base = COMPOSITION[faction], out: Partial<Record<UnitId, number>> = {};
  const adapts = faction === 'zero_day' || faction === 'system_defense';
  for (const id of Object.keys(base) as UnitId[]) {
    const k = adapts ? Math.max(0.5, Math.min(2, counterScore(ai, id) ** 2)) : 1;
    out[id] = base[id]! * k;
  }
  if (faction === 'system_defense' && (ai.observed.rootkit_stalker || ai.observed.trojan_probe || ai.observed.phantom_manta)) out.packet_sniffer = 2;
  return out;
}

// ---------------------------------------------------------------------- economy
function assignWorkers(w: World, ai: AiState, c: Census): void {
  const me = ai.player, load = new Map<number, number>();
  let onData = 0, gathering = 0;
  for (const u of c.workers) {
    const o = u.orders[0];
    if (o?.type !== 'gather') continue;
    load.set(o.node, (load.get(o.node) ?? 0) + 1);
    gathering++;
    if (w.state.nodes.get(o.node)?.def === 'memory_bank') onData++;
  }
  const wantData = c.buildings.some((b) => b.def === 'packet_factory') ? 0.3 : 0;
  const pick = (from: { x: number; z: number }, type: string): number => {
    let best = 0, bestS = Infinity;
    for (const n of w.state.nodes.values()) {
      if (n.def !== type || !w.fog[me].explored[w.cellAt(n.x, n.z)]) continue;
      const l = load.get(n.id) ?? 0;
      if (l >= BALANCE.nodeSlots) continue;
      const base = Math.min(...c.cores.filter((b) => b.built).map((b) => (b.x - n.x) ** 2 + (b.z - n.z) ** 2));
      if (!(base < 15 * 15)) continue;
      const s = Math.sqrt((n.x - from.x) ** 2 + (n.z - from.z) ** 2) + l * 3;
      if (s < bestS) { bestS = s; best = n.id; }
    }
    return best;
  };
  const send = (u: Unit): void => {
    const data = onData < Math.floor((gathering + 1) * wantData);
    const node = pick(u, data ? 'memory_bank' : 'processor_node') || pick(u, data ? 'processor_node' : 'memory_bank');
    if (!node) return;
    execute(w, me, { type: 'gather', units: [u.id], node });
    load.set(node, (load.get(node) ?? 0) + 1);
    gathering++;
    if (w.state.nodes.get(node)?.def === 'memory_bank') onData++;
  };
  for (const u of c.workers) if (!u.orders.length) send(u);
  // Rebalance one miner per decision when DATA is short.
  if (gathering > 4 && onData < Math.floor(gathering * wantData)) {
    const u = c.workers.find((x) => x.orders[0]?.type === 'gather' && x.cargo === 0 && !x.mining && w.state.nodes.get((x.orders[0] as { node: number }).node)?.def === 'processor_node');
    const node = u && pick(u, 'memory_bank');
    if (u && node) execute(w, me, { type: 'gather', units: [u.id], node });
  }
}

function freeWorker(w: World, c: Census, x: number, z: number): Unit | undefined {
  let best: Unit | undefined, bestD = Infinity;
  for (const u of c.workers) {
    const t = u.orders[0]?.type;
    if (t && t !== 'gather') continue;
    const d = (u.x - x) ** 2 + (u.z - z) ** 2 + (u.cargo ? 20 : 0);
    if (d < bestD) { bestD = d; best = u; }
  }
  return best && w.state.units.get(best.id);
}

function resumeSites(w: World, c: Census): void {
  for (const b of c.buildings) {
    if (b.built || c.workers.some((u) => u.orders.some((o) => o.type === 'build' && o.building === b.id))) continue;
    const u = freeWorker(w, c, b.x, b.z);
    if (u) execute(w, b.owner, { type: 'resume', units: [u.id], building: b.id });
  }
}

/** Searches outward from an anchor for a legal site that leaves breathing room between structures. */
function findSite(w: World, ai: AiState, def: BuildingId, ax: number, az: number, minR: number, maxR: number): { cx: number; cz: number } | null {
  const size = BUILDINGS[def].size, start = random(w.state) * Math.PI * 2;
  for (let r = minR; r <= maxR; r += 1.5) {
    const steps = Math.max(8, Math.round(r * 2.5));
    for (let i = 0; i < steps; i++) {
      const a = start + (i / steps) * Math.PI * 2;
      const cx = Math.round(ax + Math.cos(a) * r - size / 2), cz = Math.round(az + Math.sin(a) * r - size / 2);
      if (!roomy(w, cx, cz, size)) continue;
      if (!placementProblem(w, ai.player, def, cx, cz)) return { cx, cz };
    }
  }
  return null;
}
function roomy(w: World, cx: number, cz: number, size: number): boolean {
  const x = cx + size / 2, z = cz + size / 2, S = w.map.size;
  if (cx < 1 || cz < 1 || cx + size >= S || cz + size >= S) return false;
  for (let i = -1; i <= size; i++) for (const [dx, dz] of [[i, -1], [i, size], [-1, i], [size, i]]) if (!w.nav.pass[0][(cz + dz) * S + cx + dx]) return false;
  // Keep mining lines clear.
  for (const n of w.state.nodes.values()) if (Math.abs(n.x - x) < size / 2 + 3 && Math.abs(n.z - z) < size / 2 + 3) return false;
  return true;
}

function place(w: World, ai: AiState, c: Census, def: BuildingId, x: number, z: number, minR: number, maxR: number): boolean {
  if (buildProblem(w, ai.player, def)) return false;
  const site = findSite(w, ai, def, x, z, minR, maxR);
  if (!site) return false;
  const u = freeWorker(w, c, site.cx, site.cz);
  return !!u && execute(w, ai.player, { type: 'build', units: [u.id], def, ...site }).ok;
}

function construct(w: World, ai: AiState, c: Census): void {
  const prof = AI_PROFILES[ai.difficulty], me = ai.player, p = w.state.players[me], f = FACTIONS[p.faction];
  if (!c.workers.length) return;
  const count = (d: BuildingId): number => c.buildings.filter((b) => b.def === d).length;
  const sites = c.buildings.filter((b) => !b.built).length;
  if (sites >= (ai.difficulty === 'hard' ? 3 : 2)) return;
  const h = c.home, cap = w.supplyCap(me), used = w.supplyUsed(me);
  const try1 = (d: BuildingId, minR = 5, maxR = 14): boolean => f.buildings.includes(d) && place(w, ai, c, d, h.x, h.z, minR, maxR);

  // Rebuild a lost core before anything else.
  if (!c.cores.length) { place(w, ai, c, f.core, h.x, h.z, 0, 14); return; }
  const relayPending = c.buildings.some((b) => b.def === 'network_relay' && !b.built);
  if (used + 5 >= cap && cap < BALANCE.supplyMax && !relayPending) { if (try1('network_relay', 6)) return; if (p.cpu < BUILDINGS.network_relay.cost.cpu) return; }

  const want: [BuildingId, number, number][] = [ // structure, count, workers needed first
    ['packet_factory', 1, 5], ['cpu_cluster', 1, 7], ['memory_extractor', 1, 8], ['firewall_array', 1, 9],
    ['packet_factory', Math.min(2, prof.factories), 11], ['security_operations_center', 1, 10], ['firewall_array', prof.turrets, 11],
    ['sandbox_facility', ai.difficulty === 'easy' ? 0 : 1, 14], ['threat_intelligence_hub', ai.difficulty === 'hard' ? 1 : 0, 16],
    ['packet_factory', prof.factories, 18],
  ];
  for (const [d, n, needWorkers] of want) {
    if (!f.buildings.includes(d) || count(d) >= n || c.workers.length < Math.min(needWorkers, ai.maxWorkers)) continue;
    if (d === 'cpu_cluster' || d === 'memory_extractor') {
      const type = d === 'cpu_cluster' ? 'processor_node' : 'memory_bank';
      let node: { x: number; z: number } | undefined, bd = 15 * 15;
      for (const x of w.state.nodes.values()) { const dd = (x.x - h.x) ** 2 + (x.z - h.z) ** 2; if (x.def === type && dd < bd) { bd = dd; node = x; } }
      if (node && place(w, ai, c, d, node.x, node.z, 4, 9)) return;
    } else if (d === 'firewall_array') {
      const g = gatePoint(w, h);
      if (place(w, ai, c, d, g.x, g.z, 0, 9) || try1(d, 5)) return;
    } else if (try1(d)) return;
    // Save for it when only the price is missing, but not at the cost of defending.
    if (ai.mode !== 'defend' && /^Needs/.test(buildProblem(w, me, d) ?? '')) return;
  }

  expand(w, ai, c);
}

/** Expands when a base is running thin or the difficulty calls for more, banking the price before troops. */
function expand(w: World, ai: AiState, c: Census): void {
  const prof = AI_PROFILES[ai.difficulty], me = ai.player, p = w.state.players[me], core = FACTIONS[p.faction].core, h = c.home;
  ai.saving = false;
  if (c.cores.some((b) => !b.built)) return;
  const near = (b: { x: number; z: number }): number => {
    let a = 0;
    for (const n of w.state.nodes.values()) if (n.def === 'processor_node' && (n.x - b.x) ** 2 + (n.z - b.z) ** 2 < 14 * 14) a += n.amount;
    return a;
  };
  const rich = c.cores.filter((b) => near(b) > 2500).length;
  // Under attack, only a starving commander still looks for new ground.
  if (ai.mode === 'defend' && rich > 0) return;
  if (rich >= prof.bases || (rich > 0 && c.workers.length < 12)) return;
  const options = w.map.expansions.filter((e) => near(e) > 1500
    && !c.cores.some((b) => (b.x - e.x) ** 2 + (b.z - e.z) ** 2 < 100)
    && !Object.values(p.memory).some((m) => (m.x - e.x) ** 2 + (m.z - e.z) ** 2 < 144));
  const dist = (e: { x: number; z: number }): number => (e.x - h.x) ** 2 + (e.z - h.z) ** 2;
  const e = options.sort((a, b) => dist(a) - dist(b))[0];
  if (!e) return;
  ai.saving = true;
  if (p.cpu < BUILDINGS[core].cost.cpu * 0.8) return;
  const travelling = c.workers.some((x) => x.orders[0]?.type === 'move');
  if (w.fog[me].visible[w.cellAt(e.x, e.z)] && place(w, ai, c, core, e.x, e.z, 0, 7)) { ai.saving = false; return; }
  const u = freeWorker(w, c, e.x, e.z);
  if (u && !travelling && (u.x - e.x) ** 2 + (u.z - e.z) ** 2 > 9) execute(w, me, { type: 'move', units: [u.id], x: e.x, z: e.z });
}

function gatePoint(w: World, home: Building): { x: number; z: number } {
  const m = w.map.size / 2, dx = m - home.x, dz = m - home.z, l = Math.sqrt(dx * dx + dz * dz) || 1;
  return { x: home.x + (dx / l) * 10, z: home.z + (dz / l) * 10 };
}

function train(w: World, ai: AiState, c: Census): void {
  const prof = AI_PROFILES[ai.difficulty], me = ai.player, p = w.state.players[me];
  const queuedWorkers = c.cores.reduce((s, b) => s + b.queue.length, 0);
  let need = Math.min(ai.maxWorkers, 14 * c.cores.filter((b) => b.built).length + 2) - c.workers.length - queuedWorkers;
  for (const b of c.cores) if (need > 0 && b.built && b.queue.length < 2 && execute(w, me, { type: 'train', building: b.id, unit: 'data_miner' }).ok) need--;

  // Leave room for the first factory and for supply before spending on troops.
  if (w.tick < secs(200) && !c.buildings.some((b) => b.def === 'cpu_cluster') && p.cpu < 190 && ai.mode !== 'defend') return;
  if (ai.saving && c.army.length >= 6 && p.cpu < 480) return;
  const mix = desiredMix(w, ai), have: Partial<Record<UnitId, number>> = {};
  for (const u of c.army) have[u.def] = (have[u.def] ?? 0) + 1;
  for (const b of c.buildings) for (const q of b.queue) have[q.unit] = (have[q.unit] ?? 0) + 1;
  for (const b of c.buildings) {
    if (!b.built || BUILDINGS[b.def].core || b.queue.length >= prof.queueDepth || b.lockedUntil > w.tick) continue;
    const options = (Object.keys(mix) as UnitId[])
      .filter((id) => UNITS[id].producedAt.includes(b.def) && !trainProblem(w, b, id))
      .sort((x, y) => (have[x] ?? 0) / mix[x]! - (have[y] ?? 0) / mix[y]!);
    const id = options[0];
    if (id && execute(w, me, { type: 'train', building: b.id, unit: id }).ok) have[id] = (have[id] ?? 0) + 1;
    if (!b.rally) { const g = gatePoint(w, c.home); execute(w, me, { type: 'rally', building: b.id, x: g.x, z: g.z }); }
  }
}

function research(w: World, c: Census): void {
  for (const b of c.buildings) {
    if (!b.built || b.research.length) continue;
    const t = TECH_IDS.find((id) => !researchProblem(w, b, id));
    if (t) execute(w, b.owner, { type: 'research', building: b.id, tech: t });
  }
}

// ---------------------------------------------------------------------- military
function scout(w: World, ai: AiState, c: Census): void {
  const s = w.state.units.get(ai.scout);
  if (s && s.owner === ai.player) { if (!s.orders.length) ai.scout = 0; return; }
  ai.scout = 0;
  if (w.tick < ai.nextScout || c.army.length < 2) return;
  const u = [...c.army].sort((a, b) => UNITS[b.def].speed - UNITS[a.def].speed)[0];
  const sites = [...w.map.starts, ...w.map.expansions].filter((p) => (p.x - c.home.x) ** 2 + (p.z - c.home.z) ** 2 > 200);
  ai.scout = u.id;
  ai.nextScout = w.tick + secs(ai.difficulty === 'hard' ? 50 : 90);
  for (let i = 0; i < 3; i++) {
    const p = sites[ai.scoutCursor++ % sites.length];
    execute(w, ai.player, { type: 'move', units: [u.id], x: p.x, z: p.z, queued: i > 0 });
  }
}

function command(w: World, ai: AiState, c: Census): void {
  const me = ai.player, prof = AI_PROFILES[ai.difficulty];
  const size = c.army.reduce((s, u) => s + UNITS[u.def].supply, 0);
  let threat: { x: number; z: number } | null = null, threatSize = 0;
  for (const u of w.state.units.values()) {
    if (!w.canTarget(me, u) || !UNITS[u.def].weapon) continue;
    if (!c.buildings.some((b) => (b.x - u.x) ** 2 + (b.z - u.z) ** 2 < 14 * 14)) continue;
    threatSize += UNITS[u.def].supply;
    threat ??= { x: u.x, z: u.z };
  }
  if (threat) ai.lastThreat = w.tick;
  const rally = gatePoint(w, c.home);
  const idle = c.army.filter((u) => !u.orders.length || u.orders[0].type === 'follow');

  if (threat && (ai.mode !== 'attack' || threatSize > size * 0.3) && ai.mode !== 'defend') setMode(w, ai, 'defend');

  switch (ai.mode) {
    case 'defend':
      if (threat) {
        const ready = c.army.filter((u) => !u.target);
        if (ready.length) execute(w, me, { type: 'attack_move', units: ready.map((u) => u.id), x: threat.x, z: threat.z });
      } else if (w.tick - ai.lastThreat > secs(6)) setMode(w, ai, 'economy');
      break;

    case 'economy': {
      const far = idle.filter((u) => (u.x - rally.x) ** 2 + (u.z - rally.z) ** 2 > 90);
      if (far.length) execute(w, me, { type: 'attack_move', units: far.map((u) => u.id), x: rally.x, z: rally.z });
      if (w.tick < Math.max(secs(prof.firstAttack), ai.dormantUntil)) break;
      const maxed = w.supplyUsed(me) >= BALANCE.supplyMax - 6;
      if (size >= ai.launchSize || (maxed && size > 10)) launch(w, ai, c);
      break;
    }

    case 'attack': {
      if (prof.retreats && size < ai.launchSize * 0.3) { setMode(w, ai, 'retreat'); break; }
      if (size < 3) { setMode(w, ai, 'economy'); break; }
      advance(w, ai, c, size);
      break;
    }

    case 'retreat':
      if (w.tick === ai.modeSince || idle.length || c.army.some((u) => u.orders[0]?.type === 'attack_move')) execute(w, me, { type: 'move', units: c.army.map((u) => u.id), x: rally.x, z: rally.z });
      if (w.tick - ai.modeSince > secs(12)) setMode(w, ai, 'economy');
      break;
  }
}

function launch(w: World, ai: AiState, c: Census): void {
  const prof = AI_PROFILES[ai.difficulty];
  ai.waves++;
  ai.launchSize = Math.min(60, ai.launchSize + prof.launchGrowth);
  const lanes = w.map.lanes.length;
  // Zero Day reads the defenses it has seen; everyone else varies its route.
  if (w.state.players[ai.player].faction === 'zero_day') {
    const min = Math.min(...ai.laneThreat);
    const open = ai.laneThreat.flatMap((t, i) => (t === min ? [i] : []));
    ai.lane = open[randInt(w.state, open.length)];
  } else ai.lane = randInt(w.state, lanes);
  ai.laneStep = 0;
  ai.target = pickTarget(w, ai, c);
  setMode(w, ai, 'attack');
}

/** Nearest remembered enemy structure, else the most likely unexplored start or expansion. */
function pickTarget(w: World, ai: AiState, c: Census): { x: number; z: number } | null {
  const from = c.army.length ? c.army[0] : c.home;
  let best: { x: number; z: number } | null = null, bestS = Infinity;
  for (const m of Object.values(w.state.players[ai.player].memory)) {
    const s = Math.sqrt((m.x - from.x) ** 2 + (m.z - from.z) ** 2) - (BUILDINGS[m.def].core ? 12 : 0);
    if (s < bestS) { bestS = s; best = { x: m.x, z: m.z }; }
  }
  if (best) return best;
  const vis = w.fog[ai.player].visible;
  const options = [...w.map.starts, ...w.map.expansions].filter((p) => (p.x - c.home.x) ** 2 + (p.z - c.home.z) ** 2 > 200 && !vis[w.cellAt(p.x, p.z)]);
  return options.length ? { ...options[ai.scoutCursor++ % options.length] } : null;
}

function advance(w: World, ai: AiState, c: Census, size: number): void {
  const me = ai.player;
  const cx = c.army.reduce((s, u) => s + u.x, 0) / c.army.length, cz = c.army.reduce((s, u) => s + u.z, 0) / c.army.length;
  const send = (x: number, z: number): void => {
    const ready = c.army.filter((u) => !u.target && !u.channel && u.orders[0]?.type !== 'ability');
    const lost = ready.filter((u) => { const o = u.orders[0]; return o?.type !== 'attack_move' || (o.x - x) ** 2 + (o.z - z) ** 2 > 14 * 14; });
    if (lost.length) execute(w, me, { type: 'attack_move', units: lost.map((u) => u.id), x, z });
  };
  const lane = w.map.lanes[ai.lane];
  // Lanes are written from start 0; the other side walks them backwards.
  const s0 = w.map.starts[0], s1 = w.map.starts[1];
  const fromFirst = (c.home.x - s0.x) ** 2 + (c.home.z - s0.z) ** 2 < (c.home.x - s1.x) ** 2 + (c.home.z - s1.z) ** 2;
  const points = lane ? (fromFirst ? lane.points : [...lane.points].reverse()) : [];
  if (ai.laneStep < points.length) {
    const p = points[ai.laneStep];
    const arrived = c.army.filter((u) => (u.x - p.x) ** 2 + (u.z - p.z) ** 2 < 8 * 8).reduce((s, u) => s + UNITS[u.def].supply, 0);
    // Better commanders gather at each waypoint; easy ones trickle in.
    if (arrived >= size * (ai.difficulty === 'easy' ? 0.3 : 0.65) || w.tick - ai.modeSince > secs(35) * (ai.laneStep + 1)) ai.laneStep++;
    send(p.x, p.z);
    return;
  }
  const t = ai.target;
  const gone = !t || (w.fog[me].visible[w.cellAt(t.x, t.z)] === 1 && !Object.values(w.state.players[me].memory).some((m) => Math.abs(m.x - t.x) < 1 && Math.abs(m.z - t.z) < 1));
  if (gone || (t && (t.x - cx) ** 2 + (t.z - cz) ** 2 < 9)) ai.target = pickTarget(w, ai, c);
  if (ai.target) send(ai.target.x, ai.target.z);
  else setMode(w, ai, 'economy');
}
