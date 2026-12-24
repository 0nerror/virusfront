import type { AudioDirector } from '../audio/director';
import type { CueId } from '../audio/sfx';
import { ABILITIES } from '../data/abilities';
import { BUILDINGS } from '../data/buildings';
import type { AbilityId, BuildingId, UnitId } from '../data/types';
import { UNITS } from '../data/units';
import type { Assets } from '../render/assets';
import { FLY_HEIGHT, GameView, type Ghost, type Highlight } from '../render/view';
import { placementProblem, type Command, type Result } from '../sim/commands';
import { type GameConfig, Simulation } from '../sim/simulation';
import type { Building, Entity, EntityId, SimEvent, Unit } from '../sim/state';
import type { World } from '../sim/world';
import type { Settings } from './storage';

export const ME = 0;
/** What the next left click means. */
export type Mode =
  | { type: 'select' } | { type: 'move' } | { type: 'attack' } | { type: 'repair' } | { type: 'rally' } | { type: 'scan' }
  | { type: 'ability'; ability: AbilityId } | { type: 'build'; def: BuildingId };

/** One running match: the simulation, its view, and everything the player has selected or is aiming. */
export class Session {
  readonly view: GameView;
  selected: EntityId[] = [];
  groups: EntityId[][] = Array.from({ length: 10 }, () => []);
  mode: Mode = { type: 'select' };
  hover: EntityId = 0;
  /** Ground point under the cursor. */
  cursor = { x: 0, z: 0 };
  cursorOnBoard = false;
  paused = false;
  speed = 1;
  lastAlert: { x: number; z: number } | null = null;
  buildMenu = false;
  /** Places to mark on the board and the minimap: lesson targets and mission goals. */
  guide: { x: number; z: number; r: number }[] = [];
  /** How often a control group has been recalled. */
  recalls = 0;
  onEvents: (e: SimEvent[]) => void = () => {};
  onNotice: (text: string) => void = () => {};
  private ghost: Ghost | null = null;
  ghostProblem: string | null = null;
  private ghostKey = '';

  constructor(canvas: HTMLCanvasElement, assets: Assets, readonly sim: Simulation, readonly config: GameConfig, private readonly settings: Settings, private readonly audio: () => AudioDirector | null) {
    this.view = new GameView(canvas, assets, sim.world, ME, settings.quality, settings.resolution);
    this.view.stage.shakeScale = settings.shake ? 1 : 0;
    const home = sim.world.cores(ME, false)[0] ?? [...sim.world.state.units.values()].find((u) => u.owner === ME);
    if (home) this.lookAt(home.x + 1, home.z + 1);
  }
  get world(): World { return this.sim.world; }
  get player() { return this.world.state.players[ME]; }

  lookAt(x: number, z: number): void { this.view.stage.target.set(x, 0, z); this.clampCamera(); }
  clampCamera(): void {
    const t = this.view.stage.target, S = this.world.map.size;
    t.x = Math.max(0, Math.min(S, t.x)); t.z = Math.max(0, Math.min(S, t.z));
    this.view.stage.span = Math.max(11, Math.min(46, this.view.stage.span));
  }

  cue(id: CueId): void { this.audio()?.sfx.play(id); }

  frame(dt: number): void {
    const s = this.sim, v = this.view;
    let alpha = this.lastAlpha;
    if (!this.paused) {
      const r = s.advance(dt * this.speed, () => v.beforeTick(), () => v.afterTick());
      alpha = this.lastAlpha = r.alpha;
      if (r.events.length) {
        v.handle(r.events);
        const st = v.stage;
        this.audio()?.handle(r.events, { player: ME, x: st.target.x, z: st.target.z, reach: (st.span * st.aspect) / 2, heard: (x, z) => this.world.fog[ME].visible[this.world.cellAt(x, z)] === 1 });
        this.onEvents(r.events);
      }
    }
    this.prune();
    this.updateGhost();
    const sel = this.units(), m = this.mode;
    let aim: Highlight['aim'] = null;
    if (this.cursorOnBoard && (m.type === 'ability' || m.type === 'scan')) {
      const a = m.type === 'ability' ? ABILITIES[m.ability] : null, from = a ? sel.find((u) => UNITS[u.def].ability === a.id) : undefined;
      aim = { ...this.cursor, radius: a ? a.radius : BUILDINGS.threat_intelligence_hub.scan!.radius, range: a?.range ?? 0, from: from ? { x: from.x, z: from.z } : null };
    } else if (this.cursorOnBoard && (m.type === 'attack' || m.type === 'move' || m.type === 'rally' || m.type === 'repair')) aim = { ...this.cursor, radius: 0, range: 0, from: null };
    v.render(alpha, dt, { selected: new Set(this.selected), hover: this.hover, ghost: this.cursorOnBoard ? this.ghost : null, aim, guide: this.guide, showBars: this.settings.healthBars }, this.paused);
  }
  private lastAlpha = 0;

