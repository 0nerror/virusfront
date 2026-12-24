import { describe, expect, it } from 'vitest';
import { TICK_RATE } from '../src/data/balance';
import { NEST_TAG } from '../src/sim/missions';
import { waveBudget } from '../src/sim/modes';
import { SAVE_VERSION } from '../src/sim/save';
import { Simulation } from '../src/sim/simulation';
import { core, give, mine, put, quiet, run, spawn } from './helpers';

const skirmish = (seed: number) => Simulation.create({ mode: 'skirmish', map: 'motherboard_basin', enemy: 'phantom', difficulty: 'hard', seed, player: { ai: 'hard' } });

describe('determinism and saves', () => {
  it('replays identically from the same seed and differs with another', () => {
    const a = skirmish(5), b = skirmish(5), c = skirmish(6);
    for (const s of [a, b, c]) run(s, 240);
    expect(b.save().replace(/"savedAt":"[^"]*"/, '')).toBe(a.save().replace(/"savedAt":"[^"]*"/, ''));
    expect(c.world.state.rng).not.toBe(a.world.state.rng);
  });
  it('continues from a mid-battle save exactly as the original does', () => {
    const a = skirmish(9);
    run(a, 330);
    expect(a.world.state.projectiles.length + a.world.state.units.size).toBeGreaterThan(20);
    const b = Simulation.load(a.save()), strip = (s: Simulation) => s.save().replace(/"savedAt":"[^"]*"/, '');
    expect(strip(b)).toBe(strip(a));
    run(a, 90); run(b, 90);
    expect(b.world.tick).toBe(420 * TICK_RATE);
    expect(strip(b)).toBe(strip(a));
  });
  it('rejects damaged, foreign and future saves', () => {
    expect(() => Simulation.load('{')).toThrow(/not readable/);
    expect(() => Simulation.load('{"a":1}')).toThrow(/Not a Silicon Siege save/);
    const f = JSON.parse(quiet().save()); f.version = SAVE_VERSION + 1;
    expect(() => Simulation.load(JSON.stringify(f))).toThrow(/not supported/);
  });
  it('does not alias live state in a save', () => {
    const sim = quiet(), json = sim.save(); run(sim, 10);
    expect(Simulation.load(json).world.tick).toBe(0);
  });
});

describe('skirmish', () => {
  it('is won by destroying every enemy core', () => {
    const sim = quiet(); core(sim, 1).hp = 0; const ev = run(sim, 1);
    expect(sim.world.state.mode.outcome).toBe('victory');
    expect(ev.filter((e) => e.type === 'outcome')).toHaveLength(1);
    expect(sim.issue(0, { type: 'stop', units: mine(sim, 'data_miner').map((u) => u.id) }).ok).toBe(false);
  });
  it('gives a player with a worker and the price of a kernel a way back', () => {
    const sim = quiet(), w = sim.world, k = core(sim), at = { cx: k.cx, cz: k.cz };
    sim.world.state.players[1].cpu = 0;
    give(sim, 400, 0); k.hp = 0; run(sim, 1);
    expect(w.state.mode.outcome).toBe('playing');
    expect(sim.issue(0, { type: 'build', units: mine(sim, 'data_miner').map((u) => u.id), def: 'command_kernel', ...at }).ok).toBe(true);
    run(sim, 60);
    expect(w.cores(0)).toHaveLength(1);
    expect(w.state.mode.outcome).toBe('playing');
  });
  it('is lost when that is no longer possible', () => {
    const sim = quiet(); give(sim, 100, 0); core(sim).hp = 0; run(sim, 1);
    expect(sim.world.state.mode.outcome).toBe('defeat');
  });
});

describe('enemy commander', () => {
  it('runs a real economy and attacks a passive player until it wins', () => {
    const sim = Simulation.create({ mode: 'skirmish', map: 'motherboard_basin', enemy: 'virulence', difficulty: 'normal', seed: 3 }), w = sim.world, p = w.state.players[1];
    run(sim, 200);
    expect(w.ownedBuildings(1, 'packet_factory').length).toBeGreaterThan(0);
    expect(p.stats.cpuMined).toBeGreaterThan(600);
    run(sim, 1500, () => { expect(p.cpu).toBeGreaterThanOrEqual(0); expect(w.supplyUsed(1) <= w.supplyCap(1) || w.supplyCap(1) < 16).toBe(true); return w.state.mode.outcome !== 'playing'; });
    expect(w.state.mode.outcome).toBe('defeat');
  });
  it('gets no hidden income on any difficulty', () => {
    for (const difficulty of ['easy', 'hard'] as const) {
      const sim = Simulation.create({ mode: 'skirmish', map: 'cache_corridor', enemy: 'lockdown', difficulty, seed: 1 }), p = sim.world.state.players[1];
      let last = p.cpu + p.data, mined = 0;
      run(sim, 120, () => {
        const now = p.cpu + p.data, m = p.stats.cpuMined + p.stats.dataMined;
        expect(now - last).toBeLessThanOrEqual(m - mined);
        last = now; mined = m;
        return false;
      });
    }
  });
});

describe('survival', () => {
  it('escalates and ends with the last kernel', () => {
    expect(waveBudget(6)).toBeGreaterThan(waveBudget(3));
    const sim = Simulation.create({ mode: 'survival', map: 'motherboard_basin', seed: 2 }), w = sim.world;
    run(sim, 149); expect(w.state.mode.wave).toBe(0);
    const ev = run(sim, 80);
    expect(w.state.mode.wave).toBe(2);
    expect(ev.filter((e) => e.type === 'wave')).toHaveLength(2);
    run(sim, 1200, () => w.state.mode.outcome !== 'playing');
    expect(w.state.mode.outcome).toBe('defeat');
  });
});

describe('campaign: Initial Infection', () => {
  it('walks through every objective to victory', () => {
    const sim = Simulation.create({ mode: 'campaign', mission: 'initial_infection', difficulty: 'easy', seed: 4 }), w = sim.world, m = w.state.mode;
    const done = () => m.objectives.filter((o) => o.done).map((o) => o.id);
    expect(m.objectives.filter((o) => !o.hidden).map((o) => o.id)).toEqual(['mine']);
    run(sim, 100, () => done().includes('mine')); expect(done()).toEqual(['mine']);
    put(sim, 'packet_factory', 20, 70); run(sim, 1);
    put(sim, 'network_relay', 24, 82); run(sim, 1);
    expect(done()).toEqual(['mine', 'factory', 'relay']);
    const squad = Array.from({ length: 14 }, (_, i) => spawn(sim, 'firewall_trooper', 0, 34 + (i % 5), 76 + Math.floor(i / 5)));
    run(sim, 1); expect(done()).toContain('squad'); expect(done()).not.toContain('scout');
    sim.issue(0, { type: 'attack_move', units: squad.map((u) => u.id), x: 71, z: 82 });
    run(sim, 90, () => done().includes('nest'));
    expect(done()).toContain('scout'); expect(done()).toContain('nest');
    expect([...w.state.buildings.values()].some((b) => b.tag === NEST_TAG)).toBe(false);
    for (const c of w.cores(1)) c.hp = 0;
    run(sim, 1);
    expect(m.outcome).toBe('victory');
    expect(done()).toHaveLength(7);
  });
  it('sends a small probe that the starting base survives', () => {
    const sim = Simulation.create({ mode: 'campaign', mission: 'initial_infection', difficulty: 'easy', seed: 4 }), w = sim.world;
    run(sim, 300);
    expect(w.state.mode.flags.probe).toBe(1);
    expect(w.cores(0)).toHaveLength(1);
  });
});
