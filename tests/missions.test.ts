import { describe, expect, it } from 'vitest';
import { TICK_RATE } from '../src/data/balance';
import type { DamageType } from '../src/data/types';
import { applyDamage } from '../src/sim/combat';
import { installations, knowledge, LESSONS, type LessonId, memorySectors, objectiveSites, practiceTarget, sealProgress } from '../src/sim/missions';
import { Simulation } from '../src/sim/simulation';
import type { Difficulty } from '../src/sim/state';
import { core, mine, run, spawn } from './helpers';

describe('guided training', () => {
  const start = (training = true) => Simulation.create({ mode: 'campaign', mission: 'initial_infection', difficulty: 'hard', seed: 4, training });
  const reach = (sim: Simulation, id: LessonId) => { sim.issue(0, { type: 'training', lesson: LESSONS.indexOf(id) }); run(sim, 1); };

  it('keeps the enemy asleep however long the lessons take', () => {
    const sim = start(), w = sim.world;
    run(sim, 900);
    expect(w.ownedBuildings(1, 'packet_factory')).toHaveLength(0);
    expect(w.state.mode.flags.probe).toBeUndefined();
    expect(core(sim).hp).toBe(core(sim).maxHp);
  });
  it('sets up a target, an attack and damage to repair when those steps begin', () => {
    const sim = start(), w = sim.world;
    run(sim, 5); reach(sim, 'target');
    const t = practiceTarget(w)!;
    expect(w.canTarget(0, t)).toBe(true);
    const squad = Array.from({ length: 3 }, (_, i) => spawn(sim, 'spam_blocker', 0, 14 + i, 60));
    expect(sim.issue(0, { type: 'attack', units: squad.map((u) => u.id), target: t.id }).ok).toBe(true);
    run(sim, 40); expect(practiceTarget(w)).toBeUndefined();
    reach(sim, 'defend'); expect(mine(sim, 'worm_runner', 1).filter((u) => u.tag === 'probe')).toHaveLength(3);
    run(sim, 60); expect(w.cores(0)).toHaveLength(1);
    for (const b of w.ownedBuildings(0)) b.hp = b.maxHp;
    reach(sim, 'repair'); expect(w.ownedBuildings(0).some((b) => b.hp < b.maxHp)).toBe(true);
  });
  it('hands over to a normal mission, with no head start for the enemy', () => {
    const sim = start(), w = sim.world;
    run(sim, 600);
    expect(sim.issue(0, { type: 'training', lesson: -1 }).ok).toBe(true); run(sim, 1);
    expect(w.state.mode.flags.training).toBe(0);
    expect(w.state.players[1].cpu).toBeLessThanOrEqual(300);
    expect(sim.issue(0, { type: 'training', lesson: 3 }).ok).toBe(false);
    run(sim, 70); expect(w.state.mode.flags.probe).toBe(1);
    run(sim, 60); expect(w.ownedBuildings(1).length).toBeGreaterThan(3);
  });
  it('remembers the step in a save and is absent when declined', () => {
    const sim = start(); run(sim, 2); reach(sim, 'factory');
    expect(LESSONS[Simulation.load(sim.save()).world.state.mode.flags.lesson]).toBe('factory');
    expect(start(false).issue(0, { type: 'training', lesson: 1 }).ok).toBe(false);
  });
});

