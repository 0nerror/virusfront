import type { Unit } from './state';

/** Uniform hash rebuilt every tick; answers "which units are near here" without scanning the world. */
export class SpatialGrid {
  private readonly cell = 4;
  private readonly w: number;
  private readonly buckets: Unit[][];

  constructor(size: number) {
    this.w = Math.ceil(size / this.cell);
    this.buckets = Array.from({ length: this.w * this.w }, () => []);
  }

  rebuild(units: Iterable<Unit>): void {
    for (const b of this.buckets) b.length = 0;
    for (const u of units) this.buckets[this.key(u.x, u.z)].push(u);
  }

  private clamp(v: number): number { return Math.max(0, Math.min(this.w - 1, Math.floor(v / this.cell))); }
  private key(x: number, z: number): number { return this.clamp(z) * this.w + this.clamp(x); }

  /** Visits units in cells overlapping the square around x,z. Callers do the exact distance test. */
  near(x: number, z: number, r: number, fn: (u: Unit) => void): void {
    const x0 = this.clamp(x - r), x1 = this.clamp(x + r), z0 = this.clamp(z - r), z1 = this.clamp(z + r);
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      const b = this.buckets[cz * this.w + cx];
      for (let i = 0; i < b.length; i++) fn(b[i]);
    }
  }
}
