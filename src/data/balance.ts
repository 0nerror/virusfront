import type { ArmorClass, DamageType } from './types';

export const TICK_RATE = 20;
export const DT = 1 / TICK_RATE;
export const secs = (s: number): number => Math.round(s * TICK_RATE);

/** Damage multiplier by damage type and armor class, applied before flat armor. */
export const DAMAGE_TABLE: Record<DamageType, Record<ArmorClass, number>> = {
  packet: { light: 1.1, medium: 0.9, heavy: 0.6, air: 1, structure: 0.5 },
  arc: { light: 1.15, medium: 1, heavy: 0.8, air: 0.9, structure: 0.6 },
  pierce: { light: 0.8, medium: 1.1, heavy: 1.2, air: 1.1, structure: 0.7 },
  siege: { light: 0.7, medium: 0.9, heavy: 1.1, air: 0.6, structure: 1.2 },
  corrupt: { light: 1, medium: 1, heavy: 0.75, air: 1, structure: 0.8 },
};

export const BALANCE = {
  startCpu: 300,
  startData: 0,
  startWorkers: 4,
  supplyMax: 120,
  queueMax: 5,
  nodeAmount: { processor_node: 2000, memory_bank: 1400 },
  nodeSlots: 3,
  cargo: { cpu: 6, data: 5 },
  mineTime: { cpu: 2, data: 2.6 },
  /** Refund for a cancelled construction once work has begun. Untouched sites refund in full. */
  constructionRefund: 0.75,
  extraBuilderRate: 0.5,
  /** Repairing a structure from zero to full costs this share of its price. */
  repairCostShare: 0.25,
  minCoreToNode: 3,
  shieldRegen: 5,
  shieldDelay: 6,
  adaptPerHit: 0.03,
  adaptCap: 0.3,
  adaptDecay: 0.02,
  corruptionSpeed: 1.15,
  corruptionRegen: 1.5,
  corruptionSlow: 0.9,
  corruptionCoreRadius: 11,
  corruptionBuildingRadius: 5,
  revealAfterAttack: 3,
};