describe('campaign: Memory Wars', () => {
  const start = (difficulty: Difficulty = 'easy') => {
    const sim = Simulation.create({ mode: 'campaign', mission: 'memory_wars', difficulty, seed: 5 });
    return { sim, w: sim.world, m: sim.world.state.mode, f: sim.world.state.mode.flags };
  };
  /** Puts fighters on a sector. They hold position so nothing wanders off. */
  const garrison = (sim: Simulation, i: number, owner: number, n = 2) => { const s = memorySectors(sim.world)[i]; return Array.from({ length: n }, (_, k) => { const u = spawn(sim, owner ? 'rootkit_stalker' : 'spam_blocker', owner, s.x + 2 + k, s.z + 2); u.tag = 'test'; u.orders = [{ type: 'hold' }]; return u; }); };
  const owners = (sim: Simulation) => memorySectors(sim.world).map((s) => s.owner);

  it('starts with a working base and unclaimed sectors on open ground', () => {
    const { sim, w, m } = start();
    expect(w.ownedBuildings(0).map((b) => b.def).sort()).toEqual(['command_kernel', 'network_relay', 'packet_factory']);
    expect(owners(sim)).toEqual([-1, -1, -1]);
    expect(m.objectives.filter((o) => !o.hidden).map((o) => o.id)).toEqual(['data']);
  });
  it('captures with fighters, not miners, and not while contested', () => {
    const { sim, w } = start(); w.state.ai.length = 0;
    const s = memorySectors(w)[0]; spawn(sim, 'data_miner', 0, s.x + 3, s.z);
    run(sim, 15); expect(owners(sim)[0]).toBe(-1);
    const us = garrison(sim, 0, 0); run(sim, 5); const half = memorySectors(w)[0].hold; expect(half).toBeGreaterThan(0.3);
    for (const u of us) { u.x = s.x + 5; u.z = s.z; }
    const foe = spawn(sim, 'worm_runner', 1, s.x - 5, s.z); foe.orders = [{ type: 'hold' }]; foe.hp = foe.maxHp = 1e6;
    run(sim, 6); expect(memorySectors(w)[0].hold).toBeCloseTo(half, 1);
    foe.hp = 0; const ev = run(sim, 9);
    expect(owners(sim)[0]).toBe(0);
    expect(ev.some((e) => e.type === 'sector' && e.owner === 0)).toBe(true);
  });
  it('restores the heap with two sectors, then reveals and ends at the Gateway', () => {
    const { sim, w, m, f } = start(); w.state.ai.length = 0;
    garrison(sim, 0, 0); run(sim, 12); const one = f.restore; run(sim, 10); expect(f.restore).toBe(one);
    garrison(sim, 1, 0); core(sim, 1).hp = 100; core(sim, 1).lastHit = w.tick;
    const gun = spawn(sim, 'rootkit_hunter', 0, core(sim, 1).x - 5, core(sim, 1).z); gun.hp = gun.maxHp = 1e6; sim.issue(0, { type: 'attack', units: [gun.id], target: core(sim, 1).id });
    run(sim, 40); expect(core(sim, 1).hp).toBeGreaterThanOrEqual(100); expect(f.told).toBe(1); gun.hp = 0;
    run(sim, 400, () => f.restore >= 100);
    expect(f.restore).toBe(100); run(sim, 1);
    // No DATA was mined and no sniffer trained; the mission must still point the way.
    expect(m.objectives.filter((o) => !o.done && !o.hidden).map((o) => o.id)).toEqual(['gateway']);
    expect(f.masked).toBe(0);
    expect(objectiveSites(w)[0].x).toBeCloseTo(core(sim, 1).x);
    w.state.players[1].cpu = 0; core(sim, 1).hp = 0; run(sim, 1);
    expect(m.outcome).toBe('victory'); expect(m.objectives.every((o) => o.done)).toBe(true);
  });
  it('is lost when Phantom overwrites the heap, after three warnings', () => {
    const { sim, w, m, f } = start(); w.state.ai.length = 0;
    garrison(sim, 1, 1); garrison(sim, 2, 1);
    const ev = run(sim, 700, () => m.outcome !== 'playing');
    expect(f.overwrite).toBe(100); expect(m.outcome).toBe('defeat');
    expect(ev.filter((e) => e.type === 'message' && /overwritten \d+%/.test(e.text))).toHaveLength(3);
    expect(w.cores(0)).toHaveLength(1);
  });
  it('sends raids from the enemy army itself, creating no units', () => {
    const { sim, w, f } = start('normal'); let ghosts = 0;
    const born = run(sim, 420).filter((e) => e.type === 'trained' && e.owner === 1).length;
    for (const u of w.state.units.values()) if (u.tag === 'ghost') ghosts++;
    const alive = [...w.state.units.values()].filter((u) => u.owner === 1).length;
    expect(alive).toBeLessThanOrEqual(born + 4 + ghosts);
    expect(owners(sim)).toContain(1); expect(f.overwrite).toBeGreaterThan(0);
  });
  it('sends saboteurs that the starting base survives, and saves exactly', () => {
    const { sim, w, f } = start(); run(sim, 200);
    expect(f.ghosts).toBe(1); expect(w.cores(0)).toHaveLength(1);
    const b = Simulation.load(sim.save()), strip = (s: Simulation) => s.save().replace(/"savedAt":"[^"]*"/, '');
    run(sim, 120); run(b, 120);
    expect(b.world.tick).toBe(320 * TICK_RATE); expect(strip(b)).toBe(strip(sim));
  });
  it('gives the AI a playable board in skirmish', () => {
    const sim = Simulation.create({ mode: 'skirmish', map: 'heap_exchange', enemy: 'virulence', difficulty: 'normal', seed: 3 });
    run(sim, 1500, () => sim.world.state.mode.outcome !== 'playing');
    expect(sim.world.state.mode.outcome).toBe('defeat');
  });
});

