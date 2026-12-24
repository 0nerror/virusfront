import type { NodeId } from './types';

/** Terrain props that block movement. IDs match the asset kit. */
export type PropId = 'server_rack' | 'capacitor' | 'cooling_fan' | 'data_conduit';
export type TileId = 'circuit_tile' | 'highway_tile' | 'corruption_tile' | 'security_tile';

export interface MapNode { type: NodeId; cx: number; cz: number }
export interface MapProp { id: PropId; cx: number; cz: number; w: number; h: number }
export interface MapStart { x: number; z: number }
export interface MapSite { x: number; z: number; name: string }

export interface GameMap {
  id: string;
  name: string;
  description: string;
  size: number;
  /** 1 = impassable (cliff, coolant channel, prop). */
  blocked: Uint8Array;
  /** 1 = walkable but not buildable (ramps, bridges, roads next to resources). */
  noBuild: Uint8Array;
  /** Ground elevation per cell. */
  height: Float32Array;
  /** 1 = coolant channel, for rendering. */
  channel: Uint8Array;
  tiles: TileId[];
  nodes: MapNode[];
  props: MapProp[];
  starts: MapStart[];
  expansions: MapSite[];
  /** Alternative attack routes from start 0 to start 1. */
  lanes: { name: string; points: { x: number; z: number }[] }[];
}

/** Paints one half of a map and mirrors every stroke through the center, so both starts are identical. */
class MapBuilder {
  readonly blocked: Uint8Array;
  readonly noBuild: Uint8Array;
  readonly height: Float32Array;
  readonly channel: Uint8Array;
  readonly tiles: TileId[];
  readonly nodes: MapNode[] = [];
  readonly props: MapProp[] = [];

  constructor(readonly size: number) {
    const n = size * size;
    this.blocked = new Uint8Array(n);
    this.noBuild = new Uint8Array(n);
    this.height = new Float32Array(n);
    this.channel = new Uint8Array(n);
    this.tiles = new Array<TileId>(n).fill('circuit_tile');
    for (let i = 0; i < size; i++) for (let b = 0; b < 2; b++) {
      for (const [x, z] of [[i, b], [i, size - 1 - b], [b, i], [size - 1 - b, i]]) this.blocked[z * size + x] = 1;
    }
  }

  private both(x: number, z: number, w: number, h: number, fn: (i: number, dx: number, dz: number) => void): void {
    for (let dz = 0; dz < h; dz++) for (let dx = 0; dx < w; dx++) {
      const cx = x + dx, cz = z + dz;
      if (cx < 0 || cz < 0 || cx >= this.size || cz >= this.size) continue;
      fn(cz * this.size + cx, dx, dz);
      fn((this.size - 1 - cz) * this.size + (this.size - 1 - cx), dx, dz);
    }
  }

  canal(x: number, z: number, w: number, h: number): void {
    this.both(x, z, w, h, (i) => { this.blocked[i] = 1; this.channel[i] = 1; });
  }

  bridge(x: number, z: number, w: number, h: number): void {
    this.both(x, z, w, h, (i) => { this.blocked[i] = 0; this.noBuild[i] = 1; this.tiles[i] = 'highway_tile'; });
  }

  /** Raised block whose rim is an impassable cliff until a ramp is cut through it. */
  plateau(x: number, z: number, w: number, h: number, level: number): void {
    this.both(x, z, w, h, (i, dx, dz) => {
      this.height[i] = level;
      this.channel[i] = 0;
      this.blocked[i] = dx === 0 || dz === 0 || dx === w - 1 || dz === h - 1 ? 1 : 0;
      this.tiles[i] = 'security_tile';
    });
  }

  /** axis x: rises left to right (from -> to). The mirrored copy rises the opposite way. */
  ramp(x: number, z: number, w: number, h: number, axis: 'x' | 'z', from: number, to: number): void {
    this.both(x, z, w, h, (i, dx, dz) => {
      const t = axis === 'x' ? (dx + 0.5) / w : (dz + 0.5) / h;
      this.height[i] = from + (to - from) * t;
      this.blocked[i] = 0; this.noBuild[i] = 1; this.channel[i] = 0;
      this.tiles[i] = 'highway_tile';
    });
  }

  road(x: number, z: number, w: number, h: number): void {
    this.both(x, z, w, h, (i) => { if (!this.blocked[i]) this.tiles[i] = 'highway_tile'; });
  }

  zone(x: number, z: number, w: number, h: number, tile: TileId): void {
    this.both(x, z, w, h, (i) => { if (!this.blocked[i]) this.tiles[i] = tile; });
  }

