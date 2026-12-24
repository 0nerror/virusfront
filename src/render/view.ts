import * as THREE from 'three';
import { BUILDINGS } from '../data/buildings';
import { memorySectors, sealProgress } from '../sim/missions';
import { FACTIONS } from '../data/factions';
import type { BuildingId, DefId, UnitId } from '../data/types';
import { UNITS } from '../data/units';
import type { Building, EntityId, SimEvent, Unit } from '../sim/state';
import type { World } from '../sim/world';
import type { Assets } from './assets';
import { Effects, type FxId } from './effects';
import { ModelBatches, shared } from './instances';
import { pose, type PoseInput } from './pose';
import { Stage, type Quality } from './stage';
import { Terrain } from './terrain';

/** Kit models are authored at one unit per meter; this fits each to its simulation radius. */
export const UNIT_SCALE: Record<UnitId, number> = {
  data_miner: 0.62, spam_blocker: 0.72, firewall_trooper: 0.8, port_scanner: 0.62, umbrella_interceptor: 0.66, quarantine_drone: 0.92, patch_bot: 0.72,
  packet_sniffer: 0.62, sandbox_unit: 0.98, rootkit_hunter: 0.84, ddos_sinkhole: 0.98,
  worm_runner: 0.52, infection_brood: 0.78, malware_spore: 0.8, encryptor: 0.68, cipher_siege: 0.98, ransom_drone: 0.95,
  rootkit_stalker: 0.68, phantom_manta: 0.68, trojan_probe: 0.72, zero_hydra: 0.7, zero_titan: 1.06, zero_wraith: 0.62,
};
export const FLY_HEIGHT = 1.7;

interface Track {
  px: number; pz: number; x: number; z: number; tick: number;
  facing: number; bank: number; walked: number; gait: number; recoil: number; flash: number; hp: number; y: number; seen: number; aim: number;
}
interface Corpse { def: DefId; x: number; y: number; z: number; facing: number; scale: number; age: number; life: number; tint: THREE.Color; strength: number; building: boolean }

const BLUE = new THREE.Color(0x49c6ff), RED = new THREE.Color(0xff5a48), GREEN = new THREE.Color(0x58f08a), AMBER = new THREE.Color(0xffb347), WHITE = new THREE.Color(1, 1, 1), BLACK = new THREE.Color(0, 0, 0), VIOLET = new THREE.Color(0xb98aff);
const TEAM = Object.fromEntries(Object.values(FACTIONS).map((f) => [f.id, new THREE.Color(f.color)])) as Record<string, THREE.Color>;
const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

export interface Ghost { def: BuildingId; cx: number; cz: number; ok: boolean }
export interface Highlight { selected: ReadonlySet<EntityId>; hover: EntityId; ghost: Ghost | null; aim: { x: number; z: number; radius: number; range: number; from: { x: number; z: number } | null } | null; guide: readonly { x: number; z: number; r: number }[]; showBars: boolean }

/** Draws a World as one player sees it. Reads the simulation, never writes it. */
export class GameView {
  readonly stage: Stage;
  readonly terrain: Terrain;
  readonly fx: Effects;
  private readonly models: ModelBatches;
  private readonly props: ModelBatches;
  private readonly tracks = new Map<EntityId, Track>();
  private readonly corpses: Corpse[] = [];
  private readonly pings: { x: number; z: number; color: THREE.Color; age: number }[] = [];
  private time = 0;
  private corruptionAt = -100;
  private fogReady = false;
  /** Set by the asset scene to show everything. */
  reveal = false;

  constructor(canvas: HTMLCanvasElement, assets: Assets, private world: World, readonly player: number, quality: Quality, scale = 1) {
    this.stage = new Stage(canvas, quality, scale);
    this.terrain = new Terrain(world.map, assets, this.stage.renderer, this.stage.scene);
    this.fx = new Effects(assets, this.stage.scene);
    this.models = new ModelBatches(assets, this.stage.scene, quality !== 'low');
    this.props = new ModelBatches(assets, this.stage.scene, quality !== 'low');
    this.props.begin(); this.terrain.addProps(this.props); this.props.end();
  }

  /** Swaps in a loaded game on the same map. */
  setWorld(w: World): void { this.world = w; this.tracks.clear(); this.corpses.length = 0; this.fogReady = false; this.corruptionAt = -100; }

