import type { World } from './world';

/** Per-player knowledge of the board. `visible` and `detected` are rebuilt; `explored` accumulates. */
export class Fog {
  readonly visible: Uint8Array;
  readonly detected: Uint8Array;
  readonly explored: Uint8Array;
  constructor(readonly size: number) {
    this.visible = new Uint8Array(size * size);
    this.detected = new Uint8Array(size * size);
    this.explored = new Uint8Array(size * size);
  }
}

/** Ticks between refreshes. */
export const FOG_INTERVAL = 4;

export function updateFog(w: World): void {
  for (const f of w.fog) { f.visible.fill(0); f.detected.fill(0); }
  const S = w.map.size, height = w.map.height;

  const reveal = (owner: number, x: number, z: number, r: number, detect: number, seesHigh: boolean): void => {
    const own = w.state.players[owner];
    for (let p = 0; p < w.fog.length; p++) {
      if (w.state.players[p].team !== own.team) continue;
      const f = w.fog[p];
      const eye = height[w.cellAt(x, z)] + 0.4;
      const R = Math.max(r, detect), r2 = r * r, d2 = detect * detect;
      const x0 = Math.max(0, Math.floor(x - R)), x1 = Math.min(S - 1, Math.floor(x + R));
      const z0 = Math.max(0, Math.floor(z - R)), z1 = Math.min(S - 1, Math.floor(z + R));
      for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
        const dx = cx + 0.5 - x, dz = cz + 0.5 - z, d = dx * dx + dz * dz, i = cz * S + cx;
        if (d <= r2 && (seesHigh || height[i] <= eye)) { f.visible[i] = 1; f.explored[i] = 1; }
        if (d <= d2) f.detected[i] = 1;
      }
    }
  };

  for (const u of w.state.units.values()) {
    const def = w.unitDef(u);
    reveal(u.owner, u.x, u.z, w.vision(u), w.detection(u), def.flying);
  }
  for (const b of w.state.buildings.values()) {
    if (b.built) reveal(b.owner, b.x, b.z, w.vision(b), w.detection(b), true);
    else reveal(b.owner, b.x, b.z, b.size / 2 + 2, 0, true);
  }
  for (const zone of w.state.zones) if (zone.type === 'scan') reveal(zone.owner, zone.x, zone.z, zone.r, zone.r, true);

  for (let p = 0; p < w.fog.length; p++) {
    const mem = w.state.players[p].memory;
    for (const b of w.state.buildings.values()) {
      if (w.hostile(p, b.owner) && w.canSee(p, b)) mem[b.id] = { id: b.id, def: b.def, owner: b.owner, x: b.x, z: b.z, size: b.size, tick: w.state.tick };
    }
    // Forget a remembered structure only once its ground is seen to be empty.
    for (const key of Object.keys(mem)) {
      const m = mem[+key];
      if (!w.state.buildings.has(m.id) && w.fog[p].visible[w.cellAt(m.x, m.z)]) delete mem[+key];
    }
  }
}
