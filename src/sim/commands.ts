import { ABILITIES } from '../data/abilities';
import { BALANCE, secs } from '../data/balance';
import { BUILDINGS } from '../data/buildings';
import { FACTIONS } from '../data/factions';
import { TECHS } from '../data/tech';
import type { AbilityId, BuildingId, Cost, TechId, UnitId } from '../data/types';
import { UNITS } from '../data/units';
import { clearanceFor } from './nav';
import type { Building, EntityId, Order, Unit } from './state';
import type { World } from './world';

/** Every change a human or AI can make goes through one of these. */
export type Command =
  | { type: 'move' | 'attack_move'; units: EntityId[]; x: number; z: number; queued?: boolean }
  | { type: 'attack' | 'repair' | 'follow'; units: EntityId[]; target: EntityId; queued?: boolean }
  | { type: 'gather'; units: EntityId[]; node: EntityId; queued?: boolean }
  | { type: 'return'; units: EntityId[]; queued?: boolean }
  | { type: 'stop' | 'hold'; units: EntityId[] }
  | { type: 'build'; units: EntityId[]; def: BuildingId; cx: number; cz: number; queued?: boolean }
  | { type: 'resume'; units: EntityId[]; building: EntityId; queued?: boolean }
  | { type: 'ability'; units: EntityId[]; ability: AbilityId; target?: EntityId; x?: number; z?: number; queued?: boolean }
  | { type: 'autocast'; units: EntityId[]; on: boolean }
  | { type: 'train'; building: EntityId; unit: UnitId }
  | { type: 'cancel_train'; building: EntityId; index: number }
  | { type: 'research'; building: EntityId; tech: TechId }
  | { type: 'cancel_research'; building: EntityId; index: number }
  | { type: 'upgrade'; building: EntityId }
  | { type: 'cancel_build'; building: EntityId }
  | { type: 'rally'; building: EntityId; x: number; z: number; target?: EntityId }
  | { type: 'scan'; building: EntityId; x: number; z: number }
  /** Records the step of guided training the player has reached; -1 ends it. */
  | { type: 'training'; lesson: number }
  /** Pays Lockdown to push back its next deletion. */
  | { type: 'ransom' };

export const RANSOM_SECONDS = 90;
export interface Result { ok: boolean; reason?: string; id?: EntityId }
const OK: Result = { ok: true };
const no = (reason: string): Result => ({ ok: false, reason });

// ---------------------------------------------------------------------- cost and prerequisites
export function costProblem(w: World, owner: number, c: Cost): string | null {
  const p = w.state.players[owner];
  if (p.cpu < c.cpu) return `Needs ${Math.ceil(c.cpu - p.cpu)} more CPU`;
  if (p.data < c.data) return `Needs ${Math.ceil(c.data - p.data)} more DATA`;
  return null;
}
function pay(w: World, owner: number, c: Cost): void { const p = w.state.players[owner]; p.cpu -= c.cpu; p.data -= c.data; }
function refund(w: World, owner: number, c: Cost, share = 1): void {
  const p = w.state.players[owner];
  p.cpu += Math.floor(c.cpu * share); p.data += Math.floor(c.data * share);
}
function missing(w: World, owner: number, req: readonly BuildingId[]): string | null {
  for (const r of req) if (w.ownedBuildings(owner, r).length === 0) return `Requires ${BUILDINGS[r].name}`;
  return null;
}

/** Why `unit` cannot be queued here right now, or null. The HUD shows this text on disabled buttons. */
export function trainProblem(w: World, b: Building, unit: UnitId): string | null {
  const d = UNITS[unit], f = FACTIONS[w.state.players[b.owner].faction];
  if (!d || !f.units.includes(unit) || !d.producedAt.includes(b.def)) return 'Not produced here';
  if (!b.built) return 'Under construction';
  const req = missing(w, b.owner, d.requires);
  if (req) return req;
  if (b.queue.length >= BALANCE.queueMax) return 'Queue is full';
  const cost = costProblem(w, b.owner, d.cost);
  if (cost) return cost;
  const used = w.supplyUsed(b.owner), cap = w.supplyCap(b.owner);
  if (used + d.supply > cap) return cap >= BALANCE.supplyMax ? 'Bandwidth limit reached' : 'Needs more Bandwidth: build a Network Relay';
  return null;
}

