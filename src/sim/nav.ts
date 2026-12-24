import type { GameMap } from '../data/maps';

/** Clearance class: 0 fits one cell, 1 needs the surrounding 3x3 free. */
export type Clearance = 0 | 1;
export const clearanceFor = (radius: number): Clearance => (radius > 0.6 ? 1 : 0);

export interface GoalRect { x0: number; z0: number; x1: number; z1: number }

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
const SQRT2 = Math.SQRT2;

/** Walkability, connectivity and A* over the map plus placed structures. */
export class NavGrid {
  readonly size: number;
  readonly occupied: Uint8Array;
  readonly pass: [Uint8Array, Uint8Array];
  readonly region: [Int32Array, Int32Array];
  version = 0;
  /** Nodes expanded by the most recent search; used by tests and profiling. */
  lastExpanded = 0;

  private readonly terrain: Uint8Array;
  private readonly g: Float32Array;
  private readonly from: Int32Array;
  private readonly stamp: Uint32Array;
  private readonly closed: Uint32Array;
  private gen = 0;
  private readonly heapI: Int32Array;
  private readonly heapF: Float32Array;
  private heapN = 0;
  private readonly flood: Int32Array;

  constructor(map: GameMap) {
    const n = map.size * map.size;
    this.size = map.size;
    this.terrain = map.blocked;
    this.occupied = new Uint8Array(n);
    this.pass = [new Uint8Array(n), new Uint8Array(n)];
    this.region = [new Int32Array(n), new Int32Array(n)];
    this.g = new Float32Array(n);
    this.from = new Int32Array(n);
    this.stamp = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.heapI = new Int32Array(n * 8);
    this.heapF = new Float32Array(n * 8);
    this.flood = new Int32Array(n);
    this.rebuild();
  }

  setRect(cx: number, cz: number, size: number, value: 0 | 1): void {
    for (let z = cz; z < cz + size; z++) for (let x = cx; x < cx + size; x++) this.occupied[z * this.size + x] = value;
  }

  rebuild(): void {
    this.computePass(this.occupied, this.pass);
    this.label(this.pass[0], this.region[0]);
    this.label(this.pass[1], this.region[1]);
    this.version++;
  }

  private computePass(occ: Uint8Array, out: [Uint8Array, Uint8Array]): void {
    const S = this.size, [p0, p1] = out;
    for (let i = 0; i < p0.length; i++) p0[i] = this.terrain[i] || occ[i] ? 0 : 1;
    p1.fill(0);
    for (let z = 1; z < S - 1; z++) for (let x = 1; x < S - 1; x++) {
      const i = z * S + x;
      if (p0[i] && p0[i - 1] && p0[i + 1] && p0[i - S] && p0[i + S] && p0[i - S - 1] && p0[i - S + 1] && p0[i + S - 1] && p0[i + S + 1]) p1[i] = 1;
    }
  }

  /** 4-connected flood fill. Diagonal steps never cut corners, so this matches A* reachability. */
  private label(pass: Uint8Array, region: Int32Array): number[] {
    const S = this.size, q = this.flood, sizes = [0];
    region.fill(0);
    for (let s = 0; s < pass.length; s++) {
      if (!pass[s] || region[s]) continue;
      const id = sizes.length;
      let head = 0, tail = 0;
      q[tail++] = s; region[s] = id;
      while (head < tail) {
        const i = q[head++];
        for (const j of [i - 1, i + 1, i - S, i + S]) if (pass[j] && !region[j]) { region[j] = id; q[tail++] = j; }
      }
      sizes.push(tail);
    }
    return sizes;
  }