  /** Call before each simulation tick so motion can be interpolated across it. */
  beforeTick(): void { for (const t of this.tracks.values()) { t.px = t.x; t.pz = t.z; } }
  afterTick(): void {
    for (const u of this.world.state.units.values()) { const t = this.tracks.get(u.id); if (t) { t.walked += Math.sqrt((u.x - t.x) ** 2 + (u.z - t.z) ** 2); t.x = u.x; t.z = u.z; } }
  }

  private track(id: EntityId, x: number, z: number, facing: number, hp: number, y: number): Track {
    let t = this.tracks.get(id);
    if (!t) this.tracks.set(id, (t = { px: x, pz: z, x, z, tick: 0, facing, bank: 0, walked: (id * 0.37) % 3, gait: 0, recoil: 0, flash: 0, hp, y, seen: 1, aim: 0 }));
    return t;
  }

  private tintFor(owner: number, def: DefId): [THREE.Color, number] {
    if (owner < 0) return [WHITE, 0];
    const f = this.world.state.players[owner].faction;
    // Enemy-only models already carry their faction's paint; shared player models get a team variant.
    if (f === 'system_defense' || (def in UNITS && def !== 'data_miner') || (def in BUILDINGS && BUILDINGS[def as BuildingId].core)) return [WHITE, 0];
    return [TEAM[f], 1];
  }

  /** Muzzle or body center used by beams and projectiles. */
  private point(id: EntityId, x: number, z: number, muzzle: boolean): THREE.Vector3 {
    const u = this.world.state.units.get(id), t = this.tracks.get(id);
    if (u && t) {
      const f = UNITS[u.def], s = UNIT_SCALE[u.def], reach = muzzle ? f.radius * 1.1 : 0;
      return new THREE.Vector3(x + Math.sin(t.facing) * reach, t.y + (f.flying ? 0.8 : 1.0) * s, z + Math.cos(t.facing) * reach);
    }
    const b = this.world.state.buildings.get(id);
    return new THREE.Vector3(x, this.terrain.heightAt(x, z) + (b ? b.size * 0.42 : 0.4), z);
  }

  private heard(x: number, z: number): boolean { return this.reveal || this.world.fog[this.player].visible[this.world.cellAt(x, z)] === 1; }

