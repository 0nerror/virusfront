import { describe, expect, it } from 'vitest';
import { ABILITIES } from '../src/data/abilities';
import { REQUIRED_MODELS } from '../src/data/assets';
import { BUILDINGS } from '../src/data/buildings';
import { FACTIONS } from '../src/data/factions';
import { getMap, MAP_IDS } from '../src/data/maps';
import { TECHS } from '../src/data/tech';
import { UNITS } from '../src/data/units';
import { NavGrid } from '../src/sim/nav';

describe('definitions', () => {
  it('names the kit's 47 distinct entities and terrain pieces for the kit', () => {
    expect(new Set(REQUIRED_MODELS).size).toBe(REQUIRED_MODELS.length);
    expect(REQUIRED_MODELS.length).toBe(23 + 14 + 10);
  });
  it('matches the briefed player unit costs', () => {
    const c = (id: keyof typeof UNITS) => [UNITS[id].cost.cpu, UNITS[id].cost.data, UNITS[id].supply];
    expect(c('data_miner')).toEqual([50, 0, 1]); expect(c('spam_blocker')).toEqual([70, 0, 1]);
    expect(c('firewall_trooper')).toEqual([115, 15, 2]); expect(c('port_scanner')).toEqual([80, 20, 1]);
    expect(c('umbrella_interceptor')).toEqual([130, 45, 2]); expect(c('quarantine_drone')).toEqual([110, 40, 2]);
    expect(c('patch_bot')).toEqual([85, 25, 1]); expect(c('packet_sniffer')).toEqual([90, 30, 1]);
    expect(c('sandbox_unit')).toEqual([210, 80, 4]); expect(c('rootkit_hunter')).toEqual([190, 65, 3]);
    expect(c('ddos_sinkhole')).toEqual([250, 100, 4]);
  });
  it('lets every faction produce every unit it lists', () => {
    for (const f of Object.values(FACTIONS)) for (const u of f.units) {
      expect(UNITS[u].producedAt.some((b) => f.buildings.includes(b)), `${f.id}/${u}`).toBe(true);
      for (const r of UNITS[u].requires) expect(f.buildings, `${f.id}/${u}`).toContain(r);
    }
  });
  it('has resolvable prerequisites and no cycles', () => {
    for (const b of Object.values(BUILDINGS)) for (const r of b.requires) expect(BUILDINGS[r]).toBeDefined();
    const depth = (id: keyof typeof TECHS, seen: string[] = []): number => {
      expect(seen).not.toContain(id);
      return 1 + Math.max(0, ...TECHS[id].requires.map((r) => depth(r, [...seen, id])));
    };
    for (const t of Object.values(TECHS)) { expect(depth(t.id)).toBeLessThan(6); expect(t.effect.length).toBeGreaterThan(10); }
    for (const u of Object.values(UNITS)) if (u.ability) expect(ABILITIES[u.ability]).toBeDefined();
  });
});

describe.each(MAP_IDS)('map %s', (id) => {
  const m = getMap(id), nav = new NavGrid(m), S = m.size;
  it('is fair: every blocked cell has a mirrored twin', () => {
    for (let i = 0; i < S * S; i++) expect(m.blocked[i]).toBe(m.blocked[S * S - 1 - i]);
  });
  it('connects both starts and every expansion for small and large units', () => {
    for (const c of [0, 1] as const) {
      const r = nav.regionAt(m.starts[0].x, m.starts[0].z, c);
      expect(r).toBeGreaterThan(0);
      for (const p of [...m.starts, ...m.expansions, ...m.lanes.flatMap((l) => l.points)]) expect(nav.regionAt(p.x, p.z, c), JSON.stringify(p)).toBe(r);
    }
  });
  it('keeps resources on open ground', () => {
    const used = new Set<number>();
    for (const n of m.nodes) for (let z = 0; z < 2; z++) for (let x = 0; x < 2; x++) {
      const i = (n.cz + z) * S + n.cx + x;
      expect(m.blocked[i], JSON.stringify(n)).toBe(0);
      expect(used.has(i)).toBe(false);
      used.add(i);
    }
  });
});
