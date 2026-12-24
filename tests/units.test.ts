import { describe, expect, it } from 'vitest';
import { getMap } from '../src/data/maps';
import { UNITS } from '../src/data/units';
import { NavGrid } from '../src/sim/nav';
import { FIELD, mine, quiet, run, spawn } from './helpers';

describe('pathfinding', () => {
  it('finds a legal route between the bases, close to the shortest', () => {
    const m = getMap('motherboard_basin'), nav = new NavGrid(m), [a, b] = m.starts;
    for (const c of [0, 1] as const) {
      const p = nav.findPath(a.x, a.z, { x0: Math.floor(b.x), z0: Math.floor(b.z), x1: Math.floor(b.x), z1: Math.floor(b.z) }, c)!;
      let x = a.x, z = a.z, len = 0;
      for (let i = 0; i < p.length; i += 2) { expect(nav.clearLine(x, z, p[i], p[i + 1], c)).toBe(true); len += Math.hypot(p[i] - x, p[i + 1] - z); x = p[i]; z = p[i + 1]; }
      expect([x, z]).toEqual([b.x, b.z]);
      expect(len).toBeLessThan(Math.hypot(b.x - a.x, b.z - a.z) * 1.4);
    }
  });
  it('resolves unreachable goals to the nearest reachable cell without flooding the map', () => {
    const m = getMap('motherboard_basin'), nav = new NavGrid(m);
    const p = nav.findPath(38, 75, { x0: 47, z0: 70, x1: 47, z1: 70 }, 0)!; // inside the coolant channel
    expect(nav.walkable(p.at(-2)!, p.at(-1)!, 0)).toBe(true);
    expect(Math.hypot(p.at(-2)! - 47.5, p.at(-1)! - 70.5)).toBeLessThan(6);
    expect(nav.lastExpanded).toBeLessThan(400);
  });
});

describe('movement', () => {
  it('walks around walls and never stands in one', () => {
    const sim = quiet(), w = sim.world, u = spawn(sim, 'sandbox_unit', 0, 24, 70);
    sim.issue(0, { type: 'move', units: [u.id], x: 24, z: 56 }); // the server wall is in between
    run(sim, 40, () => { expect(w.nav.walkable(u.x, u.z, 0)).toBe(true); return u.orders.length === 0; });
    expect(Math.hypot(u.x - 24, u.z - 56)).toBeLessThan(1);
  });
  it('spreads a group out instead of stacking it', () => {
    const sim = quiet(), us = Array.from({ length: 24 }, (_, i) => spawn(sim, i % 3 ? 'spam_blocker' : 'firewall_trooper', 0, 18 + (i % 6), 52 + Math.floor(i / 6)));
    sim.issue(0, { type: 'move', units: us.map((u) => u.id), x: 22, z: 34 });
    run(sim, 30, () => us.every((u) => !u.orders.length));
    expect(us.filter((u) => u.orders.length)).toHaveLength(0);
    run(sim, 2);
    let overlap = 0;
    for (const a of us) for (const b of us) if (a.id < b.id) overlap = Math.max(overlap, UNITS[a.def].radius + UNITS[b.def].radius - Math.hypot(a.x - b.x, a.z - b.z));
    expect(overlap).toBeLessThan(0.2);
  });
  it('lets two columns pass through a bridge head-on', () => {
    const sim = quiet(), a: number[] = [], b: number[] = [];
    for (let i = 0; i < 12; i++) { a.push(spawn(sim, 'spam_blocker', 0, 38 + (i % 3), 78 + Math.floor(i / 3)).id); b.push(spawn(sim, 'spam_blocker', 0, 55 + (i % 3), 78 + Math.floor(i / 3)).id); }
    sim.issue(0, { type: 'move', units: a, x: 58, z: 80 }); sim.issue(0, { type: 'move', units: b, x: 36, z: 80 });
    run(sim, 30);
    const at = (id: number) => sim.world.state.units.get(id)!.x;
    expect(a.every((id) => at(id) > 52)).toBe(true);
    expect(b.every((id) => at(id) < 43)).toBe(true);
  });
  it('honors queued orders and explicit moves past an enemy', () => {
    const sim = quiet(), u = spawn(sim, 'spam_blocker', 0, 14, 56), foe = spawn(sim, 'worm_runner', 1, 20, 54);
    foe.orders = [{ type: 'hold' }];
    sim.issue(0, { type: 'move', units: [u.id], x: 26, z: 56 });
    sim.issue(0, { type: 'move', units: [u.id], x: 26, z: 46, queued: true });
    expect(u.orders).toHaveLength(2);
    run(sim, 3);
    expect(u.target).toBe(0);
    expect(foe.hp).toBe(foe.maxHp);
    run(sim, 12);
    expect(Math.hypot(u.x - 26, u.z - 46)).toBeLessThan(9.5);
  });
  it('flies straight over the channel', () => {
    const sim = quiet(), u = spawn(sim, 'umbrella_interceptor', 0, 40, 74);
    sim.issue(0, { type: 'move', units: [u.id], x: 56, z: 74 });
    run(sim, 3.2);
    expect(Math.hypot(u.x - 56, u.z - 74)).toBeLessThan(0.6);
  });
});