  prop(id: PropId, x: number, z: number, w: number, h: number): void {
    this.both(x, z, w, h, (i) => { this.blocked[i] = 1; });
    this.props.push({ id, cx: x, cz: z, w, h }, { id, cx: this.size - x - w, cz: this.size - z - h, w, h });
  }

  node(type: NodeId, cx: number, cz: number): void {
    this.nodes.push({ type, cx, cz }, { type, cx: this.size - cx - 2, cz: this.size - cz - 2 });
  }

  /** Arc of 6 processor nodes and 2 memory banks on the outer side of a base centered on x,z. */
  mineralLine(x: number, z: number, dirX: -1 | 1, dirZ: -1 | 1): void {
    const at = (type: NodeId, dx: number, dz: number): void => this.node(type, x + dx * dirX - (dirX < 0 ? 1 : 0), z + dz * dirZ - (dirZ < 0 ? 1 : 0));
    at('processor_node', 8, -2); at('processor_node', 9, 1); at('processor_node', 8, 4);
    at('processor_node', -2, 8); at('processor_node', 1, 9); at('processor_node', 4, 8);
    at('memory_bank', 7, 7); at('memory_bank', -5, 7);
  }

  build(meta: Pick<GameMap, 'id' | 'name' | 'description' | 'starts' | 'expansions' | 'lanes'>): GameMap {
    return {
      ...meta, size: this.size, blocked: this.blocked, noBuild: this.noBuild, height: this.height,
      channel: this.channel, tiles: this.tiles, nodes: this.nodes, props: this.props,
    };
  }
}

function motherboardBasin(): GameMap {
  const S = 96, b = new MapBuilder(S);
  // Coolant channel splits the board; three crossings.
  b.canal(44, 2, 8, 92);
  b.bridge(44, 12, 8, 7);
  // Central bus plateau, reached by a ramp on each side.
  b.plateau(35, 36, 26, 24, 1);
  b.ramp(32, 44, 4, 8, 'x', 0, 1);
  // Home bases sit behind a server wall with two exits.
  b.zone(4, 66, 26, 26, 'security_tile');
  b.prop('server_rack', 2, 62, 8, 2);
  b.prop('server_rack', 18, 62, 10, 2);
  b.prop('server_rack', 30, 62, 2, 10);
  b.prop('server_rack', 30, 82, 2, 12);
  // Lane furniture.
  b.prop('capacitor', 24, 50, 3, 3);
  b.prop('capacitor', 26, 40, 3, 3);
  b.prop('cooling_fan', 38, 68, 4, 4);
  b.prop('cooling_fan', 24, 24, 4, 4);
  b.prop('data_conduit', 6, 36, 12, 2);
  b.prop('data_conduit', 34, 24, 2, 8);
  b.prop('capacitor', 38, 88, 3, 3);
  b.prop('capacitor', 38, 6, 3, 3);
  // Traffic arteries.
  b.road(10, 40, 8, 24); b.road(18, 45, 14, 5); b.road(32, 74, 12, 6); b.road(18, 13, 26, 5); b.road(12, 18, 5, 18);
  // Main, natural, corner and contested resources.
  b.mineralLine(16, 79, -1, 1);
  b.node('processor_node', 4, 44); b.node('processor_node', 4, 47); b.node('processor_node', 4, 50); b.node('processor_node', 5, 53);
  b.node('memory_bank', 8, 56);
  b.node('processor_node', 5, 6); b.node('processor_node', 8, 4); b.node('processor_node', 11, 4); b.node('processor_node', 4, 9);
  b.node('memory_bank', 14, 4); b.node('memory_bank', 4, 12);
  b.node('memory_bank', 40, 38); b.node('memory_bank', 44, 38); b.node('processor_node', 48, 38);
  b.node('processor_node', 36, 82); b.node('processor_node', 33, 84);
  return b.build({
    id: 'motherboard_basin', name: 'Motherboard Basin',
    description: 'Two walled bases, three crossings over the coolant channel and a DATA-rich plateau in the middle.',
    starts: [{ x: 16.5, z: 78.5 }, { x: S - 16.5, z: S - 78.5 }],
    expansions: [
      { x: 13.5, z: 48.5, name: 'West Bus' }, { x: S - 13.5, z: S - 48.5, name: 'East Bus' },
      { x: 13.5, z: 13.5, name: 'North Cache' }, { x: S - 13.5, z: S - 13.5, name: 'South Cache' },
      { x: 44.5, z: 47.5, name: 'Central Plateau' },
    ],
    lanes: [
      { name: 'Central Plateau', points: [{ x: 30, z: 48 }, { x: 48, z: 48 }, { x: 66, z: 48 }] },
      { name: 'South Bridge', points: [{ x: 36, z: 78 }, { x: 48, z: 80 }, { x: 60, z: 80 }, { x: 72, z: 60 }] },
      { name: 'North Bridge', points: [{ x: 22, z: 34 }, { x: 36, z: 15 }, { x: 48, z: 15 }, { x: 60, z: 17 }] },
    ],
  });
}