export function researchProblem(w: World, b: Building, tech: TechId): string | null {
  const t = TECHS[tech], p = w.state.players[b.owner];
  if (!t || t.at !== b.def || p.faction !== 'system_defense') return 'Not researched here';
  if (!b.built) return 'Under construction';
  if (p.techs.includes(tech)) return 'Already researched';
  const pending = new Set<TechId>();
  for (const o of w.state.buildings.values()) if (o.owner === b.owner) for (const r of o.research) pending.add(r.tech);
  if (pending.has(tech)) return 'Already in progress';
  for (const r of t.requires) {
    // A prerequisite queued earlier in this same building will finish first.
    if (!p.techs.includes(r) && !b.research.some((q) => q.tech === r)) return `Requires ${TECHS[r].name}`;
  }
  if (b.research.length >= BALANCE.queueMax) return 'Queue is full';
  return costProblem(w, b.owner, t.cost);
}

export function upgradeProblem(w: World, b: Building): string | null {
  const up = BUILDINGS[b.def].upgrade;
  if (!up) return 'No upgrade available';
  if (!b.built) return 'Under construction';
  if (b.level > 1) return 'Already upgraded';
  if (b.upgrading) return 'Upgrade in progress';
  return missing(w, b.owner, ['security_operations_center']) ?? costProblem(w, b.owner, up.cost);
}

/** Faction and prerequisite checks for the build menu, without a location. */
export function buildProblem(w: World, owner: number, def: BuildingId): string | null {
  const d = BUILDINGS[def];
  if (!d || !FACTIONS[w.state.players[owner].faction].buildings.includes(def)) return 'Not available';
  return missing(w, owner, d.requires) ?? costProblem(w, owner, d.cost);
}

/** Why a structure cannot stand here, or null. Used by the placement ghost and by the command itself. */
export function placementProblem(w: World, owner: number, def: BuildingId, cx: number, cz: number): string | null {
  const d = BUILDINGS[def], S = w.map.size, f = w.fog[owner];
  if (!Number.isInteger(cx) || !Number.isInteger(cz) || cx < 0 || cz < 0 || cx + d.size > S || cz + d.size > S) return 'Outside the board';
  const virulent = w.state.players[owner].faction === 'virulence';
  const h0 = w.map.height[cz * S + cx];
  let explored = true, visible = true;
  for (let z = cz; z < cz + d.size; z++) for (let x = cx; x < cx + d.size; x++) {
    const i = z * S + x;
    if (!f.explored[i]) explored = false;
    if (!f.visible[i]) visible = false;
  }
  if (!explored) return 'Unexplored';
  if (!visible) return 'Needs vision';
  for (let z = cz; z < cz + d.size; z++) for (let x = cx; x < cx + d.size; x++) {
    const i = z * S + x;
    if (!w.nav.pass[0][i]) return 'Blocked';
    if (w.map.noBuild[i]) return 'Cannot build on roads, ramps or bridges';
    if (Math.abs(w.map.height[i] - h0) > 0.01) return 'Uneven ground';
    if (!virulent && w.state.corruption[i] > 0.5) return 'Corrupted ground';
  }
  const x = cx + d.size / 2, z = cz + d.size / 2;
  if (d.core) {
    for (const n of w.state.nodes.values()) if (w.edgeDistance(n.x, n.z, { ...PROBE, x, z, size: d.size }) < BALANCE.minCoreToNode + 1) return 'Too close to resources';
  } else {
    let covered = false;
    for (const b of w.state.buildings.values()) {
      const cov = BUILDINGS[b.def].coverage;
      if (cov && b.owner === owner && b.built && (b.x - x) ** 2 + (b.z - z) ** 2 <= cov * cov) { covered = true; break; }
    }
    if (!covered) return 'Outside build coverage: extend it with a Network Relay';
  }
  let occupied = false;
  w.spatial.near(x, z, d.size, (u) => {
    if (w.hostile(owner, u.owner) && !w.unitDef(u).flying && w.canTarget(owner, u) && Math.abs(u.x - x) < d.size / 2 && Math.abs(u.z - z) < d.size / 2) occupied = true;
  });
  if (occupied) return 'Enemy in the way';
  if (w.nav.wouldSeal(cx, cz, d.size)) return 'Would block a path';
  return null;
}
const PROBE = { kind: 'building', id: 0, owner: -1, def: 'command_kernel', cx: 0, cz: 0, hp: 1, maxHp: 1, built: true, progress: 1, builders: 0, queue: [], research: [], rally: null, level: 1, upgrading: null, readyAt: 0, target: 0, scanReadyAt: 0, shield: 0, lastHit: 0, lockedUntil: 0, tag: '' } as unknown as Building;