describe('combat orders', () => {
  it('attack-move stops to fight, then carries on', () => {
    const sim = quiet(), us = [0, 1, 2].map((i) => spawn(sim, 'spam_blocker', 0, 12 + i, 56)), foe = spawn(sim, 'worm_runner', 1, 20, 56);
    sim.issue(0, { type: 'attack_move', units: us.map((u) => u.id), x: FIELD.x, z: FIELD.z });
    run(sim, 15);
    expect(sim.world.state.units.has(foe.id)).toBe(false);
    expect(us.every((u) => Math.hypot(u.x - FIELD.x, u.z - FIELD.z) < 2.5)).toBe(true);
    expect(sim.world.state.players[0].stats.kills).toBe(1);
  });
  it('ranged units stop at range instead of walking into the target', () => {
    const sim = quiet(), u = spawn(sim, 'rootkit_hunter', 0, 13, 56), foe = spawn(sim, 'zero_titan', 1, 21, 56);
    foe.orders = [{ type: 'hold' }]; foe.hp = foe.maxHp = 1e5;
    sim.issue(0, { type: 'attack', units: [u.id], target: foe.id });
    const from = u.x;
    run(sim, 8);
    expect(u.x).toBeGreaterThan(from);
    expect(foe.hp).toBeLessThan(1e5);
    expect(Math.hypot(u.x - foe.x, u.z - foe.z)).toBeGreaterThan(5);
  });
  it('hold never chases; stop clears orders', () => {
    const sim = quiet(), u = spawn(sim, 'spam_blocker', 0, 14, 56);
    sim.issue(0, { type: 'hold', units: [u.id] });
    const foe = spawn(sim, 'infection_brood', 1, 20.5, 56); foe.orders = [{ type: 'hold' }];
    run(sim, 3);
    expect(Math.hypot(u.x - 14, u.z - 56)).toBeLessThan(0.3);
    sim.issue(0, { type: 'stop', units: [u.id] });
    expect(u.orders).toHaveLength(0);
  });
  it('respects air and ground eligibility', () => {
    const sim = quiet(), t = spawn(sim, 'firewall_trooper', 0, 14, 56), fly = spawn(sim, 'phantom_manta', 1, 17, 56);
    expect(sim.issue(0, { type: 'attack', units: [t.id], target: fly.id })).toMatchObject({ ok: false, reason: 'Cannot hit air units' });
  });
  it('rejects commands for units that belong to someone else', () => {
    const sim = quiet(), foe = mine(sim, 'data_miner', 1)[0];
    expect(sim.issue(0, { type: 'move', units: [foe.id], x: 5, z: 5 }).ok).toBe(false);
  });
});
