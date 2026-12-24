import type { DamageType } from '../data/types';
import { DAMAGE_TYPES_PLAYER } from '../data/types';
import { secs } from '../data/balance';
import type { Building, Unit } from './state';
import type { World } from './world';

/**
 * Zero Day's shared memory, used by the last mission. Everything on its side grows resistant to the damage
 * it meets most, and forgets what it stops meeting. Later the Nexus itself rewrites its shell in phases.
 * All state lives in `mode.flags`, so it is saved with the match:
 *   learning 1 while active, learnCap highest resistance, learn_<type> 0..cap
 *   samples, boss (structure id), phase, immune (1 + index of the type, 0 for none), hurt_<type> since the last rewrite
 */
export const LEARNABLE = DAMAGE_TYPES_PLAYER;
/** Resistance gained per point of damage, and lost per second. */
const LEARN = 0.00026, FORGET = 0.0014;
/** Below this it counts as unfamiliar, and kills are worth double. */
export const FAMILIAR = 0.12;
/** Shares of its health at which the Nexus rewrites itself. */
const REWRITES = [2 / 3, 1 / 3];

const flags = (w: World): Record<string, number> => w.state.mode.flags;
export const learned = (w: World, type: DamageType): number => flags(w)[`learn_${type}`] ?? 0;
export const immuneTo = (w: World): DamageType | null => LEARNABLE[(flags(w).immune ?? 0) - 1] ?? null;

/** Share of a hit that gets through what Zero Day has learned. */
export function throughLearning(w: World, owner: number, type: DamageType): number {
  if (!flags(w).learning || owner !== 0) return 1;
  return 1 - learned(w, type) * (w.hasTech(owner, 'polymorphic_detection') ? 0.5 : 1);
}

/** Called after a hit by the player on anything hostile. */
export function study(w: World, t: Unit | Building, type: DamageType, dealt: number): void {
  const f = flags(w), key = `learn_${type}`;
  if (f.learning && t.kind === 'unit') {
    if (t.hp <= 0) f.samples += learned(w, type) < FAMILIAR ? 2 : 1;
    f[key] = Math.min(f.learnCap, (f[key] ?? 0) + dealt * LEARN);
  }
  if (f.boss !== t.id) return;
  const phase = f.phase ?? 0, floor = t.maxHp * (REWRITES[phase] ?? -1);
  f[`hurt_${type}`] = (f[`hurt_${type}`] ?? 0) + dealt;
  if (t.hp > floor) return;
  // One volley can never skip a phase.
  t.hp = floor;
  let worst = 0;
  LEARNABLE.forEach((k, i) => { if ((f[`hurt_${k}`] ?? 0) > (f[`hurt_${LEARNABLE[worst]}`] ?? 0)) worst = i; });
  for (const k of LEARNABLE) f[`hurt_${k}`] = 0;
  f.phase = phase + 1; f.immune = worst + 1;
  w.emit({ type: 'rewrite', id: t.id, immune: LEARNABLE[worst], phase: f.phase, x: t.x, z: t.z });
}

/** Runs four times a second. */
export function forget(w: World): void {
  const f = flags(w);
  for (const k of LEARNABLE) if (f[`learn_${k}`]) f[`learn_${k}`] = Math.max(0, f[`learn_${k}`] - FORGET / 4);
}
export const wipe = (w: World): void => { const f = flags(w); f.learning = 0; f.patched = w.tick || secs(1); for (const k of LEARNABLE) delete f[`learn_${k}`]; };
