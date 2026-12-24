/** Prints a map as text: npx tsx tools/show-map.ts [id] */
import { getMap } from '../src/data/maps';
const m = getMap(process.argv[2] ?? 'motherboard_basin'), S = m.size;
const g: string[] = Array.from({ length: S * S }, (_, i) => m.channel[i] && m.blocked[i] ? '~' : m.blocked[i] ? '#' : m.noBuild[i] ? '=' : m.height[i] > 0 ? '^' : '.');
for (const n of m.nodes) for (let z = 0; z < 2; z++) for (let x = 0; x < 2; x++) g[(n.cz + z) * S + n.cx + x] = n.type === 'processor_node' ? 'C' : 'D';
m.starts.forEach((s, i) => { g[Math.floor(s.z) * S + Math.floor(s.x)] = String(i); });
m.expansions.forEach((s) => { g[Math.floor(s.z) * S + Math.floor(s.x)] = 'x'; });
for (let z = 0; z < S; z++) console.log(g.slice(z * S, z * S + S).join(''));
