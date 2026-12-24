import { ABILITIES } from '../data/abilities';
import { BALANCE, secs } from '../data/balance';
import { BUILDINGS } from '../data/buildings';
import { getMap, type GameMap } from '../data/maps';
import type { BuildingDef, BuildingId, NodeId, TechId, UnitDef, UnitId, WeaponDef } from '../data/types';
import { UNITS } from '../data/units';
import { Fog, updateFog } from './fog';
import { clearanceFor, NavGrid } from './nav';
import { SpatialGrid } from './spatial';
import type { Building, Entity, EntityId, GameState, Order, ResourceNode, SimEvent, Unit } from './state';

/** Serializable state plus the derived indexes systems need. Systems are functions over a World. */
/** Tag of a structure under enemy seal: it does nothing, cannot be targeted, and can be recovered by standing beside it. */
export const SEIZED = 'seized';

export class World {
  readonly map: GameMap;
  readonly nav: NavGrid;
  readonly spatial: SpatialGrid;
  readonly fog: Fog[];
  events: SimEvent[] = [];
  navDirty = false;

  constructor(readonly state: GameState) {
    this.map = getMap(state.map);
    this.nav = new NavGrid(this.map);
    this.spatial = new SpatialGrid(this.map.size);
    this.fog = state.players.map(() => new Fog(this.map.size));
    for (const n of state.nodes.values()) this.nav.setRect(n.cx, n.cz, n.size, 1);
    for (const b of state.buildings.values()) this.nav.setRect(b.cx, b.cz, b.size, 1);
    this.nav.rebuild();
    this.spatial.rebuild(state.units.values());
  }

  get tick(): number { return this.state.tick; }
  emit(e: SimEvent): void { this.events.push(e); }
  refreshFog(): void { updateFog(this); }
  newId(): number { return this.state.nextId++; }

  // ------------------------------------------------------------------ lookup
  entity(id: EntityId): Entity | undefined {
    return this.state.units.get(id) ?? this.state.buildings.get(id) ?? this.state.nodes.get(id);
  }
  /** A unit or building that can be fought or repaired. */
  combatant(id: EntityId): Unit | Building | undefined { return this.state.units.get(id) ?? this.state.buildings.get(id); }
  unitDef(u: Unit): UnitDef { return UNITS[u.def]; }
  buildingDef(b: Building): BuildingDef { return BUILDINGS[b.def]; }
  cellAt(x: number, z: number): number {
    const S = this.map.size;
    return Math.max(0, Math.min(S - 1, Math.floor(z))) * S + Math.max(0, Math.min(S - 1, Math.floor(x)));
  }
  hostile(a: number, b: number): boolean {
    return a >= 0 && b >= 0 && a !== b && this.state.players[a].team !== this.state.players[b].team;
  }
  hasTech(owner: number, t: TechId): boolean { return owner >= 0 && this.state.players[owner].techs.includes(t); }
  ownedBuildings(owner: number, def?: BuildingId, builtOnly = true): Building[] {
    const out: Building[] = [];
    for (const b of this.state.buildings.values()) if (b.owner === owner && (!def || b.def === def) && (!builtOnly || b.built)) out.push(b);
    return out;
  }
  cores(owner: number, builtOnly = true): Building[] {
    return this.ownedBuildings(owner, undefined, builtOnly).filter((b) => BUILDINGS[b.def].core);
  }

  // ------------------------------------------------------------------ geometry
  /** Distance from a point to an entity's edge: circle for units, square for structures and nodes. */
  edgeDistance(x: number, z: number, e: Entity): number {
    if (e.kind === 'unit') {
      const dx = e.x - x, dz = e.z - z;
      return Math.max(0, Math.sqrt(dx * dx + dz * dz) - this.unitDef(e).radius);
    }
    const h = e.size / 2, dx = Math.max(0, Math.abs(e.x - x) - h), dz = Math.max(0, Math.abs(e.z - z) - h);
    return Math.sqrt(dx * dx + dz * dz);
  }
  /** Edge-to-edge gap between a unit and another entity. */
  gap(u: Unit, e: Entity): number { return Math.max(0, this.edgeDistance(u.x, u.z, e) - this.unitDef(u).radius); }

