import type { AbilityDef, AbilityId } from './types';

const list: AbilityDef[] = [
  { id: 'overclock', name: 'Overclock', description: 'Attack 60% faster for 5s.', target: 'self', cooldown: 22, range: 0, radius: 0, duration: 5, power: 1.6 },
  { id: 'barrier', name: 'Deploy Barrier', description: 'A 3-cell barrier absorbs 260 damage dealt to allies inside, for up to 9s.', target: 'self', cooldown: 30, range: 0, radius: 3, duration: 9, power: 260 },
  { id: 'deep_scan', name: 'Deep Scan', description: 'Reveals and detects a 7-cell area for 7s.', target: 'ground', cooldown: 26, range: 18, radius: 7, duration: 7, power: 0 },
  { id: 'afterburner', name: 'Afterburner', description: 'Move 70% faster for 5s.', target: 'self', cooldown: 20, range: 0, radius: 0, duration: 5, power: 1.7 },
  { id: 'containment', name: 'Containment', description: 'Immobilizes one unit for 4s and slows enemies within 2.5 cells by 50%. The target is then immune for 6s.', target: 'enemy_unit', cooldown: 18, range: 6, radius: 2.5, duration: 4, power: 0.5 },
  { id: 'patch_pulse', name: 'Patch Pulse', description: 'Restores 60 HP to allies within 4 cells and removes locks and sabotage.', target: 'self', cooldown: 24, range: 0, radius: 4, duration: 0, power: 60 },
  { id: 'trace', name: 'Packet Trace', description: 'Target takes 25% more damage for 10s and cannot hide.', target: 'enemy_unit', cooldown: 16, range: 8, radius: 0, duration: 10, power: 1.25 },
  { id: 'sandbox_field', name: 'Sandbox Field', description: 'Enemies in a 4-cell field move 50% slower and deal 25% less damage for 9s.', target: 'ground', cooldown: 32, range: 7, radius: 4, duration: 9, power: 0.5 },
  { id: 'purge', name: 'Root Purge', description: 'Deals 170 damage to a structure and disables it for 5s.', target: 'enemy_building', cooldown: 26, range: 6, radius: 0, duration: 5, power: 170 },
  { id: 'sinkhole', name: 'Traffic Sinkhole', description: 'Swallows up to 24 enemy projectiles entering a 5-cell radius over 8s.', target: 'self', cooldown: 34, range: 0, radius: 5, duration: 8, power: 24 },

  { id: 'infest', name: 'Infest', description: 'Floods a 3-cell radius with corruption.', target: 'self', cooldown: 20, range: 0, radius: 3, duration: 0, power: 1 },
  { id: 'encrypt', name: 'Encrypt Structure', description: 'After a 3s channel, locks a structure for 12s: no production, research or weapons. Killing or immobilizing the caster stops it.', target: 'enemy_building', cooldown: 28, range: 5, radius: 0, duration: 12, channel: 3, power: 0 },
  { id: 'sabotage', name: 'Sabotage', description: 'After a 2s channel, disables a structure for 8s and deals 60 damage.', target: 'enemy_building', cooldown: 26, range: 1.8, radius: 0, duration: 8, channel: 2, power: 60 },
  { id: 'shroud', name: 'Shroud', description: 'Cloaks allies within 5 cells for 7s.', target: 'self', cooldown: 30, range: 0, radius: 5, duration: 7, power: 0 },
  { id: 'stomp', name: 'Stomp', description: 'Deals 25 damage and slows ground enemies within 3 cells by 40% for 3s.', target: 'self', cooldown: 16, range: 0, radius: 3, duration: 3, power: 25 },
  { id: 'phase_dash', name: 'Phase Dash', description: 'Moves 120% faster and takes 50% less damage for 2.5s.', target: 'self', cooldown: 15, range: 0, radius: 0, duration: 2.5, power: 2.2 },
];

export const ABILITIES = Object.fromEntries(list.map((a) => [a.id, a])) as Record<AbilityId, AbilityDef>;
