import { BALANCE, DT, secs, TICK_RATE } from '../data/balance';
import { BUILDINGS } from '../data/buildings';
import { FACTIONS } from '../data/factions';
import { getMap } from '../data/maps';
import type { FactionId } from '../data/types';
import { createAi, updateAi } from './ai';
import { updateBuildings, updateUnits } from './behavior';
import { removeDead, updateCorruption, updateDefenses, updateProjectiles, updateZones, upkeep } from './combat';
import { execute, type Command, type Result } from './commands';
import { FOG_INTERVAL } from './fog';
import { createMode, startSurvival, SURVIVAL_FACTIONS, updateMode } from './modes';
import { MISSIONS, startMission, type MissionId } from './missions';
import { moveUnits, solvePaths } from './movement';
import { parseSave, restoreDerived, stateFromSave, toSave } from './save';
import type { Difficulty, GameState, Player, SimEvent } from './state';
import { World } from './world';

export type GameConfig =
  | { mode: 'skirmish'; map: string; enemy: FactionId; difficulty: Difficulty; seed: number; player?: { faction?: FactionId; ai?: Difficulty } }
  | { mode: 'survival'; map: string; seed: number }
  | { mode: 'campaign'; mission: MissionId; difficulty: Difficulty; seed: number; /** Guided lessons, in missions that have them. */ training?: boolean };

/** Longest stretch of simulation one rendered frame may run; beyond it the game slows instead of spiralling. */
const MAX_CATCH_UP = 0.25;

/** The deterministic game. Rendering reads `world`; every change goes through `issue`. */
export class Simulation {
  /** Commands accepted so far, with their tick: enough to replay the match from its seed. */
  readonly log: { tick: number; owner: number; command: Command }[] = [];
  private accumulator = 0;

  private constructor(readonly world: World) {}

  static create(c: GameConfig): Simulation {
    const mission = c.mode === 'campaign' ? MISSIONS[c.mission] : null;
    const mapId = c.mode === 'campaign' ? mission!.map : c.map, map = getMap(mapId);
    const players: Player[] = [makePlayer(0, (c.mode === 'skirmish' && c.player?.faction) || 'system_defense', 0)];
    if (c.mode === 'survival') SURVIVAL_FACTIONS.forEach((f, i) => players.push({ ...makePlayer(i + 1, f, 1), scripted: true, cpu: 0 }));
    else {
      players.push(makePlayer(1, mission ? mission.enemy : (c as { enemy: FactionId }).enemy, 1));
      // They count as out of the match, so they never stand between the player and victory.
      if (mission && 'extras' in mission) mission.extras.forEach((f, i) => players.push({ ...makePlayer(2 + i, f, 1), scripted: true, defeated: true, cpu: 0 }));
    }
    const state: GameState = {
      tick: 0, rng: c.seed | 0, nextId: 1, map: mapId, players, units: new Map(), buildings: new Map(), nodes: new Map(), projectiles: [], zones: [],
      corruption: new Float32Array(map.size * map.size), ai: [], mode: createMode(c.mode, c.mode === 'campaign' ? c.mission : ''),
    };
    if (c.mode !== 'survival') state.ai.push(createAi(1, c.difficulty, mission ? secs(mission.dormant) : 0));
    if (c.mode === 'skirmish' && c.player?.ai) state.ai.push(createAi(0, c.player.ai));
    const w = new World(state);
    for (const n of map.nodes) w.addNode(n.type, n.cx, n.cz);
    for (const p of players) if (!p.scripted) settle(w, p, map.starts[p.id]);
    w.nav.rebuild(); w.navDirty = false;
    if (c.mode === 'survival') startSurvival(w);
    if (c.mode === 'campaign') { Object.assign(players[0], { cpu: mission!.startCpu, data: mission!.startData }); startMission(w, !!c.training && mission!.training); }
    w.nav.rebuild(); w.navDirty = false;
    w.spatial.rebuild(state.units.values());
    w.refreshFog();
    return new Simulation(w);
  }

  static load(json: string): Simulation {
    const f = parseSave(json);
    const w = new World(stateFromSave(f, (id) => getMap(id).size));
    restoreDerived(w, f);
    return new Simulation(w);
  }

  save(): string { return JSON.stringify(toSave(this.world)); }

  issue(owner: number, command: Command): Result {
    if (this.world.state.mode.outcome !== 'playing') return { ok: false, reason: 'The match is over' };
    const r = execute(this.world, owner, command);
    if (r.ok) this.log.push({ tick: this.world.tick, owner, command: structuredClone(command) });
    return r;
  }

  /** Runs whole ticks for `seconds` of play and returns their events plus the render interpolation factor. */
  advance(seconds: number, before?: () => void, after?: (events: SimEvent[]) => void): { events: SimEvent[]; alpha: number } {
    this.accumulator = Math.min(this.accumulator + seconds, MAX_CATCH_UP);
    const events: SimEvent[] = [];
    while (this.accumulator >= DT) {
      this.accumulator -= DT;
      before?.();
      const e = this.tick();
      after?.(e);
      events.push(...e);
    }
    return { events, alpha: this.accumulator * TICK_RATE };
  }

  tick(): SimEvent[] {
    const w = this.world;
    w.state.tick++;
    w.spatial.rebuild(w.state.units.values());
    if (w.tick % FOG_INTERVAL === 0) w.refreshFog();
    updateMode(w);
    if (w.state.mode.outcome === 'playing' && !w.state.mode.flags.training && !w.state.mode.flags.field) updateAi(w);
    if (w.navDirty) { w.nav.rebuild(); w.navDirty = false; }
    updateUnits(w);
    solvePaths(w);
    moveUnits(w);
    updateDefenses(w);
    updateProjectiles(w);
    updateZones(w);
    updateBuildings(w);
    if (w.tick % TICK_RATE === 0) { upkeep(w); updateCorruption(w); }
    removeDead(w);
    if (w.navDirty) { w.nav.rebuild(); w.navDirty = false; }
    const events = w.events;
    w.events = [];
    return events;
  }
}

function makePlayer(id: number, faction: FactionId, team: number): Player {
  return {
    id, faction, team, cpu: BALANCE.startCpu, data: BALANCE.startData, techs: [], defeated: false, scripted: false, memory: {}, lastAlert: {},
    stats: { cpuMined: 0, dataMined: 0, unitsBuilt: 0, unitsLost: 0, kills: 0, buildingsBuilt: 0, buildingsLost: 0, buildingsRazed: 0 },
  };
}

function settle(w: World, p: Player, at: { x: number; z: number }): void {
  const f = FACTIONS[p.faction], size = BUILDINGS[f.core].size;
  const core = w.addBuilding(f.core, p.id, Math.floor(at.x - size / 2), Math.floor(at.z - size / 2), true);
  w.nav.rebuild();
  const nodes = [...w.state.nodes.values()].filter((n) => n.def === 'processor_node').sort((a, b) => w.edgeDistance(a.x, a.z, core) - w.edgeDistance(b.x, b.z, core) || a.id - b.id);
  for (let i = 0; i < BALANCE.startWorkers; i++) {
    const a = (i / BALANCE.startWorkers) * Math.PI * 2 + 0.6;
    const u = w.spawnUnit(f.worker, p.id, core.x + Math.cos(a) * 4, core.z + Math.sin(a) * 4);
    // Opening miners start working, one per nearby node.
    u.orders = [{ type: 'gather', node: nodes[i].id }];
  }
}