  /** True if a footprint would cut off a meaningful area for small or large units. */
  wouldSeal(cx: number, cz: number, size: number): boolean {
    const occ = this.occupied.slice();
    for (let z = cz; z < cz + size; z++) for (let x = cx; x < cx + size; x++) occ[z * this.size + x] = 1;
    const pass: [Uint8Array, Uint8Array] = [new Uint8Array(occ.length), new Uint8Array(occ.length)];
    this.computePass(occ, pass);
    const next = new Int32Array(occ.length);
    for (const c of [0, 1] as const) {
      const sizes = this.label(pass[c], next);
      const biggest = new Map<number, number>();
      const pieces = new Map<number, Set<number>>();
      for (let i = 0; i < next.length; i++) {
        const old = this.region[c][i];
        if (!next[i] || !old) continue;
        let set = pieces.get(old);
        if (!set) pieces.set(old, (set = new Set()));
        set.add(next[i]);
      }
      const tolerance = c === 0 ? 8 : 40;
      for (const [old, set] of pieces) {
        for (const id of set) biggest.set(old, Math.max(biggest.get(old) ?? 0, sizes[id]));
        let lost = -biggest.get(old)!;
        for (const id of set) lost += sizes[id];
        if (lost > tolerance) return true;
      }
    }
    return false;
  }

  inBounds(cx: number, cz: number): boolean { return cx >= 0 && cz >= 0 && cx < this.size && cz < this.size; }

  walkable(x: number, z: number, c: Clearance): boolean {
    const cx = Math.floor(x), cz = Math.floor(z);
    return this.inBounds(cx, cz) && this.pass[c][cz * this.size + cx] === 1;
  }

