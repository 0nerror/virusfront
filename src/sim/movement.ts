import { DT, TICK_RATE } from '../data/balance';
import { clearanceFor, type GoalRect } from './nav';
import type { Entity, Unit } from './state';
import type { World } from './world';

/** Searches per tick. Units over budget wait their turn, oldest request first. */
export const PATH_BUDGET = 24;

const sameRect = (a: GoalRect | null, b: GoalRect): boolean => !!a && a.x0 === b.x0 && a.z0 === b.z0 && a.x1 === b.x1 && a.z1 === b.z1;

function request(w: World, u: Unit, goal: GoalRect): void {
  u.moving = true;
  if (sameRect(u.goal, goal)) return;
  // A drifting target does not deserve a new search until it has moved a meaningful share of the distance.
  if (u.goal && u.pathIdx < u.path.length && !u.needPath) {
    const shift = Math.abs(u.goal.x0 - goal.x0) + Math.abs(u.goal.z0 - goal.z0);
    const dist = Math.abs(u.x - goal.x0) + Math.abs(u.z - goal.z0);
    if (shift < 1 + dist * 0.15) return;
  }
  u.goal = goal;
  if (!u.needPath) { u.needPath = true; u.needPathSince = w.tick; }
}

/** Walk to a point. Returns true on arrival. */
export function goTo(w: World, u: Unit, x: number, z: number, tolerance = 0.3): boolean {
  const dx = x - u.x, dz = z - u.z, d2 = dx * dx + dz * dz;
  if (d2 <= tolerance * tolerance) { u.moving = false; return true; }
  const cx = Math.floor(x), cz = Math.floor(z);
  u.aimX = x; u.aimZ = z;
  request(w, u, { x0: cx, z0: cz, x1: cx, z1: cz });
  // The path has ended as close as terrain allows, or a settled crowd fills the spot.
  if (!u.needPath && u.path.length && u.pathIdx >= u.path.length) { u.moving = false; return true; }
  if (u.stuck >= 2 && d2 < 9) { u.moving = false; return true; }
  return false;
}

/** Walk until adjacent to an entity's edge. */
export function approach(w: World, u: Unit, e: Entity): void {
  if (e.kind === 'unit') { goTo(w, u, e.x, e.z, 0.05); return; }
  const ring = 1 + clearanceFor(w.unitDef(u).radius);
  request(w, u, { x0: e.cx - ring, z0: e.cz - ring, x1: e.cx + e.size - 1 + ring, z1: e.cz + e.size - 1 + ring });
}

const working = (u: Unit): boolean => {
  const t = u.orders[0]?.type;
  return t === 'gather' || t === 'return' || t === 'build';
};

export function solvePaths(w: World): void {
  const waiting: Unit[] = [];
  for (const u of w.state.units.values()) {
    // An order can drop its goal after asking to move, e.g. a miner switching nodes; it asks again next tick.
    if (!u.moving || !u.goal) { u.needPath = false; continue; }
    if (u.path.length && u.pathVersion !== w.nav.version && !u.needPath && !w.unitDef(u).flying) {
      // The board changed. Only re-search if the remaining route is now obstructed.
      const c = clearanceFor(w.unitDef(u).radius);
      let ax = u.x, az = u.z, ok = true;
      for (let i = u.pathIdx; i < u.path.length && ok; i += 2) {
        ok = w.nav.clearLine(ax, az, u.path[i], u.path[i + 1], c);
        ax = u.path[i]; az = u.path[i + 1];
      }
      if (ok) u.pathVersion = w.nav.version;
      else { u.needPath = true; u.needPathSince = w.tick; }
    }
    if (u.needPath) waiting.push(u);
  }
  waiting.sort((a, b) => a.needPathSince - b.needPathSince || a.id - b.id);
  let budget = PATH_BUDGET;
  for (const u of waiting) {
    const g = u.goal!;
    if (w.unitDef(u).flying) {
      const x = Math.max(g.x0 + 0.5, Math.min(g.x1 + 0.5, u.x)), z = Math.max(g.z0 + 0.5, Math.min(g.z1 + 0.5, u.z));
      u.path = [x, z];
    } else {
      if (budget-- <= 0) break;
      u.path = w.nav.findPath(u.x, u.z, g, clearanceFor(w.unitDef(u).radius)) ?? [u.x, u.z];
    }
    const n = u.path.length;
    if (g.x0 === g.x1 && g.z0 === g.z1 && Math.floor(u.path[n - 2]) === g.x0 && Math.floor(u.path[n - 1]) === g.z0 && Math.floor(u.aimX) === g.x0 && Math.floor(u.aimZ) === g.z0) {
      u.path[n - 2] = u.aimX; u.path[n - 1] = u.aimZ;
    }
    u.pathIdx = 0; u.needPath = false; u.pathVersion = w.nav.version;
    u.probeX = u.x; u.probeZ = u.z;
  }
}