  // ------------------------------------------------------------------ derived stats
  vision(e: Unit | Building): number {
    const v = e.kind === 'unit' ? UNITS[e.def].vision : BUILDINGS[e.def].vision;
    return v + (this.hasTech(e.owner, 'behavioral_analysis') ? 2 : 0);
  }
  detection(e: Unit | Building): number {
    const heuristic = this.hasTech(e.owner, 'heuristic_analysis');
    if (e.kind === 'unit') return Math.max(UNITS[e.def].detect, heuristic ? 2.5 : 0);
    return Math.max(BUILDINGS[e.def].detect, heuristic && e.def === 'firewall_array' ? 7 : 0);
  }
  range(e: Unit | Building, wp: WeaponDef): number {
    if (e.kind === 'building') return wp.range + (e.level > 1 ? BUILDINGS[e.def].upgrade!.range : 0);
    return wp.range + (wp.range >= 3 && this.hasTech(e.owner, 'deep_packet_inspection') ? 1 : 0);
  }
  speed(u: Unit): number {
    if (u.rootedUntil > this.tick || u.channel) return 0;
    const def = this.unitDef(u);
    let s = def.speed;
    if (u.hasteUntil > this.tick) s *= u.hasteBy;
    if (u.slowUntil > this.tick) s *= u.slowBy;
    if (!def.flying && this.state.corruption[this.cellAt(u.x, u.z)] > 0.5) {
      s *= this.state.players[u.owner].faction === 'virulence' ? BALANCE.corruptionSpeed : BALANCE.corruptionSlow;
    }
    return s;
  }
  maxShield(e: Unit | Building): number {
    const quantum = this.hasTech(e.owner, 'quantum_encryption');
    if (e.kind === 'unit') return quantum ? 25 : 0;
    if (!e.built) return 0;
    const node = this.encryptionCover(e);
    return node ? BUILDINGS.encryption_node.aura!.shield * (quantum ? 2 : 1) : 0;
  }
  encryptionCover(b: Building): boolean {
    const r = BUILDINGS.encryption_node.aura!.radius;
    for (const n of this.state.buildings.values()) {
      if (n.def !== 'encryption_node' || n.owner !== b.owner || !n.built || n.lockedUntil > this.tick) continue;
      if ((n.x - b.x) ** 2 + (n.z - b.z) ** 2 <= r * r) return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ supply
  supplyCap(owner: number): number {
    let s = 0;
    for (const b of this.state.buildings.values()) if (b.owner === owner && b.built) s += BUILDINGS[b.def].supply;
    return Math.min(BALANCE.supplyMax, s);
  }
  /** Bandwidth in use, counting every queued unit so production can never exceed the cap. */
  supplyUsed(owner: number): number {
    let s = 0;
    for (const u of this.state.units.values()) if (u.owner === owner) s += UNITS[u.def].supply;
    for (const b of this.state.buildings.values()) if (b.owner === owner) for (const q of b.queue) s += UNITS[q.unit].supply;
    return s;
  }

  // ------------------------------------------------------------------ visibility
  /** Hidden by its own nature, regardless of who is looking. */
  concealed(u: Unit): boolean {
    if (u.revealedUntil > this.tick || u.tracedUntil > this.tick) return false;
    return u.shroudUntil > this.tick || UNITS[u.def].traits.includes('cloak');
  }
  detectedBy(player: number, e: Entity): boolean { return this.fog[player].detected[this.cellAt(e.x, e.z)] === 1; }
  canSee(player: number, e: Entity): boolean {
    if (e.owner >= 0 && !this.hostile(player, e.owner)) return true;
    const vis = this.fog[player].visible, S = this.map.size;
    if (e.kind === 'unit') {
      if (!vis[this.cellAt(e.x, e.z)]) return false;
      return !this.concealed(e) || this.detectedBy(player, e);
    }
    for (let z = e.cz; z < e.cz + e.size; z++) for (let x = e.cx; x < e.cx + e.size; x++) if (vis[z * S + x]) return true;
    return false;
  }
  /** True while a disguised unit still reads as friendly to `player`. */
  fooled(player: number, e: Entity): boolean {
    return e.kind === 'unit' && this.hostile(player, e.owner) && UNITS[e.def].traits.includes('disguise')
      && e.revealedUntil <= this.tick && e.tracedUntil <= this.tick && !this.detectedBy(player, e);
  }
  /** What `player` believes this entity is. The renderer and HUD must use this, never e.def directly. */
  apparent(player: number, e: Entity): { def: Entity['def']; owner: number } {
    return this.fooled(player, e) ? { def: 'data_miner', owner: player } : { def: e.def, owner: e.owner };
  }
  canTarget(player: number, e: Entity): boolean {
    return e.kind !== 'node' && !(e.kind === 'building' && e.tag === SEIZED) && this.hostile(player, e.owner) && this.canSee(player, e) && !this.fooled(player, e);
  }

  // ------------------------------------------------------------------ creation and removal
  spawnUnit(def: UnitId, owner: number, x: number, z: number, tag = ''): Unit {
    const d = UNITS[def];
    if (!d.flying) {
      const c = clearanceFor(d.radius), free = this.nav.walkable(x, z, c) ? { x, z } : this.nav.nearestFree(x, z, c);
      if (free) { x = free.x; z = free.z; }
    }
    const u: Unit = {
      id: this.newId(), kind: 'unit', def, owner, x, z, hp: d.hp, maxHp: d.hp, facing: 0, vx: 0, vz: 0, orders: [], homeX: x, homeZ: z,
      moving: false, path: [], pathIdx: 0, goal: null, aimX: x, aimZ: z, needPath: false, needPathSince: 0, pathVersion: 0, stuck: 0, probeX: x, probeZ: z,
      readyAt: 0, abilityReadyAt: this.tick + (d.ability ? secs(ABILITIES[d.ability].cooldown * 0.25) : 0),
      autocast: this.state.ai.some((a) => a.player === owner) || this.state.players[owner].scripted, target: 0,
      shield: 0, lastHit: -1e6, lastHitBy: 0, rootedUntil: 0, rootImmuneUntil: 0, slowUntil: 0, slowBy: 1, hasteUntil: 0, hasteBy: 1,
      overclockUntil: 0, wardUntil: 0, tracedUntil: 0, shroudUntil: 0, revealedUntil: 0, channel: null, adapt: {},
      cargo: 0, cargoType: 'cpu', mining: 0, workAt: 0, tag,
    };
    this.state.units.set(u.id, u);
    return u;
  }

  addBuilding(def: BuildingId, owner: number, cx: number, cz: number, built: boolean, tag = ''): Building {
    const d = BUILDINGS[def], maxHp = Math.round(d.hp * (this.hasTech(owner, 'kernel_hardening') ? 1.25 : 1));
    const b: Building = {
      id: this.newId(), kind: 'building', def, owner, cx, cz, size: d.size, x: cx + d.size / 2, z: cz + d.size / 2,
      hp: built ? maxHp : Math.round(maxHp * 0.1), maxHp, built, progress: built ? 1 : 0, builders: 0, queue: [], research: [], rally: null,
      level: 1, upgrading: null, readyAt: 0, target: 0, scanReadyAt: 0, shield: 0, lastHit: -1e6, lockedUntil: 0, tag,
    };
    this.state.buildings.set(b.id, b);
    this.nav.setRect(cx, cz, d.size, 1);
    this.navDirty = true;
    return b;
  }

  addNode(def: NodeId, cx: number, cz: number): ResourceNode {
    const amount = BALANCE.nodeAmount[def];
    const n: ResourceNode = { id: this.newId(), kind: 'node', def, owner: -1, cx, cz, size: 2, x: cx + 1, z: cz + 1, hp: 1, maxHp: 1, amount };
    this.state.nodes.set(n.id, n);
    this.nav.setRect(cx, cz, 2, 1);
    this.navDirty = true;
    return n;
  }

  removeBuilding(b: Building): void {
    this.state.buildings.delete(b.id);
    this.nav.setRect(b.cx, b.cz, b.size, 0);
    this.navDirty = true;
  }
  removeNode(n: ResourceNode): void {
    this.state.nodes.delete(n.id);
    this.nav.setRect(n.cx, n.cz, n.size, 0);
    this.navDirty = true;
  }

  // ------------------------------------------------------------------ orders
  setOrder(u: Unit, order: Order, queued: boolean): void {
    if (queued && u.orders.length > 0 && u.orders[0].type !== 'hold') {
      if (u.orders.length < 16) u.orders.push(order);
      return;
    }
    u.orders = [order];
    this.resetMotion(u);
  }
  finishOrder(u: Unit): void {
    u.orders.shift();
    this.resetMotion(u);
    u.homeX = u.x; u.homeZ = u.z;
  }
  resetMotion(u: Unit): void {
    u.moving = false; u.path = []; u.pathIdx = 0; u.goal = null; u.needPath = false; u.stuck = 0; u.target = 0; u.workAt = 0; u.mining = 0;
    u.channel = null;
  }
}