  handle(events: readonly SimEvent[]): void {
    const w = this.world, fx = this.fx;
    for (const e of events) switch (e.type) {
      case 'fire': {
        const t = this.tracks.get(e.source);
        if (t) { t.recoil = 1; if (w.state.buildings.has(e.source)) t.aim = Math.atan2(e.tx - e.x, e.tz - e.z); }
        if (!this.heard(e.x, e.z) && !this.heard(e.tx, e.tz)) break;
        const a = this.point(e.source, e.x, e.z, true), b = this.point(e.target, e.tx, e.tz, false), hostile = w.hostile(this.player, w.combatant(e.source)?.owner ?? this.player);
        if (e.instant) {
          if (e.sound === 'arc' || e.sound === 'lock') { fx.beam(a, b, e.sound === 'arc' && !hostile ? BLUE : AMBER, 0.75, 0.2, 1); fx.beam(a, b, WHITE, 0.4, 0.1, 1); }
          else if (e.sound === 'beam') fx.beam(a, b, hostile ? VIOLET : BLUE, 0.45, 0.16);
          else if (e.sound === 'claw') fx.spray(b.x, b.y, b.z, 4, 2.4, hostile ? RED : BLUE, 0.12, 0.3);
        } else if (e.sound === 'rail') fx.beam(a, b, BLUE, 0.5, 0.22);
        fx.burst('packet_impact', a.x, a.y, a.z, e.sound === 'cannon' ? 1.5 : 0.75, { life: e.sound === 'cannon' ? 0.2 : 0.11, tint: hostile ? AMBER : WHITE });
        if (e.sound === 'cannon') { fx.spray(a.x, a.y, a.z, 6, 3, AMBER, 0.14, 0.35); if (this.near(e.x, e.z)) this.stage.addShake(0.035); }
        break;
      }
      case 'impact': {
        if (!this.heard(e.x, e.z)) break;
        const p = this.point(e.target, e.x, e.z, false), dirty = e.sound === 'spore' || e.sound === 'claw';
        fx.burst(dirty ? 'corruption_burst' : 'packet_impact', p.x, p.y, p.z, 0.8 + e.splash * 1.3);
        if (e.splash > 0.9) { fx.burst('electrical_explosion', e.x, p.y + 0.2, e.z, 1.2 + e.splash * 1.4); fx.spray(e.x, p.y, e.z, 14, 5, dirty ? RED : AMBER); if (this.near(e.x, e.z)) this.stage.addShake(0.05 * e.splash); }
        else fx.spray(p.x, p.y, p.z, 3, 2.2, dirty ? RED : BLUE, 0.1, 0.3);
        const t = this.tracks.get(e.target); if (t) t.flash = Math.max(t.flash, 0.5);
        break;
      }
      case 'absorbed': if (this.heard(e.x, e.z)) fx.burst('shield_pulse', e.x, this.terrain.heightAt(e.x, e.z) + 1, e.z, 1.2, { life: 0.3 }); break;
      case 'death': {
        const t = this.tracks.get(e.id);
        if (!this.heard(e.x, e.z)) break;
        const y = t?.y ?? this.terrain.heightAt(e.x, e.z), size = e.building ? BUILDINGS[e.def as BuildingId].size : 1;
        const [tint, strength] = this.tintFor(e.owner, e.def), dirty = ['virulence', 'phantom', 'zero_day'].includes(w.state.players[e.owner].faction) && e.def !== 'data_miner';
        this.corpses.push({ def: e.def, x: e.x, y, z: e.z, facing: t?.facing ?? 0, scale: this.scaleOf(e.def), age: 0, life: e.building ? 1.5 : 0.55, tint, strength, building: e.building });
        if (e.building) {
          for (let i = 0; i < size * 3; i++) fx.burst('electrical_explosion', e.x + (Math.random() - 0.5) * size, y + 0.3 + Math.random() * size * 0.5, e.z + (Math.random() - 0.5) * size, size * (0.5 + Math.random() * 0.6), { life: 0.5 + Math.random() * 0.7 });
          fx.spray(e.x, y + 1, e.z, 60, 8, AMBER, 0.2, 1.1);
          fx.burst('shield_pulse', e.x, y + 0.1, e.z, size * 3, { flat: true, life: 0.8, tint: AMBER });
          if (this.near(e.x, e.z)) this.stage.addShake(0.3);
        } else {
          fx.burst(dirty ? 'corruption_burst' : 'electrical_explosion', e.x, y + 0.6, e.z, 2.1);
          fx.spray(e.x, y + 0.6, e.z, 12, 4, dirty ? RED : BLUE);
        }
        break;
      }
      case 'ability': {
        if (!this.heard(e.tx, e.tz) && !this.heard(e.x, e.z)) break;
        const y = this.terrain.heightAt(e.tx, e.tz) + 0.15, r = Math.max(1.2, e.radius);
        const flat = (id: FxId, tint?: THREE.Color): void => fx.burst(id, e.tx, y, e.tz, r * 2.4, { flat: true, tint, life: 0.7 });
        switch (e.ability) {
          case 'patch_pulse': flat('repair_pulse'); fx.burst('repair_pulse', e.tx, y + 0.8, e.tz, 2.4); break;
          case 'containment': flat('quarantine_field'); fx.burst('shield_pulse', e.tx, y + 0.8, e.tz, 2); break;
          case 'infest': flat('corruption_burst'); break;
          case 'stomp': flat('shield_pulse', RED); fx.spray(e.tx, y, e.tz, 24, 5, AMBER); if (this.near(e.tx, e.tz)) this.stage.addShake(0.12); break;
          case 'purge': fx.beam(this.point(e.caster, e.x, e.z, true), new THREE.Vector3(e.tx, y + 1.2, e.tz), BLUE, 1.1, 0.4, 1); fx.burst('electrical_explosion', e.tx, y + 1.2, e.tz, 4); break;
          case 'encrypt': case 'sabotage': fx.burst('shield_pulse', e.tx, y + 1, e.tz, 5, { tint: AMBER }); break;
          case 'trace': case 'deep_scan': flat('scanner_sweep'); break;
          case 'shroud': flat('shield_pulse', VIOLET); break;
          default: fx.burst('shield_pulse', e.x, this.terrain.heightAt(e.x, e.z) + 0.8, e.z, 2.2);
        }
        break;
      }
      case 'constructed': case 'upgraded': {
        const b = w.state.buildings.get(e.id);
        if (b && this.heard(b.x, b.z)) { fx.burst('shield_pulse', b.x, this.terrain.heightAt(b.x, b.z) + 0.12, b.z, b.size * 1.9, { flat: true }); fx.spray(b.x, 1.2, b.z, 20, 4, BLUE); }
        break;
      }
      case 'rewrite': {
        if (!this.heard(e.x, e.z)) break;
        const y = this.terrain.heightAt(e.x, e.z), tint = TEAM.zero_day;
        fx.burst('shield_pulse', e.x, y + 0.12, e.z, 20, { flat: true, life: 1, tint }); fx.burst('quarantine_field', e.x, y + 0.15, e.z, 12, { flat: true, life: 1.2, tint }); fx.spray(e.x, y + 2, e.z, 70, 9, tint, 0.2, 1.2); this.stage.addShake(0.4);
        break;
      }
      case 'takeover': {
        if (!e.done || !this.heard(e.x, e.z)) break;
        const y = this.terrain.heightAt(e.x, e.z), size = BUILDINGS[e.def].size, c = e.owner === this.player ? BLUE : AMBER;
        fx.burst('shield_pulse', e.x, y + 0.12, e.z, size * 2.6, { flat: true, life: 0.8, tint: c }); fx.burst('repair_pulse', e.x, y + 1.2, e.z, size * 1.4, { tint: c }); fx.spray(e.x, y + 1.2, e.z, 30, 5, c);
        break;
      }
      case 'trained': { const u = w.state.units.get(e.id); if (u && this.heard(u.x, u.z)) fx.burst('data_transfer', u.x, this.terrain.heightAt(u.x, u.z) + 0.6, u.z, 1.6, { life: 0.5, rot: 0 }); break; }
      case 'depleted': if (this.heard(e.x, e.z)) { fx.burst('electrical_explosion', e.x, 0.6, e.z, 3); fx.spray(e.x, 0.6, e.z, 20, 4, AMBER); } break;
      default: break;
    }
  }

