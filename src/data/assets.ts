import type { DefId } from './types';
import { BUILDING_IDS } from './buildings';
import { UNIT_IDS } from './units';

/** Every GLB the game needs by ID. scripts/sync-assets.mjs --check and the loader verify against the kit. */
export const TERRAIN_ASSETS = [
  'circuit_tile', 'highway_tile', 'corruption_tile', 'security_tile', 'processor_node', 'memory_bank',
  'server_rack', 'capacitor', 'cooling_fan', 'data_conduit',
] as const;
export const REQUIRED_MODELS: readonly string[] = [...UNIT_IDS, ...BUILDING_IDS, ...TERRAIN_ASSETS];

/** Project-relative root; prefix with import.meta.env.BASE_URL in the browser. */
export const ASSET_ROOT = 'assets/virusfront/';
export const assetIdFor = (def: DefId): string => def;
