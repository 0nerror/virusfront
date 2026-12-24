import { ABILITIES } from '../data/abilities';
import { BALANCE, DT, secs, TICK_RATE } from '../data/balance';
import { BUILDINGS } from '../data/buildings';
import { UNITS } from '../data/units';
import { acquire, autocast, canHit, castAbility, inRange, tryFire, updateChannel, weaponOf } from './combat';
import { approach, goTo } from './movement';
import type { Building, ResourceNode, Unit } from './state';
import type { World } from './world';

/** Turns each unit's current order into movement intent, weapon fire and work for this tick. */
export function updateUnits(w: World): void {
  for (const b of w.state.buildings.values()) b.builders = 0;
  // Slots are recounted each tick from the miners themselves, so they can never leak.
  const miners = new Map<number, number>();
  for (const u of w.state.units.values()) if (u.mining) miners.set(u.mining, (miners.get(u.mining) ?? 0) + 1);
  for (const u of w.state.units.values()) {
    if (u.hp <= 0) continue;
    u.moving = false;
    if (updateChannel(w, u)) continue;
    const o = u.orders[0];
    if (!o) { idle(w, u); continue; }
    switch (o.type) {
      case 'move':
        if (goTo(w, u, o.x, o.z) || u.stuck >= 8) w.finishOrder(u);
        break;
      case 'attack_move': {
        const t = currentTarget(w, u, UNITS[u.def].vision * 0.9);
        if (t) { autocast(w, u); engage(w, u, t); } else if (goTo(w, u, o.x, o.z, 0.5) || u.stuck >= 8) w.finishOrder(u);
        break;
      }
      case 'attack': {
        const t = w.combatant(o.target), wp = weaponOf(u);
        if (!t || t.hp <= 0 || !wp || !canHit(wp, t) || !w.canTarget(u.owner, t)) { w.finishOrder(u); break; }
        u.target = t.id;
        if (!autocast(w, u)) engage(w, u, t);
        break;
      }
      case 'hold': {
        const wp = weaponOf(u);
        if (!wp) break;
        const t = currentTarget(w, u, w.range(u, wp) + UNITS[u.def].radius);
        if (t && inRange(w, u, t)) { autocast(w, u); tryFire(w, u, t); }
        break;
      }
      case 'follow': {
        const t = w.state.units.get(o.target);
        if (!t) { w.finishOrder(u); break; }
        if (!heal(w, u) && w.gap(u, t) > 1.6) approach(w, u, t);
        break;
      }
      case 'ability': useAbility(w, u, o); break;
      case 'gather': gather(w, u, o.node, miners); break;
      case 'return': if (deliver(w, u)) w.finishOrder(u); break;
      case 'build': construct(w, u, o.building); break;
      case 'repair': {
        const t = w.combatant(o.target);
        if (!t || t.hp <= 0 || t.hp >= t.maxHp || (t.kind === 'building' && !t.built)) { w.finishOrder(u); break; }
        repair(w, u, t);
        break;
      }
    }
  }
}

/** Keeps the current target while it stays valid; otherwise searches a few times per second. */
function currentTarget(w: World, u: Unit, radius: number): Unit | Building | null {
  const wp = weaponOf(u);
  if (!wp) return null;
  const cur = u.target ? w.combatant(u.target) : undefined;
  const valid = cur && cur.hp > 0 && w.canTarget(u.owner, cur) && canHit(wp, cur) && w.edgeDistance(u.x, u.z, cur) <= radius + 2;
  if ((w.tick + u.id) % (valid ? 15 : 4) === 0) {
    const best = acquire(w, u, radius);
    if (best && (!valid || !inRange(w, u, cur) || (cur.kind === 'building' && best.kind === 'unit'))) { u.target = best.id; return best; }
  }
  if (valid) return cur;
  if (u.target) { u.target = 0; u.goal = null; u.path = []; }
  return null;
}

function engage(w: World, u: Unit, t: Unit | Building): void {
  if (u.channel) return;
  if (inRange(w, u, t)) { tryFire(w, u, t); return; }
  const wp = weaponOf(u)!, d = w.gap(u, t);
  if (wp.minRange && d < wp.minRange) {
    const l = Math.max(0.01, Math.sqrt((u.x - t.x) ** 2 + (u.z - t.z) ** 2));
    goTo(w, u, u.x + ((u.x - t.x) / l) * 3, u.z + ((u.z - t.z) / l) * 3);
    return;
  }
  approach(w, u, t);
}

