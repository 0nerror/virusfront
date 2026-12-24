import { describe, expect, it } from 'vitest';
import { BALANCE } from '../src/data/balance';
import { BUILDINGS } from '../src/data/buildings';
import { placementProblem } from '../src/sim/commands';
import { core, FIELD, give, mine, put, quiet, run, spawn } from './helpers';

describe('harvesting', () => {
  it('starts with one core, four miners and enough CPU for a factory', () => {
    const sim = quiet();
    expect(core(sim).def).toBe('command_kernel');
    expect(mine(sim, 'data_miner')).toHaveLength(4);
    expect(sim.world.state.players[0].cpu).toBeGreaterThanOrEqual(BUILDINGS.packet_factory.cost.cpu);
  });
  it('banks exactly what leaves the nodes', () => {
    const sim = quiet(), total = () => [...sim.world.state.nodes.values()].reduce((s, n) => s + n.amount, 0);
    const before = total(), p = sim.world.state.players;
    run(sim, 60);
    const carried = [...sim.world.state.units.values()].reduce((s, u) => s + u.cargo, 0);
    expect(p[0].stats.cpuMined).toBeGreaterThan(150);
    expect(before - total()).toBe(p[0].stats.cpuMined + p[1].stats.cpuMined + carried);
    expect(p[0].cpu).toBe(BALANCE.startCpu + p[0].stats.cpuMined);
  });
  it('moves on when a node runs dry and removes it from the board', () => {
    const sim = quiet(), w = sim.world, u = mine(sim, 'data_miner')[0];
    const id = (u.orders[0] as { node: number }).node, n = w.state.nodes.get(id)!;
    n.amount = 6;
    run(sim, 25);
    expect(w.state.nodes.has(id)).toBe(false);
    expect(w.nav.walkable(n.x, n.z, 0)).toBe(true);
    expect((u.orders[0] as { node: number }).node).not.toBe(id);
  });
  it('gathers DATA and never exceeds the slots on a node', () => {
    const sim = quiet(), w = sim.world, bank = [...w.state.nodes.values()].find((n) => n.def === 'memory_bank' && w.fog[0].explored[w.cellAt(n.x, n.z)])!;
    give(sim, 0, 0);
    for (let i = 0; i < 6; i++) spawn(sim, 'data_miner', 0, core(sim).x + 4, core(sim).z);
    sim.issue(0, { type: 'gather', units: mine(sim, 'data_miner').map((u) => u.id), node: bank.id });
    let worst = 0;
    run(sim, 40, () => { worst = Math.max(worst, mine(sim, 'data_miner').filter((u) => u.mining === bank.id).length); return false; });
    expect(w.state.players[0].data).toBeGreaterThan(20);
    expect(worst).toBeLessThanOrEqual(BALANCE.nodeSlots);
  });
});

describe('construction', () => {
  const site = { cx: 20, cz: 70 };
  it('charges once, builds with a worker, then the worker goes back to mining', () => {
    const sim = quiet(), p = sim.world.state.players[0], u = mine(sim, 'data_miner')[0];
    const before = p.cpu;
    const r = sim.issue(0, { type: 'build', units: [u.id], def: 'packet_factory', ...site });
    expect(r).toMatchObject({ ok: true });
    expect(p.cpu).toBe(before - 170);
    run(sim, 50, () => sim.world.state.buildings.get(r.id!)!.built);
    const b = sim.world.state.buildings.get(r.id!)!;
    expect(b.built).toBe(true);
    expect(b.hp).toBeCloseTo(b.maxHp, 0);
    run(sim, 1);
    expect(u.orders[0]?.type).toBe('gather');
  });
  it('does not progress without a builder', () => {
    const sim = quiet(), u = mine(sim, 'data_miner')[0];
    const r = sim.issue(0, { type: 'build', units: [u.id], def: 'packet_factory', ...site });
    sim.issue(0, { type: 'stop', units: [u.id] });
    run(sim, 5);
    expect(sim.world.state.buildings.get(r.id!)!.progress).toBe(0);
  });
  it('refunds in full before work starts and 75% after', () => {
    const sim = quiet(), p = sim.world.state.players[0], u = mine(sim, 'data_miner')[0];
    for (const m of mine(sim, 'data_miner')) sim.issue(0, { type: 'stop', units: [m.id] });
    give(sim, 1000, 0);
    let r = sim.issue(0, { type: 'build', units: [u.id], def: 'packet_factory', ...site });
    sim.issue(0, { type: 'cancel_build', building: r.id! });
    expect(p.cpu).toBe(1000);
    r = sim.issue(0, { type: 'build', units: [u.id], def: 'packet_factory', ...site });
    run(sim, 15);
    expect(sim.world.state.buildings.get(r.id!)!.progress).toBeGreaterThan(0);
    sim.issue(0, { type: 'cancel_build', building: r.id! });
    expect(p.cpu).toBe(1000 - 170 + 127);
    expect(sim.world.nav.walkable(site.cx + 1, site.cz + 1, 0)).toBe(true);
  });
  it('rejects bad sites with a reason and takes no money', () => {
    const sim = quiet(), w = sim.world, u = mine(sim, 'data_miner')[0];
    give(sim);
    const k = core(sim), why = (def: 'packet_factory' | 'firewall_array' | 'network_relay', cx: number, cz: number) => sim.issue(0, { type: 'build', units: [u.id], def, cx, cz }).reason;
    expect(why('packet_factory', k.cx, k.cz)).toBe('Blocked');
    expect(why('packet_factory', 80, 10)).toBe('Unexplored');
    expect(why('packet_factory', -1, 10)).toBe('Outside the board');
    expect(why('firewall_array', site.cx, site.cz)).toBe('Requires Packet Factory');
    spawn(sim, 'port_scanner', 0, FIELD.x, 40);
    expect(why('network_relay', FIELD.x, 40)).toMatch(/coverage/);
    w.state.corruption[site.cz * w.map.size + site.cx] = 1;
    expect(why('packet_factory', site.cx, site.cz)).toBe('Corrupted ground');
    expect(w.state.players[0].cpu).toBe(5000);
  });
  it('refuses to wall off a base and a relay extends coverage', () => {
    const sim = quiet(), w = sim.world;
    // Close the north gate (x 10-17, z 62-63) and leave a 2-cell gap in the east one.
    put(sim, 'network_relay', 10, 62); put(sim, 'network_relay', 12, 62); put(sim, 'network_relay', 14, 62); put(sim, 'network_relay', 16, 62);
    put(sim, 'network_relay', 28, 64); put(sim, 'network_relay', 28, 62);
    for (const cz of [72, 74, 76, 78]) put(sim, 'network_relay', 30, cz);
    expect(placementProblem(w, 0, 'network_relay', 30, 80)).toBe('Would block a path');
    spawn(sim, 'port_scanner', 0, 20, 54);
    expect(placementProblem(w, 0, 'network_relay', 20, 56)).toBeNull();
    for (const b of w.ownedBuildings(0, 'network_relay')) w.removeBuilding(b);
    w.nav.rebuild();
    expect(placementProblem(w, 0, 'network_relay', 20, 56)).toMatch(/coverage/);
  });
});