export function moveUnits(w: World): void {
  const units = [...w.state.units.values()];
  const push = new Float64Array(units.length * 2);
  const index = new Map<number, number>();
  units.forEach((u, i) => index.set(u.id, i));

  for (let i = 0; i < units.length; i++) {
    const u = units[i], def = w.unitDef(u);
    let dx = 0, dz = 0;
    const speed = w.speed(u);
    if (u.moving && speed > 0) {
      const step = speed * DT;
      while (u.pathIdx < u.path.length) {
        const tx = u.path[u.pathIdx] - u.x, tz = u.path[u.pathIdx + 1] - u.z, d = Math.sqrt(tx * tx + tz * tz);
        const last = u.pathIdx + 2 >= u.path.length;
        if (d <= (last ? step * 0.6 : Math.max(step, 0.35))) { u.pathIdx += 2; continue; }
        const s = Math.min(step, d);
        dx = (tx / d) * s; dz = (tz / d) * s;
        break;
      }
    }
    // Separation, plus a consistent sidestep around anything directly ahead.
    if (!working(u)) {
      const moving = dx !== 0 || dz !== 0;
      let px = 0, pz = 0, side = 0;
      w.spatial.near(u.x, u.z, def.radius + 1.3, (o) => {
        if (o === u || working(o)) return;
        const od = w.unitDef(o);
        if (od.flying !== def.flying) return;
        let ex = u.x - o.x, ez = u.z - o.z, d = Math.sqrt(ex * ex + ez * ez);
        const min = def.radius + od.radius;
        if (d < min) {
          if (d < 1e-4) { ex = u.id > o.id ? 1 : -1; ez = u.id > o.id ? 0.37 : -0.37; d = 1; }
          const heavy = od.radius ** 2 / (od.radius ** 2 + def.radius ** 2);
          // Holding or fighting units give way less than idle ones.
          const planted = !moving && (u.target !== 0 || u.orders[0]?.type === 'hold') ? 0.35 : 1;
          const f = ((min - d) / d) * heavy * planted;
          px += ex * f; pz += ez * f;
        }
        if (moving && d < min + 0.45) {
          const ahead = -(ex * dx + ez * dz) / (d * Math.sqrt(dx * dx + dz * dz));
          const closing = o.vx * dx + o.vz * dz < 0.5 * (dx * dx + dz * dz) * TICK_RATE;
          if (ahead > 0.5 && closing) side += ahead;
        }
      });
      if (side > 0) {
        const s = Math.min(0.9, side * 0.8);
        const nx = dx - dz * s, nz = dz + dx * s, m = Math.sqrt(1 + s * s);
        dx = nx / m; dz = nz / m;
      }
      const cap = Math.max(def.speed * DT * 0.8, 0.06), pl = Math.sqrt(px * px + pz * pz);
      if (pl > cap) { px *= cap / pl; pz *= cap / pl; }
      if (u.rootedUntil <= w.tick) { dx += px; dz += pz; }
    }
    push[i * 2] = dx; push[i * 2 + 1] = dz;
  }

  const S = w.map.size;
  for (let i = 0; i < units.length; i++) {
    const u = units[i], def = w.unitDef(u);
    const dx = push[i * 2], dz = push[i * 2 + 1], ox = u.x, oz = u.z;
    if (def.flying) {
      u.x = Math.max(1, Math.min(S - 1, u.x + dx)); u.z = Math.max(1, Math.min(S - 1, u.z + dz));
    } else {
      const c = clearanceFor(def.radius);
      if (!w.nav.walkable(u.x, u.z, c)) escape(w, u, def.speed * DT);
      else if (w.nav.walkable(u.x + dx, u.z + dz, c)) { u.x += dx; u.z += dz; }
      else if (w.nav.walkable(u.x + dx, u.z, c)) u.x += dx;
      else if (w.nav.walkable(u.x, u.z + dz, c)) u.z += dz;
    }
    u.vx = (u.x - ox) * TICK_RATE; u.vz = (u.z - oz) * TICK_RATE;
    if (u.moving && u.vx * u.vx + u.vz * u.vz > 0.25) u.facing = Math.atan2(u.vx, u.vz);

    if ((w.tick + u.id) % TICK_RATE === 0) {
      if (u.moving && !u.needPath && u.path.length && u.rootedUntil <= w.tick && !u.channel) {
        const moved = Math.sqrt((u.x - u.probeX) ** 2 + (u.z - u.probeZ) ** 2);
        if (moved < w.speed(u) * 0.2) { u.stuck++; u.needPath = true; u.needPathSince = w.tick; } else u.stuck = 0;
      }
      u.probeX = u.x; u.probeZ = u.z;
    }
  }
}

/** A structure or a tight squeeze left the unit on a blocked cell: walk straight to the nearest free one. */
function escape(w: World, u: Unit, step: number): void {
  const free = w.nav.nearestFree(u.x, u.z, clearanceFor(w.unitDef(u).radius));
  if (!free) return;
  const dx = free.x - u.x, dz = free.z - u.z, d = Math.sqrt(dx * dx + dz * dz), s = Math.max(step, 0.15);
  if (d <= s) { u.x = free.x; u.z = free.z; } else { u.x += (dx / d) * s; u.z += (dz / d) * s; }
}