  private near(x: number, z: number): boolean { return Math.abs(x - this.stage.target.x) + Math.abs(z - this.stage.target.z) < this.stage.span; }
  scaleOf(def: DefId): number {
    if (def in UNITS) return UNIT_SCALE[def as UnitId];
    const size = def in BUILDINGS ? BUILDINGS[def as BuildingId].size : 2;
    return (size * 0.98) / (2 * this.models.assets.model(def).radius);
  }

  ping(x: number, z: number, kind: 'move' | 'attack' | 'work'): void { this.pings.push({ x, z, color: kind === 'attack' ? RED : kind === 'work' ? AMBER : GREEN, age: 0 }); }

  render(alpha: number, dt: number, h: Highlight, paused = false): void {
    const w = this.world, me = this.player, now = w.tick, step = paused ? 0 : Math.max(0, dt);
    this.time += step;
    shared.uTime.value = this.time;
    const fog = w.fog[me];
    if (this.reveal) { if (!this.fogReady) this.terrain.updateFog(new Uint8Array(fog.visible.length).fill(1), new Uint8Array(fog.visible.length).fill(1), 0, true); } else this.terrain.updateFog(fog.visible, fog.explored, dt, !this.fogReady);
    this.fogReady = true;
    if (Math.abs(now - this.corruptionAt) >= 10) { this.terrain.updateCorruption(w.state.corruption); this.corruptionAt = now; }
    this.models.begin();
    for (const t of this.tracks.values()) t.seen = 0;

    const S = this.stage, margin = 1.12, seen = (x: number, y: number, z: number): boolean => { const v = this.v.set(x, y, z).project(S.camera); return Math.abs(v.x) < margin && Math.abs(v.y) < margin + 0.12; };
    for (const u of w.state.units.values()) this.drawUnit(u, alpha, step, h, seen);
    for (const b of w.state.buildings.values()) if (this.reveal || w.canSee(me, b)) this.drawBuilding(b, step, h, seen);
    // Structures remembered but not currently visible stay on the board, dimmed by the fog itself.
    if (!this.reveal) for (const m of Object.values(w.state.players[me].memory)) {
      const live = w.state.buildings.get(m.id);
      if (live && w.canSee(me, live)) continue;
      const [tint, k] = this.tintFor(m.owner, m.def);
      this.put(m.def, { x: m.x, y: this.terrain.heightAt(m.x, m.z), z: m.z, facing: 0 }, tint, k, 0, 1000, 1, 0);
    }
    for (const n of w.state.nodes.values()) {
      if (!seen(n.x, 0, n.z) || (!this.reveal && !fog.explored[w.cellAt(n.x, n.z)])) continue;
      const y = this.terrain.heightAt(n.x, n.z);
      this.put(n.def, { x: n.x, y, z: n.z, facing: 0 }, WHITE, 0, 0, 1000, 1, 0);
      if (h.selected.has(n.id) || h.hover === n.id) this.fx.marker(1, n.x, y, n.z, 1.5, AMBER, h.selected.has(n.id) ? 0.95 : 0.5);
    }
    for (const [id, t] of this.tracks) if (!t.seen && !w.combatant(id)) this.tracks.delete(id);

    let live = 0;
    for (const c of this.corpses) {
      c.age += step;
      if (c.age >= c.life) continue;
      this.corpses[live++] = c;
      const k = c.age / c.life;
      if (c.building) this.put(c.def, { x: c.x, y: c.y - k * k * 1.6, z: c.z, facing: 0 }, c.tint, c.strength, 0.25 * (1 - k), 1000, 1 - k * k, 0);
      else this.put(c.def, { x: c.x, y: c.y, z: c.z, facing: c.facing, dying: k }, c.tint, c.strength, 0.7 * (1 - k), 1000, 1 - k * 0.8, 0);
    }
    this.corpses.length = live;

    for (const p of w.state.projectiles) {
      const v = p.speed / 20, dx = p.tx - p.x, dz = p.tz - p.z, d = Math.sqrt(dx * dx + dz * dz) || 1, x = p.x + (dx / d) * v * alpha, z = p.z + (dz / d) * v * alpha;
      if (!this.heard(x, z)) continue;
      const src = this.tracks.get(p.source), t = this.tracks.get(p.target), y0 = src?.y ?? this.terrain.heightAt(x, z), y1 = p.ballistic ? this.terrain.heightAt(p.tx, p.tz) : t?.y ?? y0;
      const total = src ? Math.max(d, Math.sqrt((p.tx - src.x) ** 2 + (p.tz - src.z) ** 2)) : d, k = 1 - d / total;
      const y = y0 + (y1 - y0) * k + 0.75 + (p.ballistic ? Math.sin(Math.min(1, k) * Math.PI) * total * 0.28 : 0), foe = w.hostile(me, p.owner);
      this.fx.sprite(foe ? 'malware_bolt' : 'plasma_bolt', x, y, z, p.splash > 0.9 ? 1.7 : 0.95, this.time + p.id * 0.13, this.screenAngle(dx, dz));
    }
    for (const z of w.state.zones) {
      const y = this.terrain.heightAt(z.x, z.z), foe = w.hostile(me, z.owner), left = Math.min(1, (z.until - now) / 10);
      if (!this.heard(z.x, z.z)) continue;
      if (z.type === 'barrier') this.fx.dome(z.x, y, z.z, z.r, z.r * 0.8, (foe ? AMBER : BLUE).clone().multiplyScalar(left * 0.8));
      else if (z.type === 'sinkhole') { this.fx.dome(z.x, y, z.z, z.r, z.r * 0.55, VIOLET.clone().multiplyScalar(left * 0.55)); this.fx.sprite('scanner_sweep', z.x, y + 0.08, z.z, z.r * 2.1, this.time, 0, true, 0.7 * left); }
      else if (z.type === 'sandbox') { this.fx.sprite('quarantine_field', z.x, y + 0.08, z.z, z.r * 2.2, this.time, 0, true, left); this.fx.marker(4, z.x, y, z.z, z.r, BLUE, 0.7 * left); }
      else { this.fx.sprite('scanner_sweep', z.x, y + 0.08, z.z, z.r * 2.1, this.time, 0, true, 0.6 * left); this.fx.marker(4, z.x, y, z.z, z.r, BLUE, 0.5 * left); }
    }

    let n = 0;
    for (const p of this.pings) { p.age += dt; if (p.age > 0.6) continue; this.pings[n++] = p; const k = p.age / 0.6; this.fx.marker(2, p.x, this.terrain.heightAt(p.x, p.z), p.z, 1.1 * (1 - k * 0.65), p.color, 1 - k, p.age * 3); }
    this.pings.length = n;
    for (const s of memorySectors(w)) {
      const y = this.terrain.heightAt(s.x, s.z), c = s.owner < 0 ? WHITE : s.owner === me ? BLUE : TEAM[w.state.players[s.owner].faction], gain = s.hold > 0 ? BLUE : TEAM[w.state.players[1].faction];
      this.fx.marker(4, s.x, y, s.z, s.r, c, s.owner < 0 ? 0.55 : 0.95);
      if (s.owner >= 0) this.fx.sprite('scanner_sweep', s.x, y + 0.06, s.z, s.r * 2, this.time * 0.6, 0, true, 0.4, c);
      // The inner ring grows to meet the outer one as a side takes hold.
      if (Math.abs(s.hold) > 0.02 && Math.abs(s.hold) < 1) this.fx.marker(4, s.x, y, s.z, s.r * Math.abs(s.hold), gain, 0.8);
    }
    for (const g of h.guide) {
      const y = this.terrain.heightAt(g.x, g.z), beat = (this.time * 0.9) % 1;
      this.fx.marker(2, g.x, y, g.z, g.r * 1.15, AMBER, 0.95, this.time);
      this.fx.marker(1, g.x, y, g.z, g.r * (1.15 + beat * 0.9), AMBER, 0.8 * (1 - beat));
    }
    if (h.ghost) {
      const g = h.ghost, size = BUILDINGS[g.def].size, x = g.cx + size / 2, z = g.cz + size / 2, y = this.terrain.heightAt(x, z);
      this.put(g.def, { x, y, z, facing: 0 }, g.ok ? GREEN : RED, 1, 0.05, 1000, 0.6, 0);
      this.fx.marker(3, x, y + 0.02, z, size / 2, g.ok ? GREEN : RED, 0.8);
      for (const b of w.state.buildings.values()) { const cov = BUILDINGS[b.def].coverage; if (b.owner === me && b.built && cov && !BUILDINGS[g.def].core) this.fx.marker(4, b.x, this.terrain.heightAt(b.x, b.z), b.z, cov, BLUE, 0.55); }
      const wp = BUILDINGS[g.def].weapon; if (wp) this.fx.marker(4, x, y, z, wp.range + size / 2, AMBER, 0.6);
      const cov = BUILDINGS[g.def].coverage; if (cov) this.fx.marker(4, x, y, z, cov, GREEN, 0.6);
    }
    if (h.aim) {
      const a = h.aim, y = this.terrain.heightAt(a.x, a.z);
      this.fx.marker(a.radius > 0 ? 4 : 2, a.x, y, a.z, a.radius || 0.8, AMBER, 0.95, this.time);
      if (a.from && a.range) this.fx.marker(4, a.from.x, this.terrain.heightAt(a.from.x, a.from.z), a.from.z, a.range, BLUE, 0.5);
    }
    this.models.end();
    this.fx.flush(step, this.time);
    S.render(dt);
  }

