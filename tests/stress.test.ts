import { expect, it } from 'vitest';
import { FIELD, quiet, spawn } from './helpers';

it('runs 200 fighting units well inside the 50 ms tick budget', () => {
  const sim = quiet(), a: number[] = [], b: number[] = [];
  for (let i = 0; i < 100; i++) {
    a.push(spawn(sim, i % 5 ? 'spam_blocker' : 'firewall_trooper', 0, 10 + (i % 12), 50 + Math.floor(i / 12)).id);
    b.push(spawn(sim, i % 5 ? 'worm_runner' : 'infection_brood', 1, 20 + (i % 12), 24 + Math.floor(i / 12)).id);
  }
  sim.issue(0, { type: 'attack_move', units: a, x: 26, z: 30 });
  sim.issue(1, { type: 'attack_move', units: b, x: FIELD.x, z: FIELD.z });
  const times: number[] = [];
  let bad = 0;
  for (let i = 0; i < 600; i++) {
    const t = performance.now(); sim.tick(); times.push(performance.now() - t);
    for (const u of sim.world.state.units.values()) if (!Number.isFinite(u.x + u.z) || !sim.world.nav.walkable(u.x, u.z, 0)) bad++;
  }
  times.sort((x, y) => x - y);
  expect(bad).toBe(0);
  expect(sim.world.state.units.size).toBeLessThan(200);
  expect(times[Math.floor(times.length * 0.95)]).toBeLessThan(25);
  console.log(`200 units: median ${times[300].toFixed(2)} ms, p95 ${times[570].toFixed(2)} ms, max ${times[599].toFixed(2)} ms`);
});
