import type { TechDef, TechId } from './types';

const list: TechDef[] = [
  { id: 'heuristic_analysis', name: 'Heuristic Analysis', effect: 'Firewall Arrays detect hidden units within 7 cells; every unit detects within 2.5 cells.', cost: { cpu: 120, data: 50 }, time: 40, at: 'security_operations_center', requires: [] },
  { id: 'deep_packet_inspection', name: 'Deep Packet Inspection', effect: '+1 weapon range for units whose range is 3 or more.', cost: { cpu: 160, data: 80 }, time: 50, at: 'security_operations_center', requires: [] },
  { id: 'behavioral_analysis', name: 'Behavioral Analysis', effect: '+2 vision for all units and structures; scans last 50% longer.', cost: { cpu: 110, data: 50 }, time: 38, at: 'threat_intelligence_hub', requires: [] },
  { id: 'polymorphic_detection', name: 'Polymorphic Detection', effect: 'Halves the damage resistance adaptive enemies can build up.', cost: { cpu: 170, data: 90 }, time: 50, at: 'threat_intelligence_hub', requires: ['heuristic_analysis'] },
  { id: 'kernel_hardening', name: 'Kernel Hardening', effect: '+25% structure hit points.', cost: { cpu: 150, data: 60 }, time: 45, at: 'security_operations_center', requires: [] },
  { id: 'quantum_encryption', name: 'Quantum Encryption', effect: 'All units gain a regenerating 25-point shield; Encryption Node shields double.', cost: { cpu: 220, data: 140 }, time: 65, at: 'security_operations_center', requires: ['kernel_hardening'] },
  { id: 'distributed_processing', name: 'Distributed Processing', effect: '+25% unit production speed.', cost: { cpu: 180, data: 80 }, time: 50, at: 'security_operations_center', requires: [] },
  { id: 'zero_trust_architecture', name: 'Zero Trust Architecture', effect: 'Locks and sabotage last half as long; their channels take twice as long.', cost: { cpu: 150, data: 80 }, time: 45, at: 'security_operations_center', requires: ['heuristic_analysis'] },
  { id: 'ai_threat_prediction', name: 'AI Threat Prediction', effect: 'Automatic targeting favours the enemies a weapon hurts most and can finish soonest; +15% acquisition radius.', cost: { cpu: 160, data: 90 }, time: 50, at: 'threat_intelligence_hub', requires: ['behavioral_analysis'] },
  { id: 'autonomous_response', name: 'Autonomous Response', effect: 'Structures fire 25% faster; unit abilities recharge 20% faster.', cost: { cpu: 200, data: 120 }, time: 60, at: 'security_operations_center', requires: ['ai_threat_prediction'] },
];

export const TECHS = Object.fromEntries(list.map((t) => [t.id, t])) as Record<TechId, TechDef>;
export const TECH_IDS = list.map((t) => t.id);