// ---------------------------------------------------------------------- group destinations
/** One distinct reachable slot per unit around x,z, matched so units keep their relative positions. */
export function formation(w: World, units: Unit[], x: number, z: number): Map<EntityId, { x: number; z: number }> {
  const out = new Map<EntityId, { x: number; z: number }>();
  if (units.length === 1) { out.set(units[0].id, { x, z }); return out; }
  for (const flying of [false, true]) {
    const group = units.filter((u) => w.unitDef(u).flying === flying);
    if (!group.length) continue;
    const maxR = Math.max(...group.map((u) => w.unitDef(u).radius));
    const c = clearanceFor(maxR), gap = Math.max(1, maxR * 2.3);
    const region = flying ? 0 : w.nav.regionAt(x, z, c);
    const slots: { x: number; z: number }[] = [];
    for (let ring = 0; slots.length < group.length && ring < 24; ring++) {
      for (let dz = -ring; dz <= ring; dz++) for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
        const sx = x + dx * gap, sz = z + dz * gap;
        if (sx < 2 || sz < 2 || sx > w.map.size - 2 || sz > w.map.size - 2) continue;
        if (!flying && (!w.nav.walkable(sx, sz, c) || (region && w.nav.regionAt(sx, sz, c) !== region))) continue;
        slots.push({ x: sx, z: sz });
      }
    }
    if (slots.length > group.length) {
      slots.sort((a, b) => (a.x - x) ** 2 + (a.z - z) ** 2 - ((b.x - x) ** 2 + (b.z - z) ** 2));
      slots.length = group.length;
    }
    // Sort units and slots along the travel axis, then across it, so lines do not cross.
    const mx = group.reduce((s, u) => s + u.x, 0) / group.length, mz = group.reduce((s, u) => s + u.z, 0) / group.length;
    let ax = x - mx, az = z - mz;
    const len = Math.sqrt(ax * ax + az * az) || 1;
    ax /= len; az /= len;
    const along = (p: { x: number; z: number }): number => p.x * ax + p.z * az;
    const across = (p: { x: number; z: number }): number => -p.x * az + p.z * ax;
    const row = Math.max(1, Math.ceil(Math.sqrt(group.length)));
    const arrange = <T extends { x: number; z: number }>(list: T[]): T[] => {
      const sorted = [...list].sort((a, b) => along(b) - along(a));
      const res: T[] = [];
      for (let i = 0; i < sorted.length; i += row) res.push(...sorted.slice(i, i + row).sort((a, b) => across(a) - across(b)));
      return res;
    };
    const us = arrange(group), ss = arrange(slots);
    us.forEach((u, i) => out.set(u.id, ss[i] ?? { x, z }));
  }
  return out;
}

// ---------------------------------------------------------------------- execution
export function execute(w: World, owner: number, c: Command): Result {
  if (w.state.players[owner]?.defeated && !w.state.players[owner].scripted) return no('Defeated');
  switch (c.type) {
    case 'ransom': {
      const f = w.state.mode.flags, p = w.state.players[owner];
      if (!f.deadline) return no('No ransom is being demanded');
      if (p.cpu < f.price) return no(`Needs ${Math.ceil(f.price - p.cpu)} more CPU`);
      p.cpu -= f.price; w.state.players[1].cpu += f.price;
      f.deadline += secs(RANSOM_SECONDS); f.warned = 0; f.paid++; f.price += 150;
      return OK;
    }
    case 'training': {
      const f = w.state.mode.flags;
      if (!f.training) return no('No training in progress');
      f.lesson = Math.max(-1, Math.floor(c.lesson));
      return OK;
    }
    case 'train': case 'cancel_train': case 'research': case 'cancel_research': case 'upgrade': case 'cancel_build': case 'rally': case 'scan':
      return buildingCommand(w, owner, c);
    default: return unitCommand(w, owner, c);
  }
}