const LEASH = 9;
function idle(w: World, u: Unit): void {
  const def = UNITS[u.def];
  if (def.repair && !def.traits.includes('worker')) { autocast(w, u); if (heal(w, u)) return; }
  if (def.weapon) {
    const home2 = (u.x - u.homeX) ** 2 + (u.z - u.homeZ) ** 2;
    // Disguised units keep their cover until told to strike.
    const passive = def.traits.includes('disguise') && u.revealedUntil <= w.tick;
    const t = passive || home2 > LEASH * LEASH ? null : currentTarget(w, u, def.vision * 0.8);
    if (t) { autocast(w, u); engage(w, u, t); return; }
    u.target = 0;
    if (home2 > 4) goTo(w, u, u.homeX, u.homeZ, 0.8);
  }
}

/** Repairs the most damaged friend in reach. Returns true if it did. */
function heal(w: World, u: Unit): boolean {
  const r = UNITS[u.def].repair;
  if (!r) return false;
  let best: Unit | Building | undefined, worst = 1;
  const look = (t: Unit | Building): void => {
    if (t === u || t.owner !== u.owner || t.hp <= 0 || (t.kind === 'building' && !t.built)) return;
    const share = t.hp / t.maxHp;
    if (share < worst && w.gap(u, t) <= r.range + 3) { worst = share; best = t; }
  };
  w.spatial.near(u.x, u.z, r.range + 4, look);
  for (const b of w.state.buildings.values()) look(b);
  if (!best) return false;
  repair(w, u, best);
  return true;
}

function repair(w: World, u: Unit, t: Unit | Building): void {
  const r = UNITS[u.def].repair!;
  if (w.gap(u, t) > r.range) { approach(w, u, t); return; }
  u.facing = Math.atan2(t.x - u.x, t.z - u.z);
  const amount = Math.min(r.perSecond * DT, t.maxHp - t.hp);
  const cost = (t.kind === 'unit' ? UNITS[t.def].cost.cpu : BUILDINGS[t.def].cost.cpu) * BALANCE.repairCostShare * (amount / t.maxHp);
  const p = w.state.players[u.owner];
  if (p.cpu < cost) return;
  p.cpu -= cost;
  t.hp += amount;
  u.workAt = w.tick;
}

function useAbility(w: World, u: Unit, o: { ability: keyof typeof ABILITIES; target: number; x: number; z: number }): void {
  const a = ABILITIES[o.ability];
  if (u.abilityReadyAt > w.tick) { w.finishOrder(u); return; }
  if (a.target === 'self') { w.finishOrder(u); castAbility(w, u, undefined, u.x, u.z); return; }
  if (a.target === 'ground') {
    if ((u.x - o.x) ** 2 + (u.z - o.z) ** 2 > a.range * a.range) { if (goTo(w, u, o.x, o.z)) w.finishOrder(u); return; }
    w.finishOrder(u);
    castAbility(w, u, undefined, o.x, o.z);
    return;
  }
  const t = w.combatant(o.target);
  if (!t || t.hp <= 0 || !w.canTarget(u.owner, t)) { w.finishOrder(u); return; }
  if (w.gap(u, t) > a.range) { approach(w, u, t); if (u.stuck >= 6) w.finishOrder(u); return; }
  w.finishOrder(u);
  castAbility(w, u, t, t.x, t.z);
}

// ---------------------------------------------------------------------- economy
const kindOf = (n: ResourceNode): 'cpu' | 'data' => (n.def === 'processor_node' ? 'cpu' : 'data');

function findNode(w: World, u: Unit, type: 'cpu' | 'data', x: number, z: number, miners: Map<number, number>, r: number, needSlot: boolean): ResourceNode | null {
  let best: ResourceNode | null = null, bestD = r * r;
  for (const n of w.state.nodes.values()) {
    if (kindOf(n) !== type || (needSlot && (miners.get(n.id) ?? 0) >= BALANCE.nodeSlots)) continue;
    if (!w.fog[u.owner].explored[w.cellAt(n.x, n.z)]) continue;
    const d = (n.x - x) ** 2 + (n.z - z) ** 2;
    if (d < bestD) { bestD = d; best = n; }
  }
  return best;
}