  private updateGhost(): void {
    if (this.mode.type !== 'build') { this.ghost = null; this.ghostProblem = null; this.ghostKey = ''; return; }
    const def = this.mode.def, size = BUILDINGS[def].size, cx = Math.round(this.cursor.x - size / 2), cz = Math.round(this.cursor.z - size / 2);
    // Placement checks flood the local grid, so re-check only when the cell or the world moves on.
    const key = `${def},${cx},${cz},${Math.floor(this.world.tick / 5)},${this.world.state.buildings.size}`;
    if (key === this.ghostKey) return;
    this.ghostKey = key;
    this.ghostProblem = placementProblem(this.world, ME, def, cx, cz);
    this.ghost = { def, cx, cz, ok: !this.ghostProblem };
  }

  // ------------------------------------------------------------------ selection
  units(): Unit[] { const out: Unit[] = []; for (const id of this.selected) { const u = this.world.state.units.get(id); if (u && u.owner === ME) out.push(u); } return out; }
  building(): Building | null { const b = this.selected.length === 1 ? this.world.state.buildings.get(this.selected[0]) : undefined; return b && b.owner === ME ? b : null; }
  private known(id: EntityId): boolean {
    const e = this.world.entity(id);
    if (!e) return false;
    return e.kind === 'node' ? this.world.fog[ME].explored[this.world.cellAt(e.x, e.z)] === 1 : this.world.canSee(ME, e);
  }
  private prune(): void {
    if (this.selected.some((id) => !this.known(id))) this.select(this.selected.filter((id) => this.known(id)), false);
    if (this.hover && !this.known(this.hover)) this.hover = 0;
    for (const g of this.groups) for (let i = g.length; i--;) if (!this.world.entity(g[i])) g.splice(i, 1);
  }
  select(ids: EntityId[], sound = true): void {
    this.selected = ids;
    this.buildMenu = false;
    this.mode = { type: 'select' };
    if (sound && ids.length) this.cue('select');
  }
  /** Shift-click: add or remove, keeping only things that can be commanded together. */
  modify(ids: EntityId[]): void {
    const mine = (id: EntityId): boolean => this.world.state.units.get(id)?.owner === ME;
    const add = ids.filter(mine), keep = this.selected.filter(mine);
    if (!add.length) return;
    this.select(add.every((id) => keep.includes(id)) ? keep.filter((id) => !add.includes(id)) : [...new Set([...keep, ...add])]);
  }

  /** The thing under a screen point, using boxes that match the drawn models. Units win over structures. */
  pick(px: number, py: number): Entity | null {
    const ray = this.view.stage.ray(px, py), w = this.world;
    let best: Entity | null = null, bestT = Infinity;
    const test = (e: Entity, half: number, y0: number, y1: number, bias: number): void => {
      if (!this.known(e.id)) return;
      const t = rayBox(ray.origin, ray.direction, e.x - half, y0, e.z - half, e.x + half, y1, e.z + half);
      if (t !== null && t - bias < bestT) { best = e; bestT = t - bias; }
    };
    for (const u of w.state.units.values()) { const d = UNITS[u.def], y = this.view.terrain.heightAt(u.x, u.z) + (d.flying ? FLY_HEIGHT : 0); test(u, d.radius * 1.05, y, y + d.radius * 2.4, 40); }
    for (const b of w.state.buildings.values()) { const y = this.view.terrain.heightAt(b.x, b.z); test(b, b.size * 0.46, y, y + b.size * 0.55, 0); }
    for (const n of w.state.nodes.values()) { const y = this.view.terrain.heightAt(n.x, n.z); test(n, n.size * 0.5, y, y + 1, 0); }
    return best;
  }
  inBox(x0: number, y0: number, x1: number, y1: number): EntityId[] {
    const out: EntityId[] = [], st = this.view.stage;
    const hit = (e: Entity, h: number): boolean => { const p = st.project(e.x, this.view.terrain.heightAt(e.x, e.z) + h, e.z); return p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1; };
    for (const u of this.world.state.units.values()) if (u.owner === ME && hit(u, UNITS[u.def].flying ? FLY_HEIGHT + 0.4 : 0.5)) out.push(u.id);
    if (out.length) return out;
    for (const b of this.world.state.buildings.values()) if (b.owner === ME && hit(b, 1)) return [b.id];
    return out;
  }
  sameTypeOnScreen(def: UnitId): EntityId[] {
    const r = this.view.stage.canvas.getBoundingClientRect();
    return this.inBox(r.left, r.top, r.right, r.bottom).filter((id) => this.world.state.units.get(id)?.def === def);
  }

