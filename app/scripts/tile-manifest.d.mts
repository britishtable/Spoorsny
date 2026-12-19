export interface ManifestFile { name: string; bytes: number; sha256: string }
export interface ManifestRegion { id: string; bytes: number; version: string; files: ManifestFile[] }
export interface TileList { regions: ManifestRegion[]; country: ManifestFile[] }
export const TILE_NAMES: string[];
export const COUNTRY_NAMES: string[];
export function buildManifest(tilesDir: string, regionIds: string[]): Promise<TileList>;