function gather(w: World, u: Unit, nodeId: number, miners: Map<number, number>): void {
  const order = u.orders[0] as { type: 'gather'; node: number };
  if (u.cargo > 0) {
    const node = w.state.nodes.get(nodeId);
    // Keep a partial load of the same resource; anything else goes home first.
    if (u.cargo >= BALANCE.cargo[u.cargoType] || !node || kindOf(node) !== u.cargoType) { u.mining = 0; deliver(w, u); return; }
  }
  let n = w.state.nodes.get(nodeId);
  if (!n) {
    n = findNode(w, u, u.cargoType, u.x, u.z, miners, 16, false) ?? undefined;
    if (!n) {
      w.finishOrder(u);
      if (!u.orders.length) w.emit({ type: 'alert', owner: u.owner, kind: 'idle_worker', x: u.x, z: u.z });
      return;
    }
    order.node = n.id; u.mining = 0; u.goal = null;
  }
  const type = kindOf(n);
  u.cargoType = type;
  if (w.gap(u, n) > 0.9) {
    u.mining = 0;
    approach(w, u, n);
    if (u.stuck >= 6 || (!u.needPath && u.path.length > 0 && u.pathIdx >= u.path.length)) {
      const alt = findNode(w, u, type, u.x, u.z, miners, 16, true);
      if (alt && alt.id !== n.id) { order.node = alt.id; u.goal = null; u.stuck = 0; } else if (u.stuck >= 6) w.finishOrder(u);
    }
    return;
  }
  if (!u.mining) {
    if ((miners.get(n.id) ?? 0) >= BALANCE.nodeSlots) {
      const alt = findNode(w, u, type, n.x, n.z, miners, 9, true);
      if (alt) { order.node = alt.id; u.goal = null; }
      return;
    }
    u.mining = n.id;
    miners.set(n.id, (miners.get(n.id) ?? 0) + 1);
    let speed = 1;
    for (const b of w.state.buildings.values()) {
      const boost = BUILDINGS[b.def].miningBoost;
      if (boost && boost.type === type && b.owner === u.owner && b.built && b.lockedUntil <= w.tick && (b.x - n.x) ** 2 + (b.z - n.z) ** 2 <= boost.radius ** 2) speed = Math.max(speed, boost.speed);
    }
    u.workAt = w.tick + secs(BALANCE.mineTime[type] / speed);
  }
  u.facing = Math.atan2(n.x - u.x, n.z - u.z);
  if (w.tick < u.workAt) return;
  const take = Math.min(BALANCE.cargo[type] - u.cargo, n.amount);
  n.amount -= take; u.cargo += take; u.mining = 0;
  u.goal = null;
  if (n.amount <= 0) { w.removeNode(n); w.emit({ type: 'depleted', id: n.id, x: n.x, z: n.z }); }
}

/** Carries cargo to the nearest valid drop-off. Returns true once empty-handed. */
function deliver(w: World, u: Unit): boolean {
  if (u.cargo <= 0) return true;
  let best: Building | undefined, bestD = Infinity;
  for (const b of w.state.buildings.values()) {
    if (b.owner !== u.owner || !b.built || !BUILDINGS[b.def].dropoff.includes(u.cargoType)) continue;
    const d = w.edgeDistance(u.x, u.z, b);
    if (d < bestD) { bestD = d; best = b; }
  }
  if (!best) return false;
  if (w.gap(u, best) > 0.9) { approach(w, u, best); return false; }
  const p = w.state.players[u.owner];
  p[u.cargoType] += u.cargo;
  if (u.cargoType === 'cpu') p.stats.cpuMined += u.cargo; else p.stats.dataMined += u.cargo;
  w.emit({ type: 'deposit', owner: u.owner, id: u.id, resource: u.cargoType, amount: u.cargo });
  u.cargo = 0; u.goal = null; u.path = [];
  return true;
}