describe('campaign: Hostile Takeover', () => {
  const start = (difficulty: Difficulty = 'easy') => {
    const sim = Simulation.create({ mode: 'campaign', mission: 'hostile_takeover', difficulty, seed: 5 });
    return { sim, w: sim.world, m: sim.world.state.mode, f: sim.world.state.mode.flags, p: sim.world.state.players[0] };
  };
  const at = (sim: Simulation, i: number) => sim.world.state.buildings.get(sim.world.state.mode.flags[`site${i}`])!;
  /** Removes garrisons and live guns, so a rule can be tested without the fighting. */
  const disarm = (sim: Simulation) => { const w = sim.world; for (const u of w.state.units.values()) if (u.owner === 2) w.state.units.delete(u.id); for (const b of w.ownedBuildings(2, 'firewall_array')) w.removeBuilding(b); w.nav.rebuild(); };
  const stand = (sim: Simulation, i: number, def: 'spam_blocker' | 'patch_bot' = 'spam_blocker', owner = 0) => { const b = at(sim, i), u = spawn(sim, def, owner, b.x + b.size / 2 + 1.2, b.z); u.tag = 'test'; u.orders = [{ type: 'hold' }]; return u; };
  const free = (sim: Simulation, ...sites: number[]) => { disarm(sim); for (const i of sites) stand(sim, i); run(sim, 10); };
  const messages = (ev: ReturnType<typeof run>) => ev.flatMap((e) => (e.type === 'message' ? [e.text] : []));

  it('starts with a squad and a base that is sealed against both sides', () => {
    const { sim, w, m } = start();
    expect(w.ownedBuildings(0)).toHaveLength(0); expect(mine(sim, 'data_miner')).toHaveLength(0);
    expect(installations(w).every((s) => s.state === 'held')).toBe(true); expect(installations(w).filter((s) => s.key)).toHaveLength(5);
    expect(w.canTarget(0, at(sim, 0))).toBe(false);
    run(sim, 60); expect(m.outcome).toBe('playing'); expect(at(sim, 0).hp).toBe(at(sim, 0).maxHp);
    expect(w.ownedBuildings(1)).toHaveLength(1); // the enemy commander waits for the player
  });
  it('is lost with the squad, before there is a base', () => {
    const { sim, w, m } = start();
    for (const u of w.state.units.values()) if (u.owner === 0) u.hp = 0;
    run(sim, 1); expect(m.outcome).toBe('defeat');
  });
  it('breaks a seal only once guards and guns are gone, and faster with a Patch Bot', () => {
    const { sim, w } = start(); disarm(sim);
    const guard = stand(sim, 3, 'spam_blocker', 2); guard.hp = guard.maxHp = 1e6; const us = stand(sim, 3); us.hp = us.maxHp = 1e6;
    run(sim, 10); expect(sealProgress(w, at(sim, 3))).toBe(0);
    guard.hp = 0; run(sim, 4); const one = sealProgress(w, at(sim, 3)); expect(one).toBeGreaterThan(0.4); expect(one).toBeLessThan(0.55);
    stand(sim, 4, 'patch_bot'); run(sim, 4.5); expect(at(sim, 3).owner).toBe(0); expect(at(sim, 4).owner).toBe(0);
    const gun = w.addBuilding('firewall_array', 2, 43, 49, true, 'guard'), brave = stand(sim, 5); brave.hp = brave.maxHp = 1e6; brave.orders = [{ type: 'hold' }];
    gun.hp = gun.maxHp = 1e6; run(sim, 12); expect(at(sim, 5).owner).toBe(2);
    gun.hp = 0; run(sim, 9); expect(at(sim, 5).owner).toBe(0);
  });
  it('puts the recovered base to work and starts the clock', () => {
    const { sim, w, m, f, p } = start(); free(sim, 0, 1, 2);
    expect(mine(sim, 'data_miner')).toHaveLength(6); expect(f.deadline).toBeGreaterThan(w.tick);
    const cpu = p.cpu; run(sim, 30); expect(p.cpu).toBeGreaterThan(cpu);
    expect(m.objectives[0].done).toBe(true); expect(m.objectives[1].hidden).toBe(false); expect(objectiveSites(w)).toHaveLength(5);
    expect(sim.issue(0, { type: 'train', building: at(sim, 1).id, unit: 'spam_blocker' }).ok).toBe(true);
    run(sim, 60); expect(w.ownedBuildings(1).length + mine(sim, 'data_miner', 1).length).toBeGreaterThan(5);
  });
  it('deletes installations from the far end, but not one being recovered, and is lost after three', () => {
    const { sim, w, m, f } = start(); free(sim, 0); w.state.ai.length = 0;
    expect(installations(w).findIndex((s) => s.next)).toBe(7);
    f.deadline = w.tick + 10; const ev = run(sim, 2);
    expect(installations(w)[7].state).toBe('lost'); expect(messages(ev).some((t) => /lose one more/.test(t))).toBe(true); expect(m.outcome).toBe('playing');
    stand(sim, 6); run(sim, 2); f.deadline = w.tick + 5; run(sim, 8); expect(installations(w)[6].state).toBe('ours');
    for (let i = 0; i < 2; i++) { f.deadline = w.tick + 5; run(sim, 2); }
    expect(m.outcome).toBe('defeat'); expect(f.failed).toBe(1);
  });
  it('takes a ransom that buys time and arms the enemy', () => {
    const { sim, w, f, p } = start(); expect(sim.issue(0, { type: 'ransom' }).ok).toBe(false);
    free(sim, 0); w.state.ai.length = 0;
    p.cpu = 100; expect(sim.issue(0, { type: 'ransom' }).reason).toMatch(/more CPU/);
    p.cpu = 1000; const due = f.deadline, foe = w.state.players[1].cpu;
    expect(sim.issue(0, { type: 'ransom' }).ok).toBe(true);
    expect(p.cpu).toBe(750); expect(w.state.players[1].cpu).toBe(foe + 250); expect(f.deadline).toBe(due + 90 * TICK_RATE); expect(f.price).toBe(400);
  });
  it('loses a locked structure nobody guards, but never the kernel, and keeps the key', () => {
    const { sim, w, f } = start(); free(sim, 0, 3); w.state.ai.length = 0;
    for (const u of w.state.units.values()) if (u.tag === 'test') u.hp = 0;
    run(sim, 1);
    for (const i of [0, 3]) { const b = at(sim, i); b.hp = b.maxHp = 1e6; for (let k = 0; k < 2; k++) stand(sim, i, 'spam_blocker', 1); }
    run(sim, 10); expect(at(sim, 3).owner).toBe(0); // not while it still works
    for (const i of [0, 3]) at(sim, i).lockedUntil = w.tick + 12 * TICK_RATE;
    run(sim, 8); expect(at(sim, 3).owner).toBe(2); expect(at(sim, 0).owner).toBe(0); expect(f.got3).toBe(1);
  });
  it('locks Lockdown out with three keys and ends at the vault', () => {
    const { sim, w, m, f, p } = start(); free(sim, 0, 1, 2); w.state.ai.length = 0;
    const vault = core(sim, 1), gun = spawn(sim, 'rootkit_hunter', 0, vault.x - 5, vault.z); gun.hp = gun.maxHp = 1e6; sim.issue(0, { type: 'attack', units: [gun.id], target: vault.id });
    run(sim, 20); expect(vault.hp).toBe(vault.maxHp); expect(f.told).toBe(1);
    const cpu = p.cpu; free(sim, 3, 4, 5);
    expect(p.cpu).toBeGreaterThanOrEqual(cpu + 900); expect(f.masked).toBe(0); expect(f.deadline).toBe(0); expect(vault.lockedUntil).toBeGreaterThan(w.tick);
    expect(m.objectives[1].done).toBe(true); expect(objectiveSites(w)[0].x).toBeCloseTo(vault.x);
    run(sim, 10); expect(vault.hp).toBeLessThan(vault.maxHp);
    w.state.players[1].cpu = 0; vault.hp = 0; run(sim, 1); expect(m.outcome).toBe('victory');
  });
  it('raids from the enemy army alone, and saves exactly', () => {
    const { sim, w } = start('normal'); free(sim, 0, 1, 2, 3);
    const born = run(sim, 330).filter((e) => e.type === 'trained' && e.owner === 1).length;
    expect([...w.state.units.values()].filter((u) => u.owner === 1).length).toBeLessThanOrEqual(born + 4);
    expect([...w.state.units.values()].filter((u) => u.owner === 2)).toHaveLength(0);
    const b = Simulation.load(sim.save()), strip = (s: Simulation) => s.save().replace(/"savedAt":"[^"]*"/, '');
    run(sim, 60); run(b, 60); expect(strip(b)).toBe(strip(sim));
  });
  it('gives the AI a playable board in skirmish', () => {
    const sim = Simulation.create({ mode: 'skirmish', map: 'vault_district', enemy: 'virulence', difficulty: 'normal', seed: 3 });
    run(sim, 1500, () => sim.world.state.mode.outcome !== 'playing');
    expect(sim.world.state.mode.outcome).toBe('defeat');
  });
});