describe('production and supply', () => {
  it('queues, rallies and trains', () => {
    const sim = quiet(), f = put(sim, 'packet_factory', 20, 70);
    give(sim, 1000, 0);
    sim.issue(0, { type: 'rally', building: f.id, x: 24, z: 66 });
    expect(sim.issue(0, { type: 'train', building: f.id, unit: 'spam_blocker' }).ok).toBe(true);
    expect(sim.issue(0, { type: 'train', building: f.id, unit: 'worm_runner' }).reason).toBe('Not produced here');
    run(sim, 20);
    const [u] = mine(sim, 'spam_blocker');
    expect(Math.hypot(u.x - 24, u.z - 66)).toBeLessThan(1.2);
  });
  it('refunds a cancelled unit and caps the queue at five', () => {
    const sim = quiet(), f = put(sim, 'packet_factory', 20, 70), p = sim.world.state.players[0];
    for (const m of mine(sim, 'data_miner')) sim.issue(0, { type: 'stop', units: [m.id] });
    give(sim, 1000, 0);
    for (let i = 0; i < 5; i++) expect(sim.issue(0, { type: 'train', building: f.id, unit: 'spam_blocker' }).ok).toBe(true);
    expect(sim.issue(0, { type: 'train', building: f.id, unit: 'spam_blocker' }).reason).toBe('Queue is full');
    sim.issue(0, { type: 'cancel_train', building: f.id, index: 2 });
    expect(p.cpu).toBe(1000 - 4 * 70);
    expect(sim.issue(0, { type: 'cancel_train', building: f.id, index: 9 }).ok).toBe(false);
  });
  it('never lets production pass the Bandwidth cap', () => {
    const sim = quiet(), w = sim.world, a = put(sim, 'packet_factory', 20, 70), b = put(sim, 'packet_factory', 22, 76);
    give(sim);
    let refused = '';
    run(sim, 120, () => {
      for (const f of [a, b]) { const r = sim.issue(0, { type: 'train', building: f.id, unit: 'firewall_trooper' }); if (!r.ok && /Bandwidth/.test(r.reason!)) refused = r.reason!; }
      expect(w.supplyUsed(0)).toBeLessThanOrEqual(w.supplyCap(0));
      return false;
    });
    expect(refused).toMatch(/Network Relay/);
    expect(w.supplyUsed(0)).toBeGreaterThanOrEqual(15);
    put(sim, 'network_relay', 24, 82);
    expect(w.supplyCap(0)).toBe(26);
    expect(sim.issue(0, { type: 'train', building: a.id, unit: 'firewall_trooper' }).ok).toBe(true);
  });
  it('pauses a waiting queue when supply is lost', () => {
    const sim = quiet(), w = sim.world, f = put(sim, 'packet_factory', 20, 70), relay = put(sim, 'network_relay', 24, 82);
    give(sim);
    for (let i = 0; i < 12; i++) spawn(sim, 'spam_blocker', 0, 20 + (i % 4), 66 + Math.floor(i / 4));
    // The unit already in progress finishes; the one behind it must wait.
    w.state.units.delete(mine(sim, 'spam_blocker')[0].id);
    for (let i = 0; i < 2; i++) expect(sim.issue(0, { type: 'train', building: f.id, unit: 'spam_blocker' }).ok).toBe(true);
    run(sim, 1);
    relay.hp = 0;
    run(sim, 30);
    expect(f.queue).toHaveLength(1);
    expect(f.queue[0].progress).toBe(0);
    expect(w.supplyUsed(0)).toBe(17);
  });
});