function cacheCorridor(): GameMap {
  const S = 80, b = new MapBuilder(S);
  // Two parallel corridors around a sealed die, linked by a raised middle pass.
  b.zone(4, 52, 24, 24, 'security_tile');
  b.prop('server_rack', 2, 48, 9, 2);
  b.prop('server_rack', 19, 48, 9, 2);
  b.prop('server_rack', 28, 48, 2, 10);
  b.prop('server_rack', 28, 68, 2, 10);
  b.canal(30, 28, 20, 5);
  b.plateau(28, 33, 24, 14, 1);
  b.ramp(25, 37, 4, 6, 'x', 0, 1);
  b.prop('cooling_fan', 38, 62, 4, 4);
  b.prop('capacitor', 20, 38, 3, 3);
  b.prop('capacitor', 18, 22, 3, 3);
  b.prop('data_conduit', 34, 52, 10, 2);
  b.road(11, 24, 7, 26); b.road(30, 58, 22, 4); b.road(18, 38, 8, 4);
  b.mineralLine(16, 65, -1, 1);
  b.node('processor_node', 4, 30); b.node('processor_node', 4, 33); b.node('processor_node', 4, 36); b.node('memory_bank', 4, 27);
  b.node('processor_node', 6, 4); b.node('processor_node', 9, 4); b.node('processor_node', 4, 7); b.node('memory_bank', 4, 10); b.node('memory_bank', 12, 4);
  b.node('memory_bank', 33, 35); b.node('memory_bank', 37, 35);
  return b.build({
    id: 'cache_corridor', name: 'Cache Corridor',
    description: 'A tighter board: two outer corridors and a high pass. Early pressure arrives fast.',
    starts: [{ x: 16.5, z: 64.5 }, { x: S - 16.5, z: S - 64.5 }],
    expansions: [
      { x: 13.5, z: 32.5, name: 'West Line' }, { x: S - 13.5, z: S - 32.5, name: 'East Line' },
      { x: 13.5, z: 13.5, name: 'North Cache' }, { x: S - 13.5, z: S - 13.5, name: 'South Cache' },
    ],
    lanes: [
      { name: 'High Pass', points: [{ x: 24, z: 40 }, { x: 40, z: 40 }, { x: 55, z: 40 }] },
      { name: 'North Corridor', points: [{ x: 14, z: 34 }, { x: 26, z: 20 }, { x: 46, z: 20 }] },
      { name: 'South Corridor', points: [{ x: 34, z: 60 }, { x: 54, z: 60 }, { x: 66, z: 46 }] },
    ],
  });
}