function construct(w: World, u: Unit, id: number): void {
  const b = w.state.buildings.get(id);
  if (!b || b.owner !== u.owner || b.built) {
    const def = b?.def;
    w.finishOrder(u);
    if (u.orders.length) return;
    // A finished drop-off or base puts its builder straight to work.
    const want = def === 'memory_extractor' ? 'data' : 'cpu';
    const n = findNode(w, u, want, u.x, u.z, new Map(), 13, false);
    if (n) w.setOrder(u, { type: 'gather', node: n.id }, false);
    return;
  }
  if (w.gap(u, b) > 1) { approach(w, u, b); if (u.stuck >= 8) w.finishOrder(u); return; }
  u.facing = Math.atan2(b.x - u.x, b.z - u.z);
  u.workAt = w.tick;
  b.builders++;
}

export function updateBuildings(w: World): void {
  for (const b of w.state.buildings.values()) {
    if (b.hp <= 0) continue;
    const def = BUILDINGS[b.def];
    if (!b.built) {
      if (!b.builders) continue;
      const step = (DT / def.buildTime) * (1 + (b.builders - 1) * BALANCE.extraBuilderRate);
      b.progress = Math.min(1, b.progress + step);
      b.hp = Math.min(b.maxHp, b.hp + b.maxHp * 0.9 * step);
      if (b.progress >= 1) {
        b.built = true;
        w.state.players[b.owner].stats.buildingsBuilt++;
        w.emit({ type: 'constructed', id: b.id, owner: b.owner, def: b.def });
      }
      continue;
    }
    if (b.lockedUntil > w.tick) continue;
    if (b.upgrading) {
      b.upgrading.progress += DT;
      if (b.upgrading.progress >= b.upgrading.total) {
        b.upgrading = null; b.level = 2;
        b.maxHp += def.upgrade!.hp; b.hp += def.upgrade!.hp;
        w.emit({ type: 'upgraded', id: b.id, owner: b.owner, def: b.def });
      }
    }
    const r = b.research[0];
    if (r) {
      r.progress += DT;
      if (r.progress >= r.total) {
        b.research.shift();
        w.state.players[b.owner].techs.push(r.tech);
        if (r.tech === 'kernel_hardening') for (const o of w.state.buildings.values()) if (o.owner === b.owner) { o.hp *= 1.25; o.maxHp = Math.round(o.maxHp * 1.25); o.hp = Math.min(o.hp, o.maxHp); }
        w.emit({ type: 'researched', owner: b.owner, tech: r.tech });
      }
    }
    const q = b.queue[0];
    if (q) {
      // Losing relays mid-queue pauses production rather than exceeding the cap.
      if (q.progress === 0 && w.supplyUsed(b.owner) > w.supplyCap(b.owner)) {
        if (w.tick % secs(10) === 0) w.emit({ type: 'alert', owner: b.owner, kind: 'supply', x: b.x, z: b.z });
        continue;
      }
      q.progress += DT * (w.hasTech(b.owner, 'distributed_processing') ? 1.25 : 1);
      if (q.progress >= q.total) { b.queue.shift(); deploy(w, b, q.unit); }
    }
  }
}

function deploy(w: World, b: Building, unit: Unit['def']): void {
  const to = b.rally ?? { x: w.map.size / 2, z: w.map.size / 2 };
  const dx = to.x - b.x, dz = to.z - b.z, l = Math.max(Math.abs(dx), Math.abs(dz), 0.01), h = b.size / 2 + 1;
  const u = w.spawnUnit(unit, b.owner, b.x + (dx / l) * h, b.z + (dz / l) * h);
  w.state.players[b.owner].stats.unitsBuilt++;
  w.emit({ type: 'trained', id: u.id, owner: u.owner, def: u.def, at: b.id });
  if (!b.rally) return;
  const node = w.state.nodes.get(b.rally.target);
  if (node && UNITS[unit].traits.includes('worker')) w.setOrder(u, { type: 'gather', node: node.id }, false);
  else w.setOrder(u, { type: UNITS[unit].weapon ? 'attack_move' : 'move', x: b.rally.x, z: b.rally.z }, false);
}

export const isIdleWorker = (u: Unit): boolean => UNITS[u.def].traits.includes('worker') && u.orders.length === 0;
export const secondsLeft = (w: World, until: number): number => Math.max(0, (until - w.tick) / TICK_RATE);
