import type { UnitDef, UnitId } from './types';

const list: UnitDef[] = [
  // ---------------------------------------------------------------- System Defense
  {
    id: 'data_miner', name: 'Data Miner', description: 'Harvests CPU and DATA, constructs and repairs structures.',
    cost: { cpu: 50, data: 0 }, supply: 1, hp: 55, armor: 0, armorClass: 'light', speed: 3.2, radius: 0.35,
    flying: false, vision: 7, detect: 0, buildTime: 12, traits: ['worker'],
    producedAt: ['command_kernel', 'infection_core', 'ransom_vault', 'phantom_gateway', 'zero_nexus'], requires: [],
    repair: { perSecond: 6, range: 1 },
  },
  {
    id: 'spam_blocker', name: 'Spam Blocker', description: 'Fast, cheap interceptor infantry. Good against light swarms and air.',
    cost: { cpu: 70, data: 0 }, supply: 1, hp: 80, armor: 0, armorClass: 'light', speed: 3.9, radius: 0.38,
    flying: false, vision: 8, detect: 0, buildTime: 13, traits: [], producedAt: ['packet_factory'], requires: [],
    weapon: { damage: 8, type: 'packet', cooldown: 0.7, range: 4.5, projectileSpeed: 18, ground: true, air: true, bonusVs: { light: 1.25 }, sound: 'burst' },
    ability: 'overclock',
  },
  {
    id: 'firewall_trooper', name: 'Firewall Trooper', description: 'Heavy infantry. Holds a line and projects a short-lived barrier.',
    cost: { cpu: 115, data: 15 }, supply: 2, hp: 200, armor: 2, armorClass: 'medium', speed: 2.5, radius: 0.45,
    flying: false, vision: 8, detect: 0, buildTime: 20, traits: [], producedAt: ['packet_factory'], requires: [],
    weapon: { damage: 20, type: 'arc', cooldown: 1.2, range: 3.8, splash: 0.7, ground: true, air: false, sound: 'arc' },
    ability: 'barrier',
  },
  {
    id: 'port_scanner', name: 'Port Scanner', description: 'Fast recon with a wide view and a remote scan pulse.',
    cost: { cpu: 80, data: 20 }, supply: 1, hp: 65, armor: 0, armorClass: 'light', speed: 5, radius: 0.38,
    flying: false, vision: 12, detect: 4, buildTime: 14, traits: [], producedAt: ['packet_factory'], requires: [],
    weapon: { damage: 5, type: 'packet', cooldown: 1, range: 4, projectileSpeed: 18, ground: true, air: true, sound: 'burst' },
    ability: 'deep_scan',
  },
  {
    id: 'umbrella_interceptor', name: 'Umbrella Interceptor', description: 'Rapid-response flyer built to win the air.',
    cost: { cpu: 130, data: 45 }, supply: 2, hp: 135, armor: 1, armorClass: 'air', speed: 6.2, radius: 0.5,
    flying: true, vision: 10, detect: 0, buildTime: 24, traits: [], producedAt: ['security_operations_center'], requires: [],
    weapon: { damage: 15, type: 'pierce', cooldown: 0.9, range: 5, projectileSpeed: 22, ground: true, air: true, bonusVs: { air: 1.6 }, sound: 'thrust' },
    ability: 'afterburner',
  },
  {
    id: 'quarantine_drone', name: 'Quarantine Drone', description: 'Locks a target in place and slows everything around it.',
    cost: { cpu: 110, data: 40 }, supply: 2, hp: 110, armor: 0, armorClass: 'air', speed: 4.2, radius: 0.45,
    flying: true, vision: 9, detect: 0, buildTime: 22, traits: [], producedAt: ['sandbox_facility'], requires: [],
    weapon: { damage: 7, type: 'arc', cooldown: 1, range: 4.5, ground: true, air: true, sound: 'beam' },
    ability: 'containment',
  },
  {
    id: 'patch_bot', name: 'Patch Bot', description: 'Repairs nearby units and structures automatically; its pulse heals a group and clears locks.',
    cost: { cpu: 85, data: 25 }, supply: 1, hp: 85, armor: 0, armorClass: 'light', speed: 3.3, radius: 0.4,
    flying: false, vision: 8, detect: 0, buildTime: 16, traits: [], producedAt: ['packet_factory'], requires: [],
    repair: { perSecond: 9, range: 3.5 }, ability: 'patch_pulse',
  },
  {
    id: 'packet_sniffer', name: 'Packet Sniffer', description: 'Reveals cloaked and disguised threats, and traces targets for extra damage.',
    cost: { cpu: 90, data: 30 }, supply: 1, hp: 80, armor: 0, armorClass: 'light', speed: 3.9, radius: 0.4,
    flying: false, vision: 10, detect: 9, buildTime: 16, traits: [], producedAt: ['packet_factory'], requires: [],
    weapon: { damage: 6, type: 'pierce', cooldown: 1, range: 5, projectileSpeed: 20, ground: true, air: true, sound: 'burst' },
    ability: 'trace',
  },
  {
    id: 'sandbox_unit', name: 'Sandbox Unit', description: 'Heavy containment vehicle that traps an area in a slowing field.',
    cost: { cpu: 210, data: 80 }, supply: 4, hp: 460, armor: 4, armorClass: 'heavy', speed: 2, radius: 0.8,
    flying: false, vision: 9, detect: 0, buildTime: 36, traits: [], producedAt: ['sandbox_facility'], requires: [],
    weapon: { damage: 36, type: 'siege', cooldown: 1.8, range: 5.5, projectileSpeed: 14, splash: 1, ground: true, air: false, sound: 'cannon' },
    ability: 'sandbox_field',
  },
  {
    id: 'rootkit_hunter', name: 'Rootkit Hunter', description: 'Elite detection infantry that tears down structures.',
    cost: { cpu: 190, data: 65 }, supply: 3, hp: 220, armor: 2, armorClass: 'medium', speed: 3.1, radius: 0.48,
    flying: false, vision: 9, detect: 7, buildTime: 30, traits: [], producedAt: ['security_operations_center'], requires: ['sandbox_facility'],
    weapon: { damage: 28, type: 'pierce', cooldown: 1.3, range: 5.5, projectileSpeed: 26, ground: true, air: false, bonusVs: { structure: 1.8, heavy: 1.3 }, sound: 'rail' },
    ability: 'purge',
  },
  {
    id: 'ddos_sinkhole', name: 'DDoS Sinkhole', description: 'Long-range artillery that can swallow incoming fire. Helpless up close.',
    cost: { cpu: 250, data: 100 }, supply: 4, hp: 230, armor: 2, armorClass: 'heavy', speed: 1.7, radius: 0.8,
    flying: false, vision: 9, detect: 0, buildTime: 40, traits: [], producedAt: ['security_operations_center'], requires: ['sandbox_facility'],
    weapon: { damage: 62, type: 'siege', cooldown: 3.4, range: 12, minRange: 3.5, projectileSpeed: 11, ballistic: true, splash: 2, ground: true, air: false, bonusVs: { structure: 1.3 }, sound: 'cannon' },
    ability: 'sinkhole',
  },

  // ---------------------------------------------------------------- Virulence: cheap, fast, many
  {
    id: 'worm_runner', name: 'Worm Runner', description: 'Very fast melee swarmer.',
    cost: { cpu: 40, data: 0 }, supply: 1, hp: 52, armor: 0, armorClass: 'light', speed: 4.6, radius: 0.35,
    flying: false, vision: 7, detect: 0, buildTime: 9, traits: ['corruptor'], producedAt: ['packet_factory'], requires: [],
    weapon: { damage: 7, type: 'corrupt', cooldown: 0.65, range: 0.9, ground: true, air: false, sound: 'claw' },
  },
  {
    id: 'infection_brood', name: 'Infection Brood', description: 'Bulky carrier that spits corruption and infests ground.',
    cost: { cpu: 110, data: 15 }, supply: 2, hp: 190, armor: 1, armorClass: 'medium', speed: 2.7, radius: 0.55,
    flying: false, vision: 8, detect: 0, buildTime: 18, traits: ['corruptor'], producedAt: ['packet_factory'], requires: [],
    weapon: { damage: 17, type: 'corrupt', cooldown: 1.3, range: 4.5, projectileSpeed: 12, splash: 0.8, ground: true, air: true, sound: 'spore' },
    ability: 'infest',
  },
  {
    id: 'malware_spore', name: 'Malware Spore', description: 'Drifting charge that detonates on contact.',
    cost: { cpu: 60, data: 15 }, supply: 1, hp: 50, armor: 0, armorClass: 'air', speed: 3.6, radius: 0.4,
    flying: true, vision: 7, detect: 0, buildTime: 13, traits: ['corruptor'], producedAt: ['packet_factory'], requires: ['memory_extractor'],
    weapon: { damage: 55, type: 'corrupt', cooldown: 1, range: 0.8, splash: 1.8, ground: true, air: true, suicide: true, sound: 'spore' },
  },

  // ---------------------------------------------------------------- Lockdown: armored, slow, denies production
  {
    id: 'encryptor', name: 'Encryptor', description: 'Armored caster that locks structures after a visible channel.',
    cost: { cpu: 120, data: 25 }, supply: 2, hp: 200, armor: 2, armorClass: 'medium', speed: 2.3, radius: 0.5,
    flying: false, vision: 8, detect: 0, buildTime: 21, traits: [], producedAt: ['packet_factory'], requires: [],
    weapon: { damage: 18, type: 'arc', cooldown: 1.2, range: 4.5, ground: true, air: true, sound: 'lock' },
    ability: 'encrypt',
  },
  {
    id: 'cipher_siege', name: 'Cipher Siege', description: 'Slow siege platform that outranges defenses.',
    cost: { cpu: 230, data: 80 }, supply: 4, hp: 350, armor: 3, armorClass: 'heavy', speed: 1.5, radius: 0.85,
    flying: false, vision: 9, detect: 0, buildTime: 38, traits: [], producedAt: ['packet_factory'], requires: ['security_operations_center'],
    weapon: { damage: 58, type: 'siege', cooldown: 3.2, range: 10, minRange: 2.5, projectileSpeed: 10, ballistic: true, splash: 1.7, ground: true, air: false, bonusVs: { structure: 1.4 }, sound: 'cannon' },
  },
  {
    id: 'ransom_drone', name: 'Ransom Drone', description: 'Armored harassment flyer that hunts workers.',
    cost: { cpu: 115, data: 35 }, supply: 2, hp: 135, armor: 2, armorClass: 'air', speed: 4.4, radius: 0.48,
    flying: true, vision: 9, detect: 0, buildTime: 20, traits: [], producedAt: ['packet_factory'], requires: ['memory_extractor'],
    weapon: { damage: 13, type: 'packet', cooldown: 1, range: 4, projectileSpeed: 16, ground: true, air: true, bonusVs: { light: 1.3 }, sound: 'beam' },
  },

  // ---------------------------------------------------------------- Phantom: unseen until detected
  {
    id: 'rootkit_stalker', name: 'Rootkit Stalker', description: 'Cloaked hunter. Attacking or being detected exposes it. Sabotages structures.',
    cost: { cpu: 125, data: 35 }, supply: 2, hp: 125, armor: 1, armorClass: 'medium', speed: 3.6, radius: 0.48,
    flying: false, vision: 9, detect: 0, buildTime: 21, traits: ['cloak'], producedAt: ['packet_factory'], requires: [],
    weapon: { damage: 24, type: 'pierce', cooldown: 1.3, range: 1.6, ground: true, air: false, bonusVs: { light: 1.2 }, sound: 'claw' },
    ability: 'sabotage',
  },
  {
    id: 'phantom_manta', name: 'Phantom Manta', description: 'Strike flyer that shrouds nearby allies.',
    cost: { cpu: 150, data: 60 }, supply: 3, hp: 170, armor: 1, armorClass: 'air', speed: 4.8, radius: 0.6,
    flying: true, vision: 10, detect: 0, buildTime: 26, traits: [], producedAt: ['packet_factory'], requires: ['memory_extractor'],
    weapon: { damage: 20, type: 'pierce', cooldown: 1.3, range: 5, projectileSpeed: 20, ground: true, air: true, sound: 'beam' },
    ability: 'shroud',
  },
  {
    id: 'trojan_probe', name: 'Trojan Probe', description: 'Reads as a friendly Data Miner until detected or it attacks.',
    cost: { cpu: 75, data: 10 }, supply: 1, hp: 80, armor: 0, armorClass: 'light', speed: 3.6, radius: 0.38,
    flying: false, vision: 8, detect: 0, buildTime: 13, traits: ['disguise'], producedAt: ['packet_factory'], requires: [],
    weapon: { damage: 11, type: 'corrupt', cooldown: 0.8, range: 3.5, projectileSpeed: 16, ground: true, air: true, bonusVs: { structure: 1.4 }, sound: 'burst' },
  },

  // ---------------------------------------------------------------- Zero Day: adaptive generalists
  {
    id: 'zero_hydra', name: 'Zero Hydra', description: 'Versatile ranged fighter that adapts to repeated damage types.',
    cost: { cpu: 105, data: 20 }, supply: 2, hp: 150, armor: 1, armorClass: 'medium', speed: 3.2, radius: 0.5,
    flying: false, vision: 8, detect: 0, buildTime: 18, traits: ['adaptive'], producedAt: ['packet_factory'], requires: [],
    weapon: { damage: 14, type: 'pierce', cooldown: 1, range: 5, projectileSpeed: 18, ground: true, air: true, sound: 'spore' },
  },
  {
    id: 'zero_titan', name: 'Zero Titan', description: 'Massive front-liner whose stomp slows everything around it.',
    cost: { cpu: 240, data: 90 }, supply: 4, hp: 520, armor: 4, armorClass: 'heavy', speed: 1.9, radius: 0.9,
    flying: false, vision: 8, detect: 0, buildTime: 40, traits: ['adaptive'], producedAt: ['packet_factory'], requires: ['security_operations_center'],
    weapon: { damage: 44, type: 'siege', cooldown: 1.9, range: 1.8, splash: 1.3, ground: true, air: false, bonusVs: { structure: 1.3 }, sound: 'cannon' },
    ability: 'stomp',
  },
  {
    id: 'zero_wraith', name: 'Zero Wraith', description: 'Fast flyer that dashes past defenses.',
    cost: { cpu: 135, data: 45 }, supply: 2, hp: 125, armor: 0, armorClass: 'air', speed: 5.6, radius: 0.48,
    flying: true, vision: 10, detect: 5, buildTime: 23, traits: ['adaptive'], producedAt: ['packet_factory'], requires: ['memory_extractor'],
    weapon: { damage: 14, type: 'arc', cooldown: 0.9, range: 4.2, ground: true, air: true, sound: 'beam' },
    ability: 'phase_dash',
  },
];

export const UNITS = Object.fromEntries(list.map((u) => [u.id, u])) as Record<UnitId, UnitDef>;
export const UNIT_IDS = list.map((u) => u.id);