/** Three memory rooms along the line between the bases. Each side reaches one over open ground and one over a bridge. */
function heapExchange(): GameMap {
  const S = 88, b = new MapBuilder(S);
  b.canal(36, 60, 4, 26);
  b.bridge(36, 68, 4, 7);
  b.plateau(34, 34, 20, 20, 1);
  b.ramp(31, 39, 4, 9, 'x', 0, 1);
  b.ramp(39, 31, 9, 4, 'z', 0, 1);
  b.zone(4, 58, 26, 26, 'security_tile');
  b.prop('server_rack', 2, 56, 9, 2); b.prop('server_rack', 20, 56, 12, 2);
  b.prop('server_rack', 30, 58, 2, 8); b.prop('server_rack', 30, 77, 2, 9);
  // West sector room (the east one is its mirror image).
  b.zone(16, 16, 12, 12, 'security_tile');
  b.prop('server_rack', 14, 28, 5, 2); b.prop('server_rack', 28, 14, 2, 5);
  b.prop('capacitor', 13, 13, 3, 3); b.prop('data_conduit', 24, 30, 8, 2);
  b.prop('cooling_fan', 8, 32, 4, 4); b.prop('capacitor', 24, 44, 3, 3); b.prop('data_conduit', 34, 24, 2, 6);
  b.road(11, 32, 9, 24); b.road(20, 40, 11, 5); b.road(32, 69, 4, 5); b.road(40, 69, 16, 5);
  b.mineralLine(16, 72, -1, 1);
  b.node('processor_node', 4, 40); b.node('processor_node', 4, 43); b.node('processor_node', 4, 46); b.node('memory_bank', 5, 49);
  b.node('processor_node', 8, 5); b.node('processor_node', 11, 4); b.node('processor_node', 5, 8); b.node('memory_bank', 4, 11); b.node('memory_bank', 14, 4);
  b.node('memory_bank', 21, 21);
  b.nodes.push({ type: 'memory_bank', cx: 43, cz: 43 });
  return b.build({
    id: 'heap_exchange', name: 'Heap Exchange',
    description: 'Three memory rooms on the line between the bases, each reached a different way: open ground, ramps or a bridge.',
    starts: [{ x: 16.5, z: 71.5 }, { x: S - 16.5, z: S - 71.5 }],
    expansions: [
      { x: 13.5, z: 43.5, name: 'West Row' }, { x: S - 13.5, z: S - 43.5, name: 'East Row' },
      { x: 9.5, z: 24.5, name: 'West Heap' }, { x: S - 9.5, z: S - 24.5, name: 'East Heap' },
    ],
    lanes: [
      { name: 'Central Heap', points: [{ x: 26, z: 50 }, { x: 44, z: 48 }, { x: 62, z: 38 }] },
      { name: 'West Heap', points: [{ x: 15, z: 48 }, { x: 22, z: 25 }, { x: 46, z: 20 }] },
      { name: 'East Heap', points: [{ x: 42, z: 71 }, { x: 66, z: 63 }, { x: 73, z: 40 }] },
    ],
  });
}

/** A server hall: long aisles between racks, a raised floor in the middle and walled corners. */
function vaultDistrict(): GameMap {
  const S = 96, b = new MapBuilder(S);
  b.canal(20, 38, 13, 4);
  b.bridge(25, 38, 4, 4);
  b.plateau(38, 38, 20, 20, 1);
  b.ramp(35, 44, 4, 8, 'x', 0, 1);
  b.ramp(44, 57, 8, 4, 'z', 1, 0);
  b.zone(4, 64, 28, 28, 'security_tile');
  b.prop('server_rack', 2, 60, 8, 2); b.prop('server_rack', 20, 60, 14, 2);
  b.prop('server_rack', 32, 62, 2, 8); b.prop('server_rack', 32, 82, 2, 12);
  // Aisles.
  b.prop('server_rack', 38, 64, 2, 9); b.prop('server_rack', 58, 62, 2, 12); b.prop('server_rack', 64, 62, 2, 12);
  b.prop('data_conduit', 40, 82, 6, 2); b.prop('server_rack', 60, 82, 9, 2);
  b.prop('capacitor', 4, 30, 3, 3); b.prop('cooling_fan', 12, 30, 4, 4); b.prop('capacitor', 28, 50, 3, 3); b.prop('cooling_fan', 46, 66, 4, 4);
  b.prop('server_rack', 4, 22, 9, 2);
  b.zone(12, 10, 15, 14, 'security_tile'); b.zone(6, 44, 10, 9, 'security_tile'); b.zone(47, 73, 10, 10, 'security_tile');
  b.road(11, 40, 8, 24); b.road(32, 72, 14, 6); b.road(18, 52, 18, 4); b.road(16, 26, 4, 14);
  b.mineralLine(16, 79, -1, 1);
  b.node('memory_bank', 5, 43); b.node('memory_bank', 5, 52); b.node('processor_node', 4, 46); b.node('processor_node', 4, 49); b.node('processor_node', 5, 55);
  b.node('processor_node', 12, 8); b.node('processor_node', 15, 6); b.node('processor_node', 18, 6); b.node('processor_node', 21, 7); b.node('processor_node', 10, 11); b.node('memory_bank', 9, 15);
  b.node('memory_bank', 41, 41); b.node('processor_node', 53, 41); b.node('processor_node', 50, 40);
  return b.build({
    id: 'vault_district', name: 'Vault District',
    description: 'A server hall with long aisles between the racks, a raised floor in the middle and two corners worth holding.',
    starts: [{ x: 16.5, z: 78.5 }, { x: S - 16.5, z: S - 78.5 }],
    expansions: [
      { x: 14.5, z: 55.5, name: 'West Annex' }, { x: S - 14.5, z: S - 55.5, name: 'East Annex' },
      { x: 17.5, z: 13.5, name: 'North Hall' }, { x: S - 17.5, z: S - 13.5, name: 'South Hall' },
    ],
    lanes: [
      { name: 'Raised Floor', points: [{ x: 33, z: 54 }, { x: 47, z: 52 }, { x: 63, z: 42 }] },
      { name: 'North Hall', points: [{ x: 15, z: 42 }, { x: 20, z: 24 }, { x: 44, z: 18 }] },
      { name: 'South Hall', points: [{ x: 40, z: 76 }, { x: 57, z: 78 }, { x: 78, z: 72 }] },
    ],
  });
}

