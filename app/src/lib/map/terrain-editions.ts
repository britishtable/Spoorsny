import { builtInHash } from './tile-manifest';
import editions from './terrain-editions.json';

/**
 * Every terrain archive published, oldest first: which is newer cannot be told from a hash. Edition 1 is all of
 * them from before 2026-12-30, whose heights were wrong; 2 is each region's put right. A region whose terrain
 * is made again goes in a new edition at the end (the start of its sha256, as in its address), never in an old one.
 */
const editionOf = new Map(editions.flatMap((hashes, i) => hashes.map((h) => [h, i + 1] as const)));

/** The edition of an archive; undefined for one this build does not know, a newer one perhaps. */
export const terrainEdition = (sha256: string | undefined): number | undefined =>
  sha256 === undefined ? undefined : editionOf.get(sha256.slice(0, 8));

/** Whether an archive is the very one this build lists for the region. */
export const isPublishedTerrain = (sha256: string | undefined, regionId: string): boolean =>
  sha256 !== undefined && sha256 === builtInHash('terrain', regionId);
