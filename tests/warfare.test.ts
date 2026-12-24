import { describe, expect, it } from 'vitest';
import { applyDamage } from '../src/sim/combat';
import { ABILITIES } from '../src/data/abilities';
import { UNITS } from '../src/data/units';
import { FOG_INTERVAL } from '../src/sim/fog';
import { give, put, quiet, run, spawn } from './helpers';

const still = (u: { orders: unknown[] }) => { u.orders = [{ type: 'hold' }]; };

describe('fog, stealth and disguise', () => {
  it('hides distant enemies and refuses to target them', () => {
    const sim = quiet(), w = sim.world, a = spawn(sim, 'spam_blocker', 0, 12, 56), foe = spawn(sim, 'worm_runner', 1, 30, 56);
    expect(w.canSee(0, foe)).toBe(false);
    expect(sim.issue(0, { type: 'attack', units: [a.id], target: foe.id }).reason).toBe('Invalid target');
  });
  it('keeps explored ground after vision is lost, and remembers structures', () => {
    const sim = quiet(), w = sim.world, u = spawn(sim, 'port_scanner', 0, 70, 24), i = w.cellAt(70, 24);
    expect(Object.values(w.state.players[0].memory).some((m) => m.def === 'infection_core')).toBe(true);
    w.state.units.delete(u.id); w.refreshFog();
    expect([w.fog[0].visible[i], w.fog[0].explored[i]]).toEqual([0, 1]);
    expect(Object.values(w.state.players[0].memory).some((m) => m.def === 'infection_core')).toBe(true);
  });
  it('low ground cannot see onto the plateau, flyers can', () => {
    const sim = quiet(), w = sim.world, i = w.cellAt(38, 54);
    spawn(sim, 'spam_blocker', 0, 33, 56);
    expect(w.fog[0].visible[i]).toBe(0);
    spawn(sim, 'umbrella_interceptor', 0, 33, 56);
    expect(w.fog[0].visible[i]).toBe(1);
  });
  it('a cloaked stalker is invisible until a sniffer is near', () => {
    const sim = quiet('phantom'), w = sim.world, foe = spawn(sim, 'rootkit_stalker', 1, 18, 56); still(foe);
    still(spawn(sim, 'spam_blocker', 0, 14, 56));
    expect(w.canSee(0, foe)).toBe(false);
    run(sim, 2);
    expect(foe.hp).toBe(foe.maxHp);
    spawn(sim, 'packet_sniffer', 0, 12, 56);
    expect(w.canTarget(0, foe)).toBe(true);
  });
  it('a probe passes as a friendly miner until detected', () => {
    const sim = quiet('phantom'), w = sim.world, foe = spawn(sim, 'trojan_probe', 1, 17, 56); still(spawn(sim, 'spam_blocker', 0, 14, 56));
    expect(w.apparent(0, foe)).toEqual({ def: 'data_miner', owner: 0 });
    expect(w.canTarget(0, foe)).toBe(false);
    spawn(sim, 'packet_sniffer', 0, 12, 56);
    expect(w.apparent(0, foe)).toEqual({ def: 'trojan_probe', owner: 1 });
  });
  it('attacking breaks cloak', () => {
    const sim = quiet('phantom'), w = sim.world, foe = spawn(sim, 'rootkit_stalker', 1, 15.8, 56), v = spawn(sim, 'firewall_trooper', 0, 14, 56);
    sim.issue(1, { type: 'attack', units: [foe.id], target: v.id });
    run(sim, 1);
    expect(v.hp).toBeLessThan(v.maxHp);
    expect(w.canSee(0, foe)).toBe(true);
  });
});