/** Two bases face each other across a raised ring. A bridge guards one flank of each, open floor the other. */
function originChamber(): GameMap {
  const S = 96, b = new MapBuilder(S);
  b.canal(28, 2, 4, 26);
  b.bridge(28, 17, 4, 7);
  b.plateau(36, 36, 24, 24, 1);
  b.ramp(33, 44, 4, 8, 'x', 0, 1);
  b.ramp(44, 33, 8, 4, 'z', 0, 1);
  b.zone(4, 34, 24, 28, 'security_tile');
  b.prop('server_rack', 2, 30, 9, 2); b.prop('server_rack', 20, 30, 8, 2);
  b.prop('server_rack', 2, 64, 9, 2); b.prop('server_rack', 20, 64, 8, 2);
  b.prop('server_rack', 28, 32, 2, 10); b.prop('server_rack', 28, 54, 2, 10);
  b.prop('data_conduit', 36, 28, 6, 2); b.prop('cooling_fan', 38, 12, 4, 4); b.prop('capacitor', 20, 22, 3, 3);
  b.prop('capacitor', 34, 66, 3, 3); b.prop('cooling_fan', 24, 82, 4, 4); b.prop('server_rack', 44, 66, 2, 10); b.prop('data_conduit', 36, 84, 8, 2);
  b.road(12, 24, 7, 10); b.road(12, 62, 7, 14); b.road(30, 44, 4, 8); b.road(32, 18, 30, 5);
  b.zone(43, 43, 5, 10, 'corruption_tile');
  b.mineralLine(15, 47, -1, 1);
  b.node('processor_node', 5, 9); b.node('processor_node', 5, 12); b.node('processor_node', 5, 15); b.node('processor_node', 8, 6); b.node('memory_bank', 12, 5); b.node('memory_bank', 5, 19);
  b.node('processor_node', 5, 78); b.node('processor_node', 5, 81); b.node('processor_node', 5, 84); b.node('processor_node', 8, 88); b.node('memory_bank', 12, 89); b.node('memory_bank', 5, 74);
  b.node('memory_bank', 39, 39); b.node('processor_node', 39, 55); b.node('processor_node', 42, 56);
  return b.build({
    id: 'origin_chamber', name: 'Origin Chamber',
    description: 'Two bases face each other across a raised ring. Each has one flank behind a bridge and one on open floor.',
    starts: [{ x: 15.5, z: 47.5 }, { x: S - 15.5, z: S - 47.5 }],
    expansions: [
      { x: 14.5, z: 14.5, name: 'North-west Bay' }, { x: S - 14.5, z: S - 14.5, name: 'South-east Bay' },
      { x: 14.5, z: 80.5, name: 'South-west Bay' }, { x: S - 14.5, z: S - 80.5, name: 'North-east Bay' },
    ],
    lanes: [
      { name: 'Origin Ring', points: [{ x: 31, z: 48 }, { x: 48, z: 48 }, { x: 65, z: 48 }] },
      { name: 'North Bridge', points: [{ x: 16, z: 26 }, { x: 40, z: 20 }, { x: 66, z: 16 }, { x: 80, z: 28 }] },
      { name: 'South Bridge', points: [{ x: 16, z: 68 }, { x: 30, z: 78 }, { x: 56, z: 76 }, { x: 80, z: 70 }] },
    ],
  });
}

const builders: Record<string, () => GameMap> = {
  motherboard_basin: motherboardBasin,
  cache_corridor: cacheCorridor,
  heap_exchange: heapExchange,
  vault_district: vaultDistrict,
  origin_chamber: originChamber,
};
const cache = new Map<string, GameMap>();

export const MAP_IDS = Object.keys(builders);

export function getMap(id: string): GameMap {
  let m = cache.get(id);
  if (!m) {
    const make = builders[id];
    if (!make) throw new Error(`Unknown map: ${id}`);
    m = make();
    cache.set(id, m);
  }
  return m;
}