type BuildingCommand = Extract<Command, { building: EntityId }>;
function buildingCommand(w: World, owner: number, c: Exclude<BuildingCommand, { type: 'resume' }>): Result {
  const b = w.state.buildings.get(c.building);
  if (!b || b.owner !== owner) return no('Not your structure');
  switch (c.type) {
    case 'train': {
      const p = trainProblem(w, b, c.unit);
      if (p) return no(p);
      const d = UNITS[c.unit];
      pay(w, owner, d.cost);
      b.queue.push({ unit: c.unit, progress: 0, total: d.buildTime, cost: { ...d.cost } });
      return OK;
    }
    case 'cancel_train': {
      const [q] = Number.isInteger(c.index) && c.index >= 0 ? b.queue.splice(c.index, 1) : [];
      if (!q) return no('Nothing to cancel');
      refund(w, owner, q.cost);
      return OK;
    }
    case 'research': {
      const p = researchProblem(w, b, c.tech);
      if (p) return no(p);
      pay(w, owner, TECHS[c.tech].cost);
      b.research.push({ tech: c.tech, progress: 0, total: TECHS[c.tech].time });
      return OK;
    }
    case 'cancel_research': {
      const [r] = Number.isInteger(c.index) && c.index >= 0 ? b.research.splice(c.index, 1) : [];
      if (!r) return no('Nothing to cancel');
      refund(w, owner, TECHS[r.tech].cost);
      // Anything queued behind it that depended on it is cancelled and refunded too.
      for (let i = 0; i < b.research.length;) {
        const t = TECHS[b.research[i].tech];
        const ok = t.requires.every((x) => w.hasTech(owner, x) || b.research.slice(0, i).some((y) => y.tech === x));
        if (ok) i++; else { b.research.splice(i, 1); refund(w, owner, t.cost); }
      }
      return OK;
    }
    case 'upgrade': {
      const p = upgradeProblem(w, b);
      if (p) return no(p);
      const up = BUILDINGS[b.def].upgrade!;
      pay(w, owner, up.cost);
      b.upgrading = { progress: 0, total: up.time };
      return OK;
    }
    case 'cancel_build': {
      if (b.built) return no('Already built');
      refund(w, owner, BUILDINGS[b.def].cost, b.progress === 0 ? 1 : BALANCE.constructionRefund);
      w.removeBuilding(b);
      // Free the site now: more commands can arrive before the next tick, or while paused.
      w.nav.rebuild(); w.navDirty = false;
      return OK;
    }
    case 'rally':
      if (!FACTIONS[w.state.players[owner].faction].units.some((u) => UNITS[u].producedAt.includes(b.def))) return no('Produces no units');
      if (!inside(w, c.x, c.z)) return no('Outside the board');
      b.rally = { x: c.x, z: c.z, target: c.target ?? 0 };
      return OK;
    case 'scan': {
      const s = BUILDINGS[b.def].scan;
      if (!s || !b.built) return no('Cannot scan');
      if (b.lockedUntil > w.tick) return no('Structure is locked');
      if (b.scanReadyAt > w.tick) return no('Recharging');
      if (!inside(w, c.x, c.z)) return no('Outside the board');
      const dur = s.duration * (w.hasTech(owner, 'behavioral_analysis') ? 1.5 : 1);
      w.state.zones.push({ id: w.newId(), type: 'scan', owner, x: c.x, z: c.z, r: s.radius, until: w.tick + secs(dur), pool: 0 });
      b.scanReadyAt = w.tick + secs(s.cooldown);
      w.emit({ type: 'ability', ability: 'deep_scan', caster: b.id, x: b.x, z: b.z, tx: c.x, tz: c.z, radius: s.radius });
      return OK;
    }
  }
}

const inside = (w: World, x: number, z: number): boolean => Number.isFinite(x) && Number.isFinite(z) && x >= 0 && z >= 0 && x < w.map.size && z < w.map.size;

