import type { BuildingDef, BuildingId, CoreId, WeaponDef } from './types';

const CORE_WEAPON: WeaponDef = {
  damage: 16, type: 'packet', cooldown: 1.1, range: 7, projectileSpeed: 16, ground: true, air: true, sound: 'burst',
};

const core = (id: CoreId, name: string, description: string, hp: number, armor: number): BuildingDef => ({
  id, name, description, cost: { cpu: 400, data: 0 }, hp, armor, size: 5, vision: 11, detect: 0, buildTime: 70,
  requires: [], core: true, supply: 16, coverage: 15, dropoff: ['cpu', 'data'], weapon: CORE_WEAPON,
});

const base = { armor: 1, vision: 8, detect: 0, requires: [] as BuildingId[], core: false, supply: 0, coverage: 0, dropoff: [] };

const list: BuildingDef[] = [
  core('command_kernel', 'Command Kernel', 'Primary base. Trains Data Miners, accepts all resources, supplies 16 BW and build coverage.', 1500, 2),
  core('infection_core', 'Infection Core', 'Heart of the Virulence outbreak. Spreads corruption.', 1350, 1),
  core('ransom_vault', 'Ransom Vault', 'Lockdown stronghold.', 1750, 4),
  core('phantom_gateway', 'Phantom Gateway', 'Entry point for Phantom processes.', 1300, 1),
  core('zero_nexus', 'Zero Nexus', 'Adaptive command structure.', 1500, 2),
  {
    ...base, id: 'cpu_cluster', name: 'CPU Cluster', size: 3, hp: 550, buildTime: 22, cost: { cpu: 120, data: 0 },
    description: 'CPU drop-off. Miners on processor nodes within 9 cells work 25% faster.',
    dropoff: ['cpu'], miningBoost: { type: 'cpu', radius: 9, speed: 1.25 },
  },
  {
    ...base, id: 'memory_extractor', name: 'Memory Extractor', size: 3, hp: 550, buildTime: 24, cost: { cpu: 130, data: 0 },
    description: 'DATA drop-off. Miners on memory banks within 9 cells work 25% faster.',
    dropoff: ['data'], miningBoost: { type: 'data', radius: 9, speed: 1.25 },
  },
  {
    ...base, id: 'packet_factory', name: 'Packet Factory', size: 4, hp: 800, buildTime: 30, cost: { cpu: 170, data: 0 },
    description: 'Trains front-line units.',
  },
  {
    ...base, id: 'firewall_array', name: 'Firewall Array', size: 2, hp: 520, armor: 3, vision: 10, buildTime: 22, cost: { cpu: 130, data: 15 },
    description: 'Defense turret against ground and air. Purges corruption within 6 cells.', requires: ['packet_factory'],
    weapon: { damage: 21, type: 'arc', cooldown: 1, range: 7.5, ground: true, air: true, sound: 'arc' },
    upgrade: { name: 'Hardened Ruleset', cost: { cpu: 110, data: 50 }, time: 24, damage: 1.5, range: 1.5, hp: 200 },
  },
  {
    ...base, id: 'security_operations_center', name: 'Security Operations Center', size: 4, hp: 850, buildTime: 38, cost: { cpu: 220, data: 60 },
    description: 'Researches technology and trains advanced units.', requires: ['packet_factory'],
  },
  {
    ...base, id: 'network_relay', name: 'Network Relay', size: 2, hp: 350, buildTime: 16, cost: { cpu: 90, data: 0 },
    description: 'Supplies 10 BW and extends build coverage by 10 cells.', supply: 10, coverage: 10,
  },
  {
    ...base, id: 'sandbox_facility', name: 'Sandbox Facility', size: 4, hp: 800, buildTime: 36, cost: { cpu: 200, data: 80 },
    description: 'Trains containment units. Unlocks Rootkit Hunter and DDoS Sinkhole.', requires: ['security_operations_center'],
  },
  {
    ...base, id: 'encryption_node', name: 'Encryption Node', size: 2, hp: 400, buildTime: 24, cost: { cpu: 140, data: 50 },
    description: 'Friendly structures within 9 cells gain a 100-point regenerating shield and take 15% less damage.',
    requires: ['security_operations_center'], aura: { radius: 9, shield: 100, damageReduction: 0.15 },
  },
  {
    ...base, id: 'threat_intelligence_hub', name: 'Threat Intelligence Hub', size: 3, hp: 550, vision: 13, detect: 11, buildTime: 30, cost: { cpu: 170, data: 70 },
    description: 'Detects hidden threats within 11 cells. Can scan any location on the map.',
    requires: ['security_operations_center'], scan: { radius: 9, duration: 9, cooldown: 50 },
  },
];

export const BUILDINGS = Object.fromEntries(list.map((b) => [b.id, b])) as Record<BuildingId, BuildingDef>;
export const BUILDING_IDS = list.map((b) => b.id);