  // ------------------------------------------------------------------ orders
  issue(c: Command, quiet = false): Result {
    const r = this.sim.issue(ME, c);
    if (!r.ok) { this.cue('denied'); if (r.reason) this.onNotice(r.reason); } else if (!quiet) this.cue('order');
    return r;
  }

  /** Right click: whatever makes sense for the selection and what is under the cursor. */
  smart(x: number, z: number, target: Entity | null, queued: boolean): void {
    const w = this.world, b = this.building();
    if (b) {
      const node = target?.kind === 'node' ? target.id : 0;
      if (this.issue({ type: 'rally', building: b.id, x, z, target: node }).ok) this.view.ping(x, z, 'move');
      return;
    }
    const units = this.units();
    if (!units.length) return;
    const ids = units.map((u) => u.id), workers = units.filter((u) => UNITS[u.def].traits.includes('worker')), fixers = units.filter((u) => UNITS[u.def].repair);
    const others = (used: Unit[]): EntityId[] => { const s = new Set(used); return units.filter((u) => !s.has(u)).map((u) => u.id); };
    /** Sends the capable part of a mixed group to work and the rest alongside. */
    const split = (able: Unit[], c: (units: EntityId[]) => Command): boolean => {
      if (!able.length || !target) return false;
      if (!this.issue(c(able.map((u) => u.id))).ok) return true;
      this.view.ping(target.x, target.z, 'work');
      const rest = others(able);
      if (rest.length) this.issue({ type: 'move', units: rest, x, z, queued }, true);
      return true;
    };
    if (target?.kind === 'node' && split(workers, (u) => ({ type: 'gather', units: u, node: target.id, queued }))) return;
    if (target && target.kind !== 'node') {
      if (w.canTarget(ME, target)) { if (this.issue({ type: 'attack', units: ids, target: target.id, queued }).ok) this.view.ping(target.x, target.z, 'attack'); return; }
      if (target.owner === ME) {
        if (target.kind === 'building') {
          if (!target.built && split(workers, (u) => ({ type: 'resume', units: u, building: target.id, queued }))) return;
          const loaded = workers.filter((u) => u.cargo > 0 && BUILDINGS[target.def].dropoff.includes(u.cargoType));
          if (target.built && loaded.length && split(loaded, (u) => ({ type: 'return', units: u, queued }))) return;
        }
        if (target.hp < target.maxHp && split(fixers.filter((u) => u !== target), (u) => ({ type: 'repair', units: u, target: target.id, queued }))) return;
        if (target.kind === 'unit' && !this.selected.includes(target.id)) { if (this.issue({ type: 'follow', units: ids, target: target.id, queued }).ok) this.view.ping(target.x, target.z, 'move'); return; }
      }
    }
    // A structure remembered under the fog can still be marched on.
    const remembered = Object.values(w.state.players[ME].memory).some((m) => Math.abs(m.x - x) < m.size / 2 && Math.abs(m.z - z) < m.size / 2);
    if (this.issue({ type: remembered ? 'attack_move' : 'move', units: ids, x, z, queued }).ok) this.view.ping(x, z, remembered ? 'attack' : 'move');
  }