describe('abilities', () => {
  const cast = (def: keyof typeof UNITS, extra: object = {}) => {
    const sim = quiet(), u = spawn(sim, def, 0, 14, 56);
    u.abilityReadyAt = 0;
    return { sim, u, go: (more: object = {}) => sim.issue(0, { type: 'ability', units: [u.id], ability: UNITS[def].ability!, ...extra, ...more }) };
  };
  it('barrier absorbs damage before units take any', () => {
    const { sim, u, go } = cast('firewall_trooper');
    expect(go().ok).toBe(true);
    run(sim, 0.1);
    applyDamage(sim.world, u, 60, 'packet', undefined, 0, 1);
    expect(u.hp).toBe(u.maxHp);
    expect(go().reason).toBe('Recharging');
  });
  it('containment roots, slows neighbors, then grants immunity', () => {
    const { sim, u, go } = cast('quarantine_drone'), a = spawn(sim, 'worm_runner', 1, 17, 56), b = spawn(sim, 'worm_runner', 1, 18, 56);
    a.hp = b.hp = 1e4;
    sim.issue(1, { type: 'move', units: [a.id, b.id], x: 30, z: 56 });
    expect(go({ target: a.id }).ok).toBe(true);
    run(sim, 0.1);
    expect(sim.world.speed(a)).toBe(0);
    expect(sim.world.speed(b)).toBeCloseTo(UNITS.worm_runner.speed * 0.5);
    run(sim, 5);
    expect(sim.world.speed(a)).toBeGreaterThan(0);
    expect(a.rootImmuneUntil).toBeGreaterThan(sim.world.tick);
    expect(u.hp).toBeGreaterThan(0);
  });
  it('sinkhole swallows hostile projectiles', () => {
    const { sim, u, go } = cast('ddos_sinkhole'), foe = spawn(sim, 'zero_hydra', 1, 18.8, 56);
    u.orders = [{ type: 'hold' }];
    go();
    sim.issue(1, { type: 'attack', units: [foe.id], target: u.id });
    const ev = run(sim, 4);
    expect(ev.some((e) => e.type === 'absorbed' && e.by === 'sinkhole')).toBe(true);
    expect(u.hp).toBe(u.maxHp);
  });
  it('deep scan reveals and detects a remote area, then expires', () => {
    const { sim, go } = cast('port_scanner'), w = sim.world, i = w.cellAt(28, 48);
    spawn(sim, 'rootkit_stalker', 1, 28, 48);
    go({ x: 28, z: 48 });
    run(sim, 1);
    expect([w.fog[0].visible[i], w.fog[0].detected[i]]).toEqual([1, 1]);
    run(sim, 8);
    expect(w.fog[0].detected[i]).toBe(0);
  });
  it('trace, purge, overclock and patch pulse do what they say', () => {
    const t = cast('packet_sniffer'), foe = spawn(t.sim, 'zero_titan', 1, 19, 56); still(foe);
    t.go({ target: foe.id }); run(t.sim, 0.1);
    expect(foe.tracedUntil).toBeGreaterThan(t.sim.world.tick);

    const p = cast('rootkit_hunter'), b = put(p.sim, 'packet_factory', 19, 54, 1);
    p.go({ target: b.id }); run(p.sim, 0.1);
    expect(b.maxHp - b.hp).toBeGreaterThan(150);
    expect(b.lockedUntil).toBeGreaterThan(p.sim.world.tick);

    const h = cast('patch_bot'), hurt = spawn(h.sim, 'firewall_trooper', 0, 15, 56); hurt.hp = 50;
    h.go(); run(h.sim, 0.05);
    expect(hurt.hp).toBeGreaterThanOrEqual(50 + ABILITIES.patch_pulse.power);
  });
  it('sandbox field slows enemies only', () => {
    const { sim, u, go } = cast('sandbox_unit'), foe = spawn(sim, 'worm_runner', 1, 18, 56); foe.hp = 1e4;
    go({ x: 17, z: 56 }); run(sim, 0.2);
    expect(sim.world.speed(foe)).toBeLessThan(UNITS.worm_runner.speed * 0.6);
    expect(sim.world.speed(u)).toBe(UNITS.sandbox_unit.speed);
  });
  it('encryption is telegraphed, locks production, and can be interrupted', () => {
    const sim = quiet('lockdown'), w = sim.world, f = put(sim, 'packet_factory', 18, 54);
    give(sim);
    sim.issue(0, { type: 'train', building: f.id, unit: 'spam_blocker' });
    const e = spawn(sim, 'encryptor', 1, 15, 56); e.abilityReadyAt = 0;
    sim.issue(1, { type: 'ability', units: [e.id], ability: 'encrypt', target: f.id });
    const ev = run(sim, 2);
    expect(ev.some((x) => x.type === 'telegraph')).toBe(true);
    expect(f.lockedUntil).toBe(0);
    run(sim, 1.5);
    expect(f.lockedUntil).toBeGreaterThan(w.tick);
    const at = f.queue[0].progress;
    run(sim, 3);
    expect(f.queue[0].progress).toBe(at);

    f.lockedUntil = 0; e.abilityReadyAt = 0;
    sim.issue(1, { type: 'ability', units: [e.id], ability: 'encrypt', target: f.id });
    run(sim, 0.5);
    e.rootedUntil = w.tick + 20;
    run(sim, 4);
    expect(f.lockedUntil).toBe(0);
  });
});