  /** Nearest cell accepted by `ok`, searching outward in square rings. Returns -1 if none. */
  nearest(x: number, z: number, maxR: number, ok: (i: number) => boolean): number {
    const cx = Math.floor(x), cz = Math.floor(z), S = this.size;
    let best = -1, bestD = Infinity;
    for (let r = 0; r <= maxR; r++) {
      if (best >= 0 && r * r > bestD + 2 * r) break;
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx += Math.abs(dz) === r ? 1 : Math.max(1, 2 * r)) {
        const nx = cx + dx, nz = cz + dz;
        if (!this.inBounds(nx, nz)) continue;
        const i = nz * S + nx;
        if (!ok(i)) continue;
        const ex = nx + 0.5 - x, ez = nz + 0.5 - z, d = ex * ex + ez * ez;
        if (d < bestD) { bestD = d; best = i; }
      }
    }
    return best;
  }

  nearestFree(x: number, z: number, c: Clearance, region = 0): { x: number; z: number } | null {
    const p = this.pass[c], reg = this.region[c];
    const i = this.nearest(x, z, this.size, (j) => p[j] === 1 && (region === 0 || reg[j] === region));
    return i < 0 ? null : { x: (i % this.size) + 0.5, z: Math.floor(i / this.size) + 0.5 };
  }

  regionAt(x: number, z: number, c: Clearance): number {
    return this.walkable(x, z, c) ? this.region[c][Math.floor(z) * this.size + Math.floor(x)] : 0;
  }

  private push(i: number, f: number): void {
    let k = this.heapN++;
    const I = this.heapI, F = this.heapF;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (F[p] <= f) break;
      I[k] = I[p]; F[k] = F[p]; k = p;
    }
    I[k] = i; F[k] = f;
  }

  private pop(): number {
    const I = this.heapI, F = this.heapF, top = I[0], n = --this.heapN;
    if (n > 0) {
      const i = I[n], f = F[n];
      let k = 0;
      for (;;) {
        let c = 2 * k + 1;
        if (c >= n) break;
        if (c + 1 < n && F[c + 1] < F[c]) c++;
        if (F[c] >= f) break;
        I[k] = I[c]; F[k] = F[c]; k = c;
      }
      I[k] = i; F[k] = f;
    }
    return top;
  }

  /**
   * A* to any cell inside `goal` (inclusive cell bounds). Unreachable goals resolve to the closest
   * reachable cell. Returns smoothed waypoints as [x, z, x, z, ...], or null with no usable start.
   */
  findPath(sx: number, sz: number, goal: GoalRect, c: Clearance): number[] | null {
    const S = this.size, pass = this.pass[c], region = this.region[c];
    this.lastExpanded = 0;
    let start = Math.floor(sz) * S + Math.floor(sx);
    const path: number[] = [];
    if (!this.inBounds(Math.floor(sx), Math.floor(sz)) || !pass[start]) {
      start = this.nearest(sx, sz, S, (i) => pass[i] === 1);
      if (start < 0) return null;
      path.push((start % S) + 0.5, Math.floor(start / S) + 0.5);
    }
    const reg = region[start];
    let { x0, z0, x1, z1 } = goal;
    x0 = Math.max(0, x0); z0 = Math.max(0, z0); x1 = Math.min(S - 1, x1); z1 = Math.min(S - 1, z1);
    let reachable = false;
    for (let z = z0; z <= z1 && !reachable; z++) for (let x = x0; x <= x1; x++) if (region[z * S + x] === reg) { reachable = true; break; }
    if (!reachable) {
      const i = this.nearest((x0 + x1 + 1) / 2, (z0 + z1 + 1) / 2, S, (j) => region[j] === reg);
      if (i < 0) return null;
      x0 = x1 = i % S; z0 = z1 = Math.floor(i / S);
    }
    const h = (i: number): number => {
      const x = i % S, z = (i / S) | 0;
      const dx = x < x0 ? x0 - x : x > x1 ? x - x1 : 0, dz = z < z0 ? z0 - z : z > z1 ? z - z1 : 0;
      return dx > dz ? dx + (SQRT2 - 1) * dz : dz + (SQRT2 - 1) * dx;
    };
    const gen = ++this.gen;
    this.heapN = 0;
    this.g[start] = 0; this.from[start] = -1; this.stamp[start] = gen;
    this.push(start, h(start));
    let end = -1;
    while (this.heapN > 0) {
      const i = this.pop();
      if (this.closed[i] === gen) continue;
      this.closed[i] = gen;
      this.lastExpanded++;
      if (h(i) === 0) { end = i; break; }
      const gi = this.g[i];
      for (let d = 0; d < 8; d++) {
        const dx = DIRS[d][0], dz = DIRS[d][1], j = i + dz * S + dx;
        if (!pass[j] || this.closed[j] === gen) continue;
        if (d >= 4 && (!pass[i + dx] || !pass[i + dz * S])) continue;
        const g = gi + (d >= 4 ? SQRT2 : 1);
        if (this.stamp[j] === gen && g >= this.g[j] - 1e-6) continue;
        this.stamp[j] = gen; this.g[j] = g; this.from[j] = i;
        this.push(j, g + h(j) * 1.001);
      }
    }
    if (end < 0) return null;
    const cells: number[] = [];
    for (let i = end; i !== -1; i = this.from[i]) cells.push(i);
    cells.reverse();
    let k = 0;
    while (k < cells.length - 1) {
      let far = k + 1;
      for (let j = k + 2; j < cells.length; j++) {
        if (!this.clearLine((cells[k] % S) + 0.5, ((cells[k] / S) | 0) + 0.5, (cells[j] % S) + 0.5, ((cells[j] / S) | 0) + 0.5, c)) break;
        far = j;
      }
      k = far;
      path.push((cells[k] % S) + 0.5, ((cells[k] / S) | 0) + 0.5);
    }
    if (path.length === 0) path.push((end % S) + 0.5, ((end / S) | 0) + 0.5);
    return path;
  }

  /** Straight walk check with a little width, so smoothed paths do not graze corners. */
  clearLine(ax: number, az: number, bx: number, bz: number, c: Clearance): boolean {
    const dx = bx - ax, dz = bz - az, len = Math.sqrt(dx * dx + dz * dz);
    if (len < 1e-6) return this.walkable(ax, az, c);
    const ox = (-dz / len) * 0.3, oz = (dx / len) * 0.3, n = Math.ceil(len / 0.25);
    for (let i = 0; i <= n; i++) {
      const x = ax + (dx * i) / n, z = az + (dz * i) / n;
      if (!this.walkable(x + ox, z + oz, c) || !this.walkable(x - ox, z - oz, c)) return false;
    }
    return true;
  }
}