  /** Left click while aiming. Returns false if nothing was being aimed. */
  confirm(x: number, z: number, target: Entity | null, queued: boolean): boolean {
    const m = this.mode, ids = this.units().map((u) => u.id);
    let r: Result = { ok: false };
    switch (m.type) {
      case 'select': return false;
      case 'move': r = this.issue({ type: 'move', units: ids, x, z, queued }); if (r.ok) this.view.ping(x, z, 'move'); break;
      case 'attack':
        r = this.issue(target && this.world.canTarget(ME, target) ? { type: 'attack', units: ids, target: target.id, queued } : { type: 'attack_move', units: ids, x, z, queued });
        if (r.ok) this.view.ping(x, z, 'attack');
        break;
      case 'repair': if (target) r = this.issue({ type: 'repair', units: ids, target: target.id, queued }); else { this.onNotice('Choose something to repair'); this.cue('denied'); } break;
      case 'rally': { const b = this.building(); if (b) r = this.issue({ type: 'rally', building: b.id, x, z, target: target?.kind === 'node' ? target.id : 0 }); break; }
      case 'scan': { const b = this.building(); if (b) r = this.issue({ type: 'scan', building: b.id, x, z }, true); break; }
      case 'ability': r = this.issue({ type: 'ability', units: ids, ability: m.ability, target: target?.id, x, z, queued }); break;
      case 'build': {
        this.updateGhost();
        const g = this.ghost;
        if (!g) break;
        r = this.issue({ type: 'build', units: ids, def: m.def, cx: g.cx, cz: g.cz, queued: queued || undefined }, true);
        break;
      }
    }
    if (r.ok && !queued) { this.mode = { type: 'select' }; this.buildMenu = false; }
    return true;
  }
  cancelMode(): boolean {
    if (this.mode.type !== 'select') { this.mode = { type: 'select' }; return true; }
    if (this.buildMenu) { this.buildMenu = false; return true; }
    return false;
  }

  group(n: number, how: 'assign' | 'add' | 'recall'): void {
    const own = this.selected.filter((id) => { const e = this.world.combatant(id); return e?.owner === ME; });
    if (how === 'assign') { this.groups[n] = own; if (own.length) this.cue('click'); return; }
    if (how === 'add') { this.groups[n] = [...new Set([...this.groups[n], ...own])]; this.cue('click'); return; }
    const g = this.groups[n];
    if (!g.length) return;
    this.recalls++;
    const again = g.length === this.selected.length && g.every((id) => this.selected.includes(id));
    if (again) this.center(g); else this.select([...g]);
  }
  center(ids: EntityId[]): void {
    let x = 0, z = 0, n = 0;
    for (const id of ids) { const e = this.world.entity(id); if (e) { x += e.x; z += e.z; n++; } }
    if (n) this.lookAt(x / n, z / n);
  }
  idleWorkers(): Unit[] { const out: Unit[] = []; for (const u of this.world.state.units.values()) if (u.owner === ME && !u.orders.length && UNITS[u.def].traits.includes('worker')) out.push(u); return out; }
  private cycle = 0;
  nextIdleWorker(): void { const l = this.idleWorkers(); if (!l.length) return; const u = l[this.cycle++ % l.length]; this.select([u.id]); this.center([u.id]); }
  headquarters(): void { const c = this.world.cores(ME, false)[0]; if (c) { this.select([c.id]); this.center([c.id]); } }
  nextFactory(): void {
    const l = this.world.ownedBuildings(ME).filter((b) => !BUILDINGS[b.def].core && Object.values(UNITS).some((u) => u.producedAt.includes(b.def)));
    if (!l.length) { this.onNotice('No production structures yet'); return; }
    const b = l[(l.findIndex((x) => x.id === this.selected[0]) + 1) % l.length];
    this.select([b.id]);
  }
  builder(): void {
    const has = this.units().some((u) => UNITS[u.def].traits.includes('worker'));
    if (!has) {
      const all = [...this.world.state.units.values()].filter((u) => u.owner === ME && UNITS[u.def].traits.includes('worker'));
      const t = this.view.stage.target, idle = all.filter((u) => !u.orders.length), pool = idle.length ? idle : all;
      if (!pool.length) { this.onNotice('No Data Miners'); this.cue('denied'); return; }
      pool.sort((a, b) => (a.x - t.x) ** 2 + (a.z - t.z) ** 2 - (b.x - t.x) ** 2 - (b.z - t.z) ** 2);
      this.select([pool[0].id]);
    }
    this.buildMenu = true;
  }
  dispose(): void { this.view.dispose(); }
}

interface V3 { x: number; y: number; z: number }
function rayBox(o: V3, d: V3, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number | null {
  let a = -Infinity, b = Infinity;
  for (const [p, v, lo, hi] of [[o.x, d.x, x0, x1], [o.y, d.y, y0, y1], [o.z, d.z, z0, z1]]) {
    const t0 = (lo - p) / v, t1 = (hi - p) / v;
    a = Math.max(a, Math.min(t0, t1)); b = Math.min(b, Math.max(t0, t1));
  }
  return a <= b && b > 0 ? a : null;
}
