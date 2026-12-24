import type { BuildingId, CoreId, FactionDef, FactionId, UnitId } from './types';

/** Malware factions run their own core plus material variants of the real defense structures. */
const enemyBuildings = (core: CoreId): BuildingId[] => [
  core, 'network_relay', 'cpu_cluster', 'memory_extractor', 'packet_factory', 'firewall_array', 'security_operations_center',
];

const enemy = (id: FactionId, name: string, tagline: string, core: CoreId, color: number, units: UnitId[]): FactionDef => ({
  id, name, tagline, core, color, worker: 'data_miner', units: ['data_miner', ...units], buildings: enemyBuildings(core),
});

const list: FactionDef[] = [
  {
    id: 'system_defense', name: 'System Defense', tagline: 'Hold the kernel.', core: 'command_kernel', color: 0x35c8ff, worker: 'data_miner',
    units: ['data_miner', 'spam_blocker', 'firewall_trooper', 'port_scanner', 'umbrella_interceptor', 'quarantine_drone', 'patch_bot', 'packet_sniffer', 'sandbox_unit', 'rootkit_hunter', 'ddos_sinkhole'],
    buildings: ['command_kernel', 'cpu_cluster', 'memory_extractor', 'packet_factory', 'firewall_array', 'security_operations_center', 'network_relay', 'sandbox_facility', 'encryption_node', 'threat_intelligence_hub'],
  },
  enemy('virulence', 'Virulence', 'Cheap, fast and everywhere.', 'infection_core', 0xff4634, ['worm_runner', 'infection_brood', 'malware_spore']),
  enemy('lockdown', 'Lockdown', 'Everything you own, sealed.', 'ransom_vault', 0xff9d2e, ['encryptor', 'cipher_siege', 'ransom_drone']),
  enemy('phantom', 'Phantom', 'Already inside.', 'phantom_gateway', 0xa45cff, ['rootkit_stalker', 'phantom_manta', 'trojan_probe']),
  enemy('zero_day', 'Zero Day', 'It learns.', 'zero_nexus', 0xff74dc, ['zero_hydra', 'zero_titan', 'zero_wraith']),
];

export const FACTIONS = Object.fromEntries(list.map((f) => [f.id, f])) as Record<FactionId, FactionDef>;
export const FACTION_IDS = list.map((f) => f.id);
