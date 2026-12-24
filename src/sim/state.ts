import type { AbilityId, BuildingId, DamageType, DefId, FactionId, NodeId, ResourceType, SoundCue, TechId, UnitId } from '../data/types';

/**
 * Everything here is plain JSON data. A save is this object, so nothing may hold a class instance,
 * a function or a reference to another entity (use ids).
 */
export type EntityId = number;

export type Order =
  | { type: 'move'; x: number; z: number }
  | { type: 'attack_move'; x: number; z: number }
  | { type: 'attack'; target: EntityId }
  | { type: 'follow'; target: EntityId }
  | { type: 'gather'; node: EntityId }
  | { type: 'return' }
  | { type: 'build'; building: EntityId }
  | { type: 'repair'; target: EntityId }
  | { type: 'ability'; ability: AbilityId; target: EntityId; x: number; z: number }
  | { type: 'hold' };

interface Base { id: EntityId; owner: number; x: number; z: number; hp: number; maxHp: number }

export interface Unit extends Base {
  kind: 'unit';
  def: UnitId;
  facing: number;
  vx: number; vz: number;
  orders: Order[];
  /** Idle units return here after chasing something. */
  homeX: number; homeZ: number;
  // Navigation
  moving: boolean;
  path: number[];
  pathIdx: number;
  goal: { x0: number; z0: number; x1: number; z1: number } | null;
  /** Exact point wanted inside a single-cell goal. */
  aimX: number; aimZ: number;
  needPath: boolean;
  needPathSince: number;
  pathVersion: number;
  stuck: number;
  probeX: number; probeZ: number;
  // Combat, all *Until fields are ticks
  readyAt: number;
  abilityReadyAt: number;
  autocast: boolean;
  target: EntityId;
  shield: number;
  lastHit: number;
  lastHitBy: EntityId;
  rootedUntil: number;
  rootImmuneUntil: number;
  slowUntil: number; slowBy: number;
  hasteUntil: number; hasteBy: number;
  overclockUntil: number;
  wardUntil: number;
  tracedUntil: number;
  shroudUntil: number;
  revealedUntil: number;
  channel: { ability: AbilityId; target: EntityId; endsAt: number } | null;
  adapt: Partial<Record<DamageType, number>>;
  // Work
  cargo: number;
  cargoType: ResourceType;
  mining: number;
  workAt: number;
  tag: string;
}

export interface QueueItem { unit: UnitId; progress: number; total: number; cost: { cpu: number; data: number } }
export interface ResearchItem { tech: TechId; progress: number; total: number }

export interface Building extends Base {
  kind: 'building';
  def: BuildingId;
  cx: number; cz: number;
  size: number;
  built: boolean;
  progress: number;
  /** Workers contributing this tick. */
  builders: number;
  queue: QueueItem[];
  research: ResearchItem[];
  rally: { x: number; z: number; target: EntityId } | null;
  level: number;
  upgrading: { progress: number; total: number } | null;
  readyAt: number;
  target: EntityId;
  scanReadyAt: number;
  shield: number;
  lastHit: number;
  lockedUntil: number;
  tag: string;
}

export interface ResourceNode extends Base {
  kind: 'node';
  def: NodeId;
  cx: number; cz: number;
  size: number;
  amount: number;
}

export type Entity = Unit | Building | ResourceNode;

export interface Projectile {
  id: number;
  owner: number;
  source: EntityId;
  def: DefId;
  x: number; z: number;
  target: EntityId;
  tx: number; tz: number;
  speed: number;
  damage: number;
  type: DamageType;
  splash: number;
  ballistic: boolean;
  ground: boolean;
  air: boolean;
  sound: SoundCue;
}

export type ZoneType = 'barrier' | 'sandbox' | 'sinkhole' | 'scan';
export interface Zone { id: number; type: ZoneType; owner: number; x: number; z: number; r: number; until: number; pool: number }

/** What a player remembers about a structure it has seen. */
export interface Memory { id: EntityId; def: BuildingId; owner: number; x: number; z: number; size: number; tick: number }

export interface PlayerStats { cpuMined: number; dataMined: number; unitsBuilt: number; unitsLost: number; kills: number; buildingsBuilt: number; buildingsLost: number; buildingsRazed: number }

