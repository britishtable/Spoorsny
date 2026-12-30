import { REGIONS } from './region';
import list from './tile-regions.json';

/**
 * The map files of each region, as scripts/tile-manifest.mjs lists them in tile-regions.json.
 * The app carries a copy and the site publishes one, at data/tile-regions.json.
 */
export const TILE_FILE_NAMES = ['trails', 'contours', 'hillshade', 'terrain'] as const;
export type TileFileName = (typeof TILE_FILE_NAMES)[number];

export interface TileFile {
  name: TileFileName;
  bytes: number;
  sha256: string;
}
export interface TileRegion {
  id: string;
  bytes: number;
  version: string;
  files: TileFile[];
  /** Regions listed and counted as one (Region.group). */
  group?: string;
}
export interface TileManifest {
  regions: TileRegion[];
}

/** The list this build was made with, and the two archives of the whole country beside it. */
export const BUILT_IN = list as TileManifest & { country: { name: string; bytes: number; sha256: string }[] };

/**
 * Where the map archives are published: Cloudflare R2 (tools/tiles/r2). Each name carries the
 * start of the file's sha256, so a changed map is a new address and an old one never changes.
 */
export const TILE_HOST = 'https://tiles.spoorsny.app';
const address = (name: string, place: string, sha256: string) => `${TILE_HOST}/${name}-${place}.${sha256.slice(0, 8)}.pmtiles`;

const builtInUrls = new Map<string, string>([
  ...BUILT_IN.regions.flatMap((r) => r.files.map((f) => [`${f.name}-${r.id}`, address(f.name, r.id, f.sha256)] as const)),
  ...BUILT_IN.country.map((f) => [`${f.name}-za`, address(f.name, 'za', f.sha256)] as const)
]);
const builtInUrl = (name: string, place: string): string => {
  const url = builtInUrls.get(`${name}-${place}`);
  if (!url) throw new Error(`No ${name} map is listed for ${place}`);
  return url;
};

/**
 * The address this build reads a region's archive from. It is also the key a downloaded copy
 * is registered under, whichever version that copy is.
 */
export const tileFileUrl = (name: string, regionId: string): string => builtInUrl(name, regionId);
/** The sha256 of the archive at that address; undefined for one not listed. */
export const builtInHash = (name: TileFileName, regionId: string): string | undefined =>
  BUILT_IN.regions.find((r) => r.id === regionId)?.files.find((f) => f.name === name)?.sha256;
/** The same for an archive of the whole country. */
export const countryFileUrl = (name: string): string => builtInUrl(name, 'za');
/** Where to download a file from: the version named by the list that offered it. */
export const tileDownloadUrl = (file: TileFile, regionId: string): string => address(file.name, regionId, file.sha256);

/** The newest list, which the website publishes. */
export const TILE_MANIFEST_URL = 'https://spoorsny.app/data/tile-regions.json';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isSize = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

function isRegion(v: unknown): v is TileRegion {
  if (!isRecord(v)) return false;
  if (typeof v.id !== 'string' || !REGIONS.some((r) => r.id === v.id)) return false;
  if (typeof v.version !== 'string' || v.version === '' || !isSize(v.bytes)) return false;
  if (v.group !== undefined && (typeof v.group !== 'string' || v.group === '')) return false;
  if (!Array.isArray(v.files) || v.files.length !== TILE_FILE_NAMES.length) return false;
  return v.files.every(
    (f, i) => isRecord(f) && f.name === TILE_FILE_NAMES[i] && isSize(f.bytes) && typeof f.sha256 === 'string'
  );
}

/** The manifest if `value` is one, whole and about regions this app knows; else null. */
export function parseManifest(value: unknown): TileManifest | null {
  if (!isRecord(value) || !Array.isArray(value.regions)) return null;
  if (!value.regions.every(isRegion)) return null;
  const ids = value.regions.map((r) => r.id);
  if (new Set(ids).size !== ids.length) return null;
  return { regions: value.regions };
}