  private readonly v = new THREE.Vector3();
  private readonly base: PoseInput = { x: 0, y: 0, z: 0, facing: 0, scale: 1, time: 0, walked: 0, gait: 0, recoil: 0, bank: 0, aim: 0, dying: 0, working: false };
  private put(def: DefId, p: Partial<PoseInput> & { x: number; y: number; z: number }, tint: THREE.Color, strength: number, flash: number, cut: number, alpha: number, locked: number): void {
    const model = this.models.assets.model(def);
    this.models.batch(def).add(pose(model, { ...this.base, scale: this.scaleOf(def), time: this.time, ...p }), tint, strength, flash, cut, alpha, locked);
  }
  /** On-screen angle of a ground direction, for sprites that point somewhere. */
  private screenAngle(dx: number, dz: number): number { return Math.atan2(-(dx + dz) * 0.7071 * Math.sin((35 * Math.PI) / 180), (dx - dz) * 0.7071); }

  private drawUnit(u: Unit, alpha: number, dt: number, h: Highlight, onScreen: (x: number, y: number, z: number) => boolean): void {
    const w = this.world, me = this.player, visible = this.reveal || w.canSee(me, u);
    if (!visible) { const t = this.tracks.get(u.id); if (t) { t.x = t.px = u.x; t.z = t.pz = u.z; t.seen = 1; t.hp = u.hp; } return; }
    const look = this.reveal ? { def: u.def as DefId, owner: u.owner } : w.apparent(me, u), id = look.def as UnitId, def = UNITS[id];
    const t = this.track(u.id, u.x, u.z, u.facing, u.hp, this.terrain.heightAt(u.x, u.z));
    t.seen = 1;
    const x = t.px + (t.x - t.px) * alpha, z = t.pz + (t.z - t.pz) * alpha, ground = this.terrain.heightAt(x, z);
    const turn = wrapAngle(u.facing - t.facing), k = 1 - Math.exp(-dt * 13);
    t.facing += turn * k;
    t.bank += (Math.max(-0.55, Math.min(0.55, -turn * 1.6)) - t.bank) * (1 - Math.exp(-dt * 6));
    const speed = Math.sqrt(u.vx * u.vx + u.vz * u.vz);
    t.gait += (Math.min(1, speed / (UNITS[u.def].speed * 0.7)) - t.gait) * (1 - Math.exp(-dt * 10));
    t.recoil = Math.max(0, t.recoil - dt * 6.5); t.flash = Math.max(0, t.flash - dt * 5);
    if (u.hp < t.hp - 0.01) t.flash = Math.min(0.8, t.flash + 0.45);
    t.hp = u.hp;
    t.y = ground + (def.flying ? FLY_HEIGHT : 0);
    if (!onScreen(x, ground + 1, z)) return;
    const [tint, strength] = this.tintFor(look.owner, id), scale = UNIT_SCALE[id], friendly = !w.hostile(me, look.owner), mineral = u.mining !== 0 || (u.workAt > 0 && u.workAt <= w.tick && w.tick - u.workAt < 3);
    const cloaked = w.concealed(u);
    this.put(id, { x, y: t.y, z, facing: t.facing, walked: t.walked / scale, gait: t.gait, recoil: t.recoil, bank: t.bank, working: mineral, time: this.time + u.id * 1.37 }, tint, strength, t.flash, 1000, cloaked ? 0.42 : 1, u.channel ? 0.5 : 0);
    this.fx.marker(0, x, ground, z, def.radius * (def.flying ? 1.5 : 1.65), BLACK, def.flying ? 0.42 : 0.6);
    const selected = h.selected.has(u.id), hover = h.hover === u.id, color = friendly ? (look.owner === me ? BLUE : GREEN) : RED;
    this.fx.marker(1, x, ground, z, def.radius * 1.35, selected ? WHITE.clone().lerp(color, 0.45) : color, selected ? 1 : hover ? 0.75 : friendly ? 0.2 : 0.5);
    const hurt = u.hp < u.maxHp;
    if (selected || hover || (h.showBars && hurt)) this.fx.bar(x, t.y + this.models.assets.model(id).height * scale + 0.4, z, Math.max(0.9, def.radius * 2.3), Math.max(0, u.hp / u.maxHp), u.shield / 25, friendly ? healthColor(u.hp / u.maxHp) : RED, Math.max(3, Math.round(u.maxHp / 40)));
    // State feedback
    const id7 = u.id * 0.31;
    if (u.rootedUntil > w.tick) this.fx.sprite('quarantine_field', x, ground + 0.1, z, def.radius * 4, this.time + id7, 0, true, 0.9);
    if (u.tracedUntil > w.tick) this.fx.marker(2, x, ground, z, def.radius * 1.9, AMBER, 0.9, this.time);
    if (u.overclockUntil > w.tick || u.hasteUntil > w.tick) this.fx.sprite('data_transfer', x, t.y + 0.6 * scale, z, 1.5, this.time + id7, 0, false, 0.55);
    if (def.flying && t.gait > 0.3) { const b = def.radius * 0.95; this.fx.sprite('engine_thruster', x - Math.sin(t.facing) * b, t.y + 0.85 * scale, z - Math.cos(t.facing) * b, 0.95 * t.gait, this.time + id7, this.screenAngle(Math.sin(t.facing), Math.cos(t.facing)), false, 0.75); }
    if (mineral && Math.random() < dt * 7) { const f = def.radius + 0.35; this.fx.burst('construction_sparks', x + Math.sin(t.facing) * f, ground + 0.45, z + Math.cos(t.facing) * f, 0.8, { alpha: 0.8 }); }
    if (u.cargo > 0) this.fx.sprite('data_transfer', x, t.y + 1.05 * scale, z, 0.62, this.time + id7, 0, false, 0.85, u.cargoType === 'cpu' ? AMBER : WHITE);
  }