export interface Player {
  id: number;
  faction: FactionId;
  team: number;
  cpu: number;
  data: number;
  techs: TechId[];
  defeated: boolean;
  /** Supply is not enforced for script-controlled wave owners. */
  scripted: boolean;
  memory: Record<EntityId, Memory>;
  lastAlert: Record<string, number>;
  stats: PlayerStats;
}

export type Difficulty = 'easy' | 'normal' | 'hard';
export type AiMode = 'economy' | 'defend' | 'attack' | 'retreat';

export interface AiState {
  player: number;
  difficulty: Difficulty;
  mode: AiMode;
  modeSince: number;
  nextThink: number;
  dormantUntil: number;
  nextScout: number;
  scout: EntityId;
  scoutCursor: number;
  waves: number;
  launchSize: number;
  lane: number;
  laneStep: number;
  target: { x: number; z: number } | null;
  /** Units of other players observed, by definition, with exponential decay. */
  observed: Partial<Record<UnitId, number>>;
  /** Defensive strength observed per lane. */
  laneThreat: number[];
  lastThreat: number;
  maxWorkers: number;
  /** Holding back troop spending to afford an expansion. */
  saving: boolean;
}

export type ModeId = 'skirmish' | 'survival' | 'campaign';
export type Outcome = 'playing' | 'victory' | 'defeat';

export interface Objective { id: string; text: string; done: boolean; progress: number; goal: number; hidden: boolean }

export interface ModeState {
  id: ModeId;
  mission: string;
  outcome: Outcome;
  endedAt: number;
  objectives: Objective[];
  stage: number;
  flags: Record<string, number>;
  wave: number;
  nextWave: number;
}

export interface GameState {
  tick: number;
  rng: number;
  nextId: number;
  map: string;
  players: Player[];
  units: Map<EntityId, Unit>;
  buildings: Map<EntityId, Building>;
  nodes: Map<EntityId, ResourceNode>;
  projectiles: Projectile[];
  zones: Zone[];
  /** 0..1 per cell. */
  corruption: Float32Array;
  ai: AiState[];
  mode: ModeState;
}

/** One-tick notifications for the renderer, audio and HUD. Never read back by the simulation. */
export type SimEvent =
  | { type: 'fire'; source: EntityId; def: DefId; sound: SoundCue; x: number; z: number; tx: number; tz: number; target: EntityId; instant: boolean }
  | { type: 'impact'; x: number; z: number; sound: SoundCue; splash: number; target: EntityId }
  | { type: 'absorbed'; x: number; z: number; by: ZoneType }
  | { type: 'death'; id: EntityId; def: DefId; owner: number; x: number; z: number; building: boolean }
  | { type: 'ability'; ability: AbilityId; caster: EntityId; x: number; z: number; tx: number; tz: number; radius: number }
  | { type: 'telegraph'; ability: AbilityId; caster: EntityId; target: EntityId; /** Whose structure is threatened. */ owner: number; seconds: number }
  | { type: 'locked'; id: EntityId; seconds: number }
  | { type: 'placed' | 'constructed' | 'upgraded'; id: EntityId; owner: number; def: BuildingId }
  | { type: 'trained'; id: EntityId; owner: number; def: UnitId; at: EntityId }
  | { type: 'researched'; owner: number; tech: TechId }
  | { type: 'deposit'; owner: number; id: EntityId; resource: ResourceType; amount: number }
  | { type: 'depleted'; id: EntityId; x: number; z: number }
  | { type: 'alert'; owner: number; kind: 'under_attack' | 'base_attacked' | 'supply' | 'idle_worker' | 'detected'; x: number; z: number }
  | { type: 'message'; text: string; tone: 'story' | 'info' | 'warning' }
  | { type: 'objective'; id: string; done: boolean }
  | { type: 'wave'; wave: number }
  | { type: 'sector'; name: string; /** New holder, or -1. */ owner: number; was: number; x: number; z: number }
  | { type: 'rewrite'; id: EntityId; immune: DamageType; phase: number; x: number; z: number }
  | { type: 'takeover'; id: EntityId; def: BuildingId; owner: number; was: number; x: number; z: number; /** False when the change of hands has only begun. */ done: boolean }
  | { type: 'outcome'; outcome: Outcome };