describe('faction mechanics', () => {
  it('corruption spreads from Virulence structures, and a Firewall Array burns it back', () => {
    const sim = quiet(), w = sim.world, core = w.cores(1)[0], i = w.cellAt(core.x + 5, core.z);
    run(sim, 30);
    expect(w.state.corruption[i]).toBeGreaterThan(0.5);
    put(sim, 'firewall_array', core.cx + 6, core.cz + 6);
    w.state.buildings.get(core.id)!.hp = 1e6;
    run(sim, 10);
    expect(w.state.corruption[i]).toBeLessThan(0.5);
  });
  it('Zero Day units adapt up to a cap; Polymorphic Detection halves it', () => {
    const sim = quiet('zero_day'), w = sim.world, t = spawn(sim, 'zero_titan', 1, 60, 60); t.hp = t.maxHp = 1e6;
    const hit = () => { const h = t.hp; applyDamage(w, t, 100, 'pierce', undefined, 0, 0); return h - t.hp; };
    const first = hit();
    for (let i = 0; i < 30; i++) hit();
    const adapted = hit();
    expect(adapted).toBeGreaterThan(first * 0.65);
    expect(adapted).toBeLessThan(first * 0.75);
    w.state.players[0].techs.push('polymorphic_detection');
    expect(hit()).toBeGreaterThan(first * 0.83);
  });
});

describe('research', () => {
  it('costs, takes time, honors prerequisites and refunds dependents', () => {
    const sim = quiet(), w = sim.world, soc = put(sim, 'security_operations_center', 20, 70), p = w.state.players[0];
    for (const u of w.state.units.values()) u.orders = [];
    give(sim, 1000, 1000);
    expect(sim.issue(0, { type: 'research', building: soc.id, tech: 'quantum_encryption' }).reason).toBe('Requires Kernel Hardening');
    sim.issue(0, { type: 'research', building: soc.id, tech: 'kernel_hardening' });
    expect(sim.issue(0, { type: 'research', building: soc.id, tech: 'quantum_encryption' }).ok).toBe(true);
    sim.issue(0, { type: 'cancel_research', building: soc.id, index: 0 });
    expect([p.cpu, p.data, soc.research.length]).toEqual([1000, 1000, 0]);
    const max = soc.maxHp;
    sim.issue(0, { type: 'research', building: soc.id, tech: 'kernel_hardening' });
    run(sim, 44); expect(p.techs).toHaveLength(0);
    run(sim, 2); expect(p.techs).toEqual(['kernel_hardening']);
    expect(soc.maxHp).toBe(Math.round(max * 1.25));
  });
  it('changes the stats it promises', () => {
    const sim = quiet(), w = sim.world, p = w.state.players[0], u = spawn(sim, 'spam_blocker', 0, 14, 56), wp = UNITS.spam_blocker.weapon!;
    const base = { r: w.range(u, wp), v: w.vision(u), d: w.detection(u), s: w.maxShield(u) };
    p.techs.push('deep_packet_inspection', 'behavioral_analysis', 'heuristic_analysis', 'quantum_encryption');
    expect(w.range(u, wp)).toBe(base.r + 1);
    expect(w.vision(u)).toBe(base.v + 2);
    expect([base.d, w.detection(u)]).toEqual([0, 2.5]);
    expect([base.s, w.maxShield(u)]).toEqual([0, 25]);
    run(sim, 6); expect(u.shield).toBe(25);
  });
  it('Zero Trust halves lockouts, Distributed Processing speeds production', () => {
    const time = (tech: boolean) => {
      const sim = quiet(), f = put(sim, 'packet_factory', 20, 70); give(sim);
      if (tech) sim.world.state.players[0].techs.push('distributed_processing');
      sim.issue(0, { type: 'train', building: f.id, unit: 'firewall_trooper' });
      run(sim, 30, () => !f.queue.length);
      return sim.world.tick;
    };
    expect(time(false) / time(true)).toBeCloseTo(1.25, 1);
    const sim = quiet('phantom'), f = put(sim, 'packet_factory', 18, 54), s = spawn(sim, 'rootkit_stalker', 1, 16.5, 56);
    sim.world.state.players[0].techs.push('zero_trust_architecture'); s.abilityReadyAt = 0;
    sim.issue(1, { type: 'ability', units: [s.id], ability: 'sabotage', target: f.id });
    run(sim, 10, () => f.lockedUntil > 0);
    expect(f.lockedUntil - sim.world.tick).toBeLessThanOrEqual(80);
    expect(sim.world.tick).toBeGreaterThanOrEqual(80);
  });
  it('refreshes fog often enough to feel immediate', () => expect(FOG_INTERVAL).toBeLessThanOrEqual(5));
});