  private drawBuilding(b: Building, dt: number, h: Highlight, onScreen: (x: number, y: number, z: number) => boolean): void {
    const w = this.world, me = this.player, y = this.terrain.heightAt(b.x, b.z), t = this.track(b.id, b.x, b.z, 0, b.hp, y);
    t.seen = 1; t.y = y;
    t.recoil = Math.max(0, t.recoil - dt * 5); t.flash = Math.max(0, t.flash - dt * 5);
    if (b.hp < t.hp - 0.01 && b.built) t.flash = Math.min(0.35, t.flash + 0.2);
    t.hp = b.hp;
    if (!onScreen(b.x, y, b.z)) return;
    const model = this.models.assets.model(b.def), scale = this.scaleOf(b.def), [tint, strength] = this.tintFor(b.owner, b.def), locked = b.lockedUntil > w.tick;
    // A site rises through a glowing cut line; the full ghost shows what is coming.
    const top = model.height * scale, cut = b.built ? 1000 : y + 0.12 + top * b.progress;
    this.put(b.def, { x: b.x, y, z: b.z, facing: 0, recoil: t.recoil, aim: t.aim }, tint, strength, t.flash, cut, 1, locked ? 1 : 0);
    if (!b.built) {
      this.put(b.def, { x: b.x, y, z: b.z, facing: 0 }, tint, strength, 0.02, 1000, 0.2, 0);
      if (b.builders && Math.random() < dt * 9) this.fx.burst('construction_sparks', b.x + (Math.random() - 0.5) * b.size, cut + 0.1, b.z + (Math.random() - 0.5) * b.size, 1.3);
    }
    const mine = b.owner === me, color = mine ? BLUE : RED, selected = h.selected.has(b.id), hover = h.hover === b.id;
    this.fx.marker(3, b.x, y - 0.02, b.z, b.size / 2 + 0.08, selected ? WHITE : color, selected ? 0.85 : hover ? 0.5 : mine ? 0.12 : 0.3);
    if (selected || hover || (h.showBars && (b.hp < b.maxHp || !b.built))) {
      this.fx.bar(b.x, y + top + 0.55, b.z, b.size * 0.8, b.built ? b.hp / b.maxHp : b.progress, b.shield / 200, b.built ? (mine ? healthColor(b.hp / b.maxHp) : RED) : AMBER, Math.max(6, Math.round(b.maxHp / 100)), 0.17);
    }
    if (selected && b.rally) { this.fx.marker(2, b.rally.x, this.terrain.heightAt(b.rally.x, b.rally.z), b.rally.z, 0.7, GREEN, 0.95, this.time); this.fx.beam({ x: b.x, y: y + 0.25, z: b.z }, { x: b.rally.x, y: this.terrain.heightAt(b.rally.x, b.rally.z) + 0.2, z: b.rally.z }, GREEN, 0.14, 0.02); }
    const wp = BUILDINGS[b.def].weapon;
    if (selected && wp) this.fx.marker(4, b.x, y, b.z, w.range(b, wp) + b.size / 2, AMBER, 0.5);
    if (selected && BUILDINGS[b.def].coverage) this.fx.marker(4, b.x, y, b.z, BUILDINGS[b.def].coverage, BLUE, 0.4);
    if (b.shield > 1) this.fx.dome(b.x, y, b.z, b.size * 0.68, top * 0.95, BLUE.clone().multiplyScalar(0.28));
    if (b.built && b.hp < b.maxHp * 0.45 && Math.random() < dt * 4 * (1 - b.hp / b.maxHp)) this.fx.burst('electrical_explosion', b.x + (Math.random() - 0.5) * b.size * 0.7, y + top * 0.6, b.z + (Math.random() - 0.5) * b.size * 0.7, 1.1);
    if (b.built && !locked && (b.queue[0]?.progress || b.research[0])) this.fx.sprite('data_transfer', b.x, y + top + 0.1, b.z, 1.2, this.time + b.id, 0, false, 0.55);
    // The Nexus shows its shell while something cannot hurt it: whole before the patch, thinner after a rewrite.
    const flags = w.state.mode.flags;
    if (w.state.mode.mission === 'zero_day' && (flags.masked === b.id || (flags.boss === b.id && flags.immune))) this.fx.dome(b.x, y, b.z, b.size * 0.75, top * 1.05, TEAM.zero_day.clone().multiplyScalar(flags.masked ? 0.5 : 0.22 + 0.08 * Math.sin(this.time * 5)));
    // A change of hands: the ring closes in as the seal breaks, or as the enemy sets one.
    const seal = sealProgress(w, b);
    if (seal > 0) { const c = mine ? AMBER : BLUE; this.fx.marker(4, b.x, y, b.z, b.size / 2 + 3.5, c, 0.45); this.fx.marker(2, b.x, y, b.z, b.size / 2 + 3.5 - seal * 2.6, c, 1, this.time); }
    // Encryption in progress: the warning ring closes as the lock lands.
    for (const u of w.state.units.values()) if (u.channel?.target === b.id && (this.reveal || w.canSee(me, u))) {
      const left = (u.channel.endsAt - w.tick) / 60;
      this.fx.marker(2, b.x, y, b.z, b.size * (0.7 + left * 0.9), AMBER, 1, this.time);
      this.fx.beam({ x: u.x, y: y + 0.8, z: u.z }, { x: b.x, y: y + top * 0.6, z: b.z }, AMBER, 0.3, 0.02, 1);
    }
  }

  dispose(): void { this.models.dispose(); this.props.dispose(); this.fx.dispose(); this.terrain.dispose(); this.stage.dispose(); }
}

const GOOD = new THREE.Color(0x4fe38a), MID = new THREE.Color(0xffc247), LOW = new THREE.Color(0xff5548);
export const healthColor = (k: number): THREE.Color => (k > 0.6 ? GOOD : k > 0.3 ? MID : LOW);