function unitCommand(w: World, owner: number, c: Exclude<Command, Exclude<BuildingCommand, { type: 'resume' }> | { type: 'training' | 'ransom' }>): Result {
  const units: Unit[] = [];
  for (const id of new Set(c.units)) {
    const u = w.state.units.get(id);
    if (u && u.owner === owner) units.push(u);
  }
  if (!units.length) return no('No units');
  const queued = 'queued' in c && c.queued === true;
  const give = (list: Unit[], order: (u: Unit) => Order, reason: string): Result => {
    if (!list.length) return no(reason);
    for (const u of list) w.setOrder(u, order(u), queued);
    return OK;
  };
  const workers = (): Unit[] => units.filter((u) => UNITS[u.def].traits.includes('worker'));
  switch (c.type) {
    case 'move': case 'attack_move': {
      if (!inside(w, c.x, c.z)) return no('Outside the board');
      const slots = formation(w, units, c.x, c.z);
      return give(units, (u) => ({ type: c.type, ...slots.get(u.id)! }), 'No units');
    }
    case 'attack': {
      const t = w.combatant(c.target);
      if (!t || !w.canTarget(owner, t)) return no('Invalid target');
      const air = t.kind === 'unit' && UNITS[t.def].flying;
      return give(units.filter((u) => { const wp = UNITS[u.def].weapon; return wp && (air ? wp.air : wp.ground); }), () => ({ type: 'attack', target: t.id }), air ? 'Cannot hit air units' : 'Cannot attack');
    }
    case 'follow': {
      const t = w.state.units.get(c.target);
      if (!t || w.hostile(owner, t.owner)) return no('Invalid target');
      return give(units.filter((u) => u.id !== t.id), () => ({ type: 'follow', target: t.id }), 'Cannot follow itself');
    }
    case 'repair': {
      const t = w.combatant(c.target);
      if (!t || w.hostile(owner, t.owner)) return no('Invalid target');
      if (t.kind === 'building' && !t.built) return give(workers(), () => ({ type: 'build', building: t.id }), 'Only workers can build');
      if (t.hp >= t.maxHp) return no('Not damaged');
      return give(units.filter((u) => UNITS[u.def].repair && u.id !== t.id), () => ({ type: 'repair', target: t.id }), 'Cannot repair');
    }
    case 'gather': {
      const n = w.state.nodes.get(c.node);
      if (!n) return no('Nothing to gather');
      return give(workers(), () => ({ type: 'gather', node: n.id }), 'Only workers can gather');
    }
    case 'return': return give(workers().filter((u) => u.cargo > 0), () => ({ type: 'return' }), 'Nothing to return');
    case 'stop':
      for (const u of units) { u.orders = []; w.resetMotion(u); u.homeX = u.x; u.homeZ = u.z; }
      return OK;
    case 'hold':
      for (const u of units) { u.orders = [{ type: 'hold' }]; w.resetMotion(u); }
      return OK;
    case 'build': {
      const ws = workers();
      if (!ws.length) return no('Only workers can build');
      const p = buildProblem(w, owner, c.def) ?? placementProblem(w, owner, c.def, c.cx, c.cz);
      if (p) return no(p);
      pay(w, owner, BUILDINGS[c.def].cost);
      const b = w.addBuilding(c.def, owner, c.cx, c.cz, false);
      w.nav.rebuild(); w.navDirty = false;
      w.emit({ type: 'placed', id: b.id, owner, def: b.def });
      for (const u of ws) w.setOrder(u, { type: 'build', building: b.id }, queued);
      return { ok: true, id: b.id };
    }
    case 'resume': {
      const b = w.state.buildings.get(c.building);
      if (!b || b.owner !== owner || b.built) return no('Nothing to build');
      return give(workers(), () => ({ type: 'build', building: b.id }), 'Only workers can build');
    }
    case 'autocast': for (const u of units) u.autocast = c.on; return OK;
    case 'ability': {
      const a = ABILITIES[c.ability];
      if (!a) return no('Unknown ability');
      const able = units.filter((u) => UNITS[u.def].ability === c.ability);
      if (!able.length) return no('No unit has this ability');
      const ready = able.filter((u) => u.abilityReadyAt <= w.tick);
      if (!ready.length) return no('Recharging');
      let x = c.x ?? 0, z = c.z ?? 0;
      const target = c.target ?? 0;
      if (a.target === 'enemy_unit' || a.target === 'enemy_building') {
        const t = w.combatant(target);
        if (!t || !w.canTarget(owner, t) || t.kind !== (a.target === 'enemy_unit' ? 'unit' : 'building')) return no(a.target === 'enemy_unit' ? 'Needs an enemy unit' : 'Needs an enemy structure');
        x = t.x; z = t.z;
      } else if (a.target === 'ground') { if (c.x === undefined || c.z === undefined || !inside(w, x, z)) return no('Needs a location'); }
      // Self abilities fire for everyone; targeted ones use the closest ready unit so casts are not wasted.
      const casters = a.target === 'self' ? ready : [ready.reduce((p, u) => ((u.x - x) ** 2 + (u.z - z) ** 2 < (p.x - x) ** 2 + (p.z - z) ** 2 ? u : p))];
      for (const u of casters) {
        const order: Order = { type: 'ability', ability: a.id, target, x, z };
        if (queued) w.setOrder(u, order, true);
        else { u.orders.unshift(order); w.resetMotion(u); }
      }
      return OK;
    }
  }
}
