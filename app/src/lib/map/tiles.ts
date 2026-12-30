import { base } from '$app/paths';
import { PMTiles, Protocol } from 'pmtiles';
import { NATIVE } from '$lib/native/flag';
import { WholeFileSource } from '$lib/native/tile-source';
import { tileArchiveUrl, TILE_ARCHIVES } from './style';
import { regionById } from './region';
import { BACKDROP_ARCHIVES, backdropArchiveUrl } from './backdrop-archives';

/**
 * The pmtiles:// protocol for a map. On the web it is the plain Protocol, reading the site's
 * archives by ranges. The Android app carries no region's map: an archive that is not on the
 * phone is read the same way from its public address, and one the hiker downloaded is
 * registered here under that address, so the map reads the phone's copy instead. The one map
 * the app does carry is the country backdrop, so there is always a map to show.
 */
export function createTileProtocol(): Protocol {
  const protocol = new Protocol();
  for (const source of [...carried, ...extra]) protocol.add(new PMTiles(source));
  if (NATIVE) {
    // The map asks for its first tiles before start-up has looked on the phone. Answered then,
    // a downloaded region would be read from the site: with no signal, a blank map.
    const read = protocol.tilev4;
    protocol.tilev4 = async (params, abort) => {
      // The backdrop is inside the app: nothing on the phone could stand in for it, so it
      // does not wait, and the map is there at once.
      if (!carried.some((s) => params.url.startsWith(`pmtiles://${s.getKey()}`))) await found;
      return read(params, abort);
    };
    // MapLibre calls the protocol in its promise form, which is tilev4.
    protocol.tile = protocol.tilev4 as typeof protocol.tile;
  }
  live.add(protocol);
  return protocol;
}

/** How long a map waits for the phone to be searched before it reads from the site anyway. */
const FOUND_WITHIN_MS = 4000;
let markFound: () => void = () => {};
const found = new Promise<void>((resolve) => {
  markFound = resolve;
  if (NATIVE) setTimeout(resolve, FOUND_WITHIN_MS);
  else resolve();
});

/** Resolves once maps may read: a reader that opens an archive itself waits for this first. */
export const whenArchivesFound = (): Promise<void> => found;

/** Start-up has registered every region that is on the phone: maps may read now. */
export function archivesFound(): void {
  markFound();
}

// The country backdrop, inside the app. Read whole like every file the WebView serves from the
// phone (see WholeFileSource), and kept: about 13 MB, under every region's map.
const carried: WholeFileSource[] = NATIVE
  ? BACKDROP_ARCHIVES.map((name) => new WholeFileSource(backdropArchiveUrl(name, base)))
  : [];

// Archives on the phone (a downloaded region, a satellite pack), and the protocols they must reach.
const extra: WholeFileSource[] = [];
/** The sha256 of each, where the phone knows it. */
const hashes = new Map<string, string | undefined>();
const live = new Set<Protocol>();

/**
 * Serves an archive the app downloaded: the style names it by `key`, its bytes come from
 * `fileUrl` (on the phone, Capacitor's local-server URL for the file). Maps already open get
 * it at once.
 */
export function registerArchive(key: string, fileUrl: string, sha256?: string): void {
  hashes.set(key, sha256);
  const source = new WholeFileSource(fileUrl, key);
  const at = extra.findIndex((s) => s.getKey() === key);
  if (at >= 0) extra.splice(at, 1, source);
  else extra.push(source);
  for (const p of live) p.add(new PMTiles(source));
}

/**
 * An archive to read tiles from directly (a track's heights from the terrain): the phone's
 * copy when the region is downloaded, else its address, read by ranges.
 */
export function openArchive(key: string): PMTiles {
  const onPhone = extra.find((s) => s.getKey() === key);
  return onPhone ? new PMTiles(onPhone) : new PMTiles(key);
}

/**
 * Which version of an archive openArchive reads: `published` from its address, else that of the
 * phone's copy, undefined when it is older than any the app can name.
 */
export const archiveHash = (key: string, published: string | undefined): string | undefined =>
  extra.some((s) => s.getKey() === key) ? hashes.get(key) : published;

/** Forgets a downloaded archive and its loaded bytes; maps already open stop reading it. */
export function unregisterArchive(key: string): void {
  const at = extra.findIndex((s) => s.getKey() === key);
  hashes.delete(key);
  if (at >= 0) extra.splice(at, 1)[0].evict();
  for (const p of live) p.tiles.delete(key);
}

/** A map going away: its protocol no longer needs new archives. */
export function releaseProtocol(p: Protocol): void {
  live.delete(p);
}

/**
 * Frees a region's downloaded archives once the map has left it. They are held whole in
 * memory (the WebView cannot read a file on the phone by ranges), and a later visit simply
 * loads them again.
 */
export function releaseRegion(regionId: string): void {
  const region = regionById(regionId);
  const keys = new Set<string>(TILE_ARCHIVES.map((name) => tileArchiveUrl(name, base, region)));
  for (const s of extra) if (keys.has(s.getKey())) s.evict();
}
