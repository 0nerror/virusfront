/** Typed definitions shared by the simulation, AI, HUD and renderer. No runtime state lives here. */

export type DamageType = 'packet' | 'arc' | 'pierce' | 'siege' | 'corrupt';
/** Types that System Defense weapons deal. */
export const DAMAGE_TYPES_PLAYER = ['packet', 'arc', 'pierce', 'siege'] as const satisfies readonly DamageType[];
export type ArmorClass = 'light' | 'medium' | 'heavy' | 'air' | 'structure';
export type FactionId = 'system_defense' | 'virulence' | 'lockdown' | 'phantom' | 'zero_day';

export type PlayerUnitId =
  | 'data_miner' | 'spam_blocker' | 'firewall_trooper' | 'port_scanner' | 'umbrella_interceptor'
  | 'quarantine_drone' | 'patch_bot' | 'packet_sniffer' | 'sandbox_unit' | 'rootkit_hunter' | 'ddos_sinkhole';
export type EnemyUnitId =
  | 'worm_runner' | 'infection_brood' | 'malware_spore'
  | 'encryptor' | 'cipher_siege' | 'ransom_drone'
  | 'rootkit_stalker' | 'phantom_manta' | 'trojan_probe'
  | 'zero_hydra' | 'zero_titan' | 'zero_wraith';
export type UnitId = PlayerUnitId | EnemyUnitId;

export type SharedBuildingId =
  | 'cpu_cluster' | 'memory_extractor' | 'packet_factory' | 'firewall_array' | 'security_operations_center'
  | 'network_relay' | 'sandbox_facility' | 'encryption_node' | 'threat_intelligence_hub';
export type CoreId = 'command_kernel' | 'infection_core' | 'ransom_vault' | 'phantom_gateway' | 'zero_nexus';
export type BuildingId = SharedBuildingId | CoreId;
export type NodeId = 'processor_node' | 'memory_bank';
export type DefId = UnitId | BuildingId | NodeId;

export type ResourceType = 'cpu' | 'data';
export interface Cost { cpu: number; data: number }

export interface WeaponDef {
  damage: number;
  type: DamageType;
  /** Seconds between shots. */
  cooldown: number;
  range: number;
  minRange?: number;
  /** Cells per second. Omitted = instant hit. */
  projectileSpeed?: number;
  /** Projectile lands at the aimed ground point and can be dodged. */
  ballistic?: boolean;
  splash?: number;
  ground: boolean;
  air: boolean;
  bonusVs?: Partial<Record<ArmorClass, number>>;
  /** Attacker dies on firing. */
  suicide?: boolean;
  /** Keys used by the audio and VFX layers. */
  sound: SoundCue;
}

export type SoundCue =
  | 'burst' | 'arc' | 'cannon' | 'thrust' | 'beam' | 'claw' | 'lock' | 'rail' | 'spore';

export type AbilityId =
  | 'overclock' | 'barrier' | 'deep_scan' | 'afterburner' | 'containment' | 'patch_pulse' | 'trace'
  | 'sandbox_field' | 'purge' | 'sinkhole'
  | 'infest' | 'encrypt' | 'sabotage' | 'shroud' | 'stomp' | 'phase_dash';
export type AbilityTarget = 'self' | 'ground' | 'enemy_unit' | 'enemy_building';

export interface AbilityDef {
  id: AbilityId;
  name: string;
  description: string;
  target: AbilityTarget;
  cooldown: number;
  range: number;
  radius: number;
  duration: number;
  /** Telegraph / channel time in seconds before the effect lands. */
  channel?: number;
  /** Effect magnitude; meaning is per ability and documented in its description. */
  power: number;
}

/** cloak: hidden unless detected. disguise: reads as an allied worker until detected.
 *  adaptive: builds resistance to repeated damage types. corruptor: leaves corruption on death. */
export type UnitTrait = 'worker' | 'cloak' | 'disguise' | 'adaptive' | 'corruptor';

export interface UnitDef {
  id: UnitId;
  name: string;
  description: string;
  cost: Cost;
  supply: number;
  hp: number;
  armor: number;
  armorClass: ArmorClass;
  /** Cells per second. */
  speed: number;
  radius: number;
  flying: boolean;
  vision: number;
  /** Radius in which cloaked and disguised units are revealed. */
  detect: number;
  buildTime: number;
  producedAt: BuildingId[];
  requires: BuildingId[];
  traits: UnitTrait[];
  weapon?: WeaponDef;
  ability?: AbilityId;
  repair?: { perSecond: number; range: number };
}

export interface BuildingDef {
  id: BuildingId;
  name: string;
  description: string;
  cost: Cost;
  hp: number;
  armor: number;
  /** Square footprint in navigation cells. */
  size: number;
  vision: number;
  detect: number;
  buildTime: number;
  requires: BuildingId[];
  core: boolean;
  supply: number;
  /** Radius within which other structures may be placed. */
  coverage: number;
  dropoff: ResourceType[];
  /** Workers mining a matching node within this radius mine faster. */
  miningBoost?: { type: ResourceType; radius: number; speed: number };
  weapon?: WeaponDef;
  upgrade?: { name: string; cost: Cost; time: number; damage: number; range: number; hp: number };
  aura?: { radius: number; shield: number; damageReduction: number };
  scan?: { radius: number; duration: number; cooldown: number };
}

export type TechId =
  | 'heuristic_analysis' | 'deep_packet_inspection' | 'behavioral_analysis' | 'polymorphic_detection'
  | 'kernel_hardening' | 'quantum_encryption' | 'distributed_processing' | 'zero_trust_architecture'
  | 'ai_threat_prediction' | 'autonomous_response';

export interface TechDef {
  id: TechId;
  name: string;
  /** States exactly what changes; shown verbatim in tooltips. */
  effect: string;
  cost: Cost;
  time: number;
  at: BuildingId;
  requires: TechId[];
}

export interface FactionDef {
  id: FactionId;
  name: string;
  tagline: string;
  core: CoreId;
  color: number;
  worker: UnitId;
  units: UnitId[];
  buildings: BuildingId[];
}