describe('campaign: Zero Day', () => {
  const start = (difficulty: Difficulty = 'easy') => {
    const sim = Simulation.create({ mode: 'campaign', mission: 'zero_day', difficulty, seed: 5 });
    return { sim, w: sim.world, m: sim.world.state.mode, f: sim.world.state.mode.flags };
  };
  const quietStart = (difficulty: Difficulty = 'easy') => { const s = start(difficulty); s.w.state.ai.length = 0; s.f.echoAt = 1e9; return s; };
  const hit = (sim: Simulation, t: Parameters<typeof applyDamage>[1], n: number, type: DamageType) => applyDamage(sim.world, t, n, type, undefined, 0, 0);
  const tank = (sim: Simulation) => { const u = spawn(sim, 'zero_titan', 1, 48, 48); u.hp = u.maxHp = 1e6; u.tag = 'x'; return u; };
  const level = (sim: Simulation, type: string) => knowledge(sim.world)!.types.find((t) => t.type === type)!.level;

  it('starts with a working base facing an established enemy', () => {
    const { w, m } = start('hard');
    expect(w.ownedBuildings(0).map((b) => b.def)).toEqual(expect.arrayContaining(['command_kernel', 'packet_factory', 'security_operations_center', 'firewall_array']));
    expect(w.ownedBuildings(1, 'firewall_array')).toHaveLength(3);
    for (const u of w.state.units.values()) if (u.def === 'data_miner') expect(u.orders[0]?.type).toBe('gather');
    expect(m.objectives.filter((o) => !o.hidden).map((o) => o.id)).toEqual(['samples']);
  });
  it('learns the damage it meets, up to a limit, shares it, and forgets', () => {
    const { sim, w, f } = quietStart(), a = tank(sim), b = tank(sim);
    for (let i = 0; i < 40; i++) hit(sim, a, 100, 'pierce');
    expect(level(sim, 'pierce')).toBeCloseTo(f.learnCap); expect(level(sim, 'packet')).toBe(0);
    const loss = (type: DamageType) => { b.adapt = {}; const h = b.hp; hit(sim, b, 100, type); return h - b.hp; };
    f.learn_pierce = 0.3; const known = loss('pierce'); f.learn_pierce = 0; const fresh = loss('pierce');
    expect(known / fresh).toBeGreaterThan(0.6); expect(known / fresh).toBeLessThan(0.75);
    f.learn_pierce = 0.3; w.state.players[0].techs.push('polymorphic_detection'); expect(loss('pierce')).toBeGreaterThan(known + 8);
    run(sim, 60); expect(level(sim, 'pierce')).toBeLessThan(0.25); expect(level(sim, 'pierce')).toBeGreaterThan(0.1);
  });
  it('punishes a single weapon more than a mix', () => {
    const dealt = (types: DamageType[]) => { const { sim } = quietStart('normal'), t = tank(sim); let n = 0; for (let i = 0; i < 60; i++) { t.adapt = {}; hit(sim, t, 60, types[i % types.length]); n = Math.max(n, ...types.map((k) => level(sim, k))); } return n; };
    expect(dealt(['arc'])).toBeGreaterThan(0.33); expect(dealt(['arc', 'pierce', 'packet', 'siege'])).toBeLessThan(0.25);
  });
  it('gives two samples for unfamiliar damage and one for familiar', () => {
    const { sim, f } = quietStart(), kill = (type: DamageType) => { const n = f.samples, u = spawn(sim, 'worm_runner', 2, 48, 48); hit(sim, u, 1e4, type); run(sim, 0.2); return f.samples - n; };
    expect(kill('siege')).toBe(2); f.learn_arc = 0.3; expect(kill('arc')).toBe(1);
  });
  it('sends echoes of all three old enemies, each introduced once', () => {
    const { sim, w, f } = start(); w.state.ai.length = 0; core(sim).hp = core(sim).maxHp = 1e6;
    const seen = new Set<number>(), ev = [...Array(12)].flatMap(() => { const e = run(sim, 60); for (const u of w.state.units.values()) if (u.tag === 'echo') seen.add(u.owner); return e; });
    expect([...seen].sort()).toEqual([2, 3, 4]);
    expect(ev.filter((e) => e.type === 'message' && /Virulence worms|Lockdown now|Phantom signatures/.test(e.text))).toHaveLength(3);
    expect(f.echo).toBeGreaterThan(3); expect(f.samples).toBeGreaterThan(0); // they really attack
  });
  it('compiles only in a kernel that works', () => {
    const { sim, w, m, f } = quietStart(); f.samples = 100; run(sim, 10);
    expect(m.objectives[0].done).toBe(true); f.echoAt = 1e9; const p = f.patch; expect(p).toBeGreaterThan(5);
    core(sim).lockedUntil = w.tick + 200; const ev = run(sim, 9); expect(f.patch - p).toBeLessThan(0.6); expect(knowledge(w)!.stalled).toBe(true);
    expect(ev.some((e) => e.type === 'message' && /Patch Bot/.test(e.text))).toBe(true);
    run(sim, 10); expect(f.patch - p).toBeGreaterThan(5);
  });
  it('shields the Nexus until the patch, then makes it rewrite itself twice', () => {
    const { sim, w, m, f } = quietStart(), nexus = core(sim, 1);
    hit(sim, nexus, 500, 'siege'); expect(nexus.hp).toBe(nexus.maxHp);
    f.learn_arc = 0.3; const old = spawn(sim, 'encryptor', 3, 48, 30), foe = spawn(sim, 'zero_hydra', 1, 60, 30); f.samples = 100; run(sim, 1); f.patch = 100; run(sim, 1);
    expect(w.state.units.has(old.id)).toBe(false); expect(foe.hp).toBeLessThan(foe.maxHp * 0.4); expect(level(sim, 'arc')).toBe(0); expect(objectiveSites(w)[0].x).toBeCloseTo(nexus.x);
    hit(sim, nexus, 100, 'arc'); hit(sim, nexus, 1e6, 'siege'); // one shot cannot skip a phase
    expect(nexus.hp).toBeCloseTo(nexus.maxHp * 2 / 3); expect(f.phase).toBe(1);
    const at = nexus.hp; hit(sim, nexus, 500, 'siege'); expect(nexus.hp).toBe(at); hit(sim, nexus, 500, 'arc'); expect(nexus.hp).toBeLessThan(at);
    const ev = run(sim, 1); expect([...w.state.units.values()].filter((u) => u.tag === 'shard')).toHaveLength(2);
    expect(ev.some((e) => e.type === 'message' && /Siege damage does nothing/.test(e.text))).toBe(true);
    hit(sim, nexus, 1e6, 'packet'); expect(nexus.hp).toBeCloseTo(nexus.maxHp / 3); expect(f.immune).toBe(1);
    w.state.players[1].cpu = 0; hit(sim, nexus, 1e6, 'siege'); run(sim, 1); expect(m.outcome).toBe('victory');
  });
  it('is lost with the kernel, and saves exactly', () => {
    const { sim } = start('normal'); run(sim, 260);
    const b = Simulation.load(sim.save()), strip = (s: Simulation) => s.save().replace(/"savedAt":"[^"]*"/, '');
    run(sim, 60); run(b, 60); expect(strip(b)).toBe(strip(sim));
    sim.world.state.players[0].cpu = 0; for (const c of sim.world.cores(0)) c.hp = 0; run(sim, 1); expect(sim.world.state.mode.outcome).toBe('defeat');
  });
  it('leaves the learning rules out of every other mode', () => {
    const sim = Simulation.create({ mode: 'skirmish', map: 'origin_chamber', enemy: 'zero_day', difficulty: 'normal', seed: 3 }), t = tank(sim);
    for (let i = 0; i < 20; i++) hit(sim, t, 100, 'arc');
    expect(Object.keys(sim.world.state.mode.flags)).toHaveLength(0); expect(t.adapt.arc).toBeCloseTo(0.3);
    run(sim, 1500, () => sim.world.state.mode.outcome !== 'playing'); expect(sim.world.state.mode.outcome).toBe('defeat');
  });
});
