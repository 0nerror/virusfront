/** Mulberry32 step over a serializable 32-bit state. */
export interface RngState { rng: number }

export function random(s: RngState): number {
  s.rng = (s.rng + 0x6d2b79f5) | 0;
  let t = s.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

export const randInt = (s: RngState, n: number): number => Math.floor(random(s) * n);
