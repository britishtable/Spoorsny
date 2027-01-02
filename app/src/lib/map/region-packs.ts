import { derived, writable, type Readable } from 'svelte/store';
import type { PackFs } from './packs';
import { parseManifest, tileDownloadUrl, tileFileUrl, type TileManifest, type TileRegion } from './tile-manifest';
import { registerArchive, unregisterArchive } from './tiles';
import { askMayDownload, connectRegionLimit, deletedRegion, downloadedRegion, groupOfId, isPaused, pausedGroups } from '$lib/premium/region-limit';

/**
 * A region's map, kept on the phone by the hiker's choice.
 *
 * The app carries no maps: it reads each region's four archives from tiles.spoorsny.app. A downloaded
 * region is those four files in the app's own storage, registered under the same addresses,
 * so the map reads the phone's copy and works with no signal. Nothing here downloads by
 * itself. A region is on the phone only when all four files are whole and the finishing note
 * (pack.json, written last) is there, so a download that died never looks ready.
 *
 * A region stays in the list for as long as it is on the phone, whether or not it is still
 * offered: what takes space can always be seen and deleted.
 *
 * A region Premium no longer covers is paused (premium/region-limit.ts): its files stay, whole, and are not
 * registered, so its map is read from the site like that of any region not downloaded.
 */
export type RegionPackStatus = 'unknown' | 'absent' | 'downloading' | 'ready' | 'paused' | 'error';

export interface RegionPackState {
  status: RegionPackStatus;
  /** 0 to 1, by bytes across the region's files. */
  progress: number;
  /** The version on the phone, when there is one. */
  version?: string;
  /** Bytes on the phone, when there is a copy. */
  bytes?: number;
  /** The site's version, when it differs from the phone's. */
  updateTo?: string;
  error?: string;
}

const store = writable<Record<string, RegionPackState>>({});
export const regionPacks: Readable<Record<string, RegionPackState>> = { subscribe: store.subscribe };

/** Space the downloaded regions take on the phone. */
export const usedBytes: Readable<number> = derived(store, (all) =>
  Object.values(all).reduce((n, s) => n + (s.version ? (s.bytes ?? 0) : 0), 0)
);

let fs: PackFs | null = null;
let bundled: TileManifest = { regions: [] };
let site: TileManifest | null = null;
let fetchSite: (() => Promise<unknown>) | null = null;
const busy = new Set<string>();

const dirOf = (id: string) => `packs/map-${id}`;
const fileOf = (dir: string, name: string) => `${dir}/${name}.pmtiles`;
const noteOf = (dir: string) => `${dir}/pack.json`;
/** Where the copy in use waits while a newer one takes its place, so it can be put back. */
const asideOf = (dir: string) => `${dir}.old`;
const PACKS_DIR = 'packs';

let current: Record<string, RegionPackState> = {};
store.subscribe((all) => (current = all));
const set = (id: string, s: RegionPackState) => store.update((all) => ({ ...all, [id]: s }));

/**
 * The app's file access and its built-in manifest, given at start-up (Android only: the
 * website has no downloads). `site` fetches the site's manifest; it may fail.
 */
export function configureRegionPacks(f: PackFs, builtIn: TileManifest, siteManifest?: () => Promise<unknown>): void {
  fs = f;
  bundled = builtIn;
  site = null;
  fetchSite = siteManifest ?? null;
  offered.set(manifest().regions);
  on.set(true);
  connectRegionLimit(downloadedGroups);
  stopPausing?.();
  stopPausing = pausedGroups.subscribe(() => Object.keys(current).forEach(followPause));
}
let stopPausing: (() => void) | null = null;

export const regionPacksAvailable = () => fs !== null;

const on = writable(false);
/** True once the app has given this its file access: the website never does, and shows no downloads. */
export const regionPacksOn: Readable<boolean> = { subscribe: on.subscribe };

/** What there is to download: the site's list once fetched, else the copy inside the app. */
export const manifest = (): TileManifest => site ?? bundled;

const offered = writable<TileRegion[]>([]);
/** The same, for a screen to follow: it changes when the site's list arrives. */
export const offeredRegions: Readable<TileRegion[]> = { subscribe: offered.subscribe };

/** The region groups with a map on the phone that is still offered; null until every region was looked for. */
const downloadedGroups: Readable<string[] | null> = derived([store, offered], ([$all]) =>
  bundled.regions.length && bundled.regions.every((r) => $all[r.id])
    ? [...new Set(Object.keys($all).filter((id) => $all[id].version && regionOf(id)).map(groupOfId))]
    : null
);

const regionOf = (id: string): TileRegion | undefined => manifest().regions.find((r) => r.id === id);

function withUpdate(id: string, s: RegionPackState): RegionPackState {
  const { updateTo: _old, ...rest } = s;
  const latest = regionOf(id)?.version;
  return s.version && latest && latest !== s.version ? { ...rest, updateTo: latest } : rest;
}

/** Takes the site's manifest if `value` is one; marks downloaded regions it has a newer map for. */
export function useSiteManifest(value: unknown): void {
  const parsed = parseManifest(value);
  if (!parsed) return;
  site = parsed;
  offered.set(parsed.regions);
  store.update((all) => Object.fromEntries(Object.entries(all).map(([id, s]) => [id, withUpdate(id, s)])));
}

/** Asks the site for its manifest. Quietly does nothing with no signal. */
export async function refreshManifest(): Promise<void> {
  if (!fetchSite) return;
  try {
    useSiteManifest(await fetchSite());
  } catch {
    /* no signal: the built-in list stands */
  }
}

type Whole = { version: string; bytes: number; uris: string[]; terrain?: string };
const terrainOf = (r: TileRegion | undefined) => r?.files.find((f) => f.name === 'terrain')?.sha256;

function serve(id: string, region: TileRegion, found: Whole): void {
  // Which terrain the copy holds, for the heights read from it (tracks/store.ts): `region` may be a newer one.
  const listed = [site, bundled].map((m) => m?.regions.find((r) => r.id === id && r.version === found.version));
  const terrain = found.terrain ?? terrainOf(listed.find((r) => r));
  region.files.forEach((f, i) => registerArchive(tileFileUrl(f.name, id), fs!.toUrl(found.uris[i]), ...(f.name === 'terrain' ? [terrain] : [])));
}

/** What is whole on the phone for a region: its note and the four files' URIs, else null. */
const onPhone = (id: string, region: TileRegion) => wholeAt(dirOf(id), region);

/** A whole copy in one folder: its note and every file the region has, else null. */
async function wholeAt(dir: string, region: TileRegion): Promise<Whole | null> {
  const text = await fs!.readText(noteOf(dir));
  if (!text) return null;
  let note: { version?: unknown; bytes?: unknown; terrain?: unknown };
  try {
    note = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof note.version !== 'string' || typeof note.bytes !== 'number') return null;
  const uris: string[] = [];
  for (const f of region.files) {
    const uri = await fs!.exists(fileOf(dir, f.name));
    if (!uri) return null;
    uris.push(uri);
  }
  return { version: note.version, bytes: note.bytes, uris, ...(typeof note.terrain === 'string' ? { terrain: note.terrain } : {}) };
}

/**
 * Tidies what a swap left behind if the app was closed in the middle of one, or the swap
 * could not be undone: with no whole copy in place, the one set aside goes back; with one in
 * place, the one set aside goes. A half-downloaded newer copy goes either way. Whole is the
 * note and every file, not the note alone; for a region no list names, the note is all there is.
 */
async function settle(regionId: string): Promise<void> {
  const dir = dirOf(regionId);
  const aside = asideOf(dir);
  const region = regionOf(regionId) ?? bundled.regions.find((r) => r.id === regionId);
  const whole = async (d: string) => (region ? (await wholeAt(d, region)) !== null : (await fs!.readText(noteOf(d))) !== null);
  await fs!.removeDir(`${dir}.new`);
  if ((await whole(aside)) && !(await whole(dir))) {
    await fs!.removeDir(dir);
    await fs!.moveDir(aside, dir);
  } else {
    await fs!.removeDir(aside);
  }
}

function letGo(id: string, region: TileRegion): void {
  for (const f of region.files) unregisterArchive(tileFileUrl(f.name, id));
}

/** Brings one region in line with which are paused. No file is touched. */
function followPause(id: string): void {
  const s = current[id];
  const region = regionOf(id);
  if (!s?.version || !region || busy.has(id)) return;
  if (isPaused(id) && s.status === 'ready') {
    letGo(id, region);
    set(id, { ...s, status: 'paused' });
  } else if (!isPaused(id) && s.status === 'paused') {
    void checkRegionPack(id).catch(() => {});
  }
}

/** Looks for a downloaded region and serves it if it is whole, unless it is paused. Never downloads. */
export async function checkRegionPack(regionId: string): Promise<void> {
  const region = regionOf(regionId);
  if (!fs || !region || busy.has(regionId)) return;
  await settle(regionId).catch(() => {});
  const found = await onPhone(regionId, region);
  if (!found) {
    set(regionId, { status: 'absent', progress: 0 });
    return;
  }
  const paused = isPaused(regionId);
  if (paused) letGo(regionId, region);
  else serve(regionId, region, found);
  set(regionId, withUpdate(regionId, { status: paused ? 'paused' : 'ready', progress: 1, version: found.version, bytes: found.bytes }));
}

/**
 * Maps on the phone for regions no list names any more (an older app's, or a region since
 * withdrawn): found so they are listed with their size and can be deleted. They are not
 * served, since nothing says what their files are.
 */
export async function findLeftoverPacks(): Promise<void> {
  if (!fs) return;
  const known = new Set(manifest().regions.map((r) => r.id));
  for (const name of await fs.listDir(PACKS_DIR)) {
    const id = /^map-(.+?)(?:\.new|\.old)?$/.exec(name)?.[1];
    if (!id || known.has(id) || busy.has(id) || current[id]?.version) continue;
    const dir = dirOf(id);
    await settle(id).catch(() => {});
    let note: { version?: unknown; bytes?: unknown } = {};
    try {
      note = JSON.parse((await fs.readText(noteOf(dir))) ?? '{}');
    } catch {
      /* no note that can be read: counted from the files below */
    }
    let bytes = typeof note.bytes === 'number' ? note.bytes : 0;
    if (!bytes) for (const f of await fs.listDir(dir)) bytes += (await fs.size(`${dir}/${f}`)) ?? 0;
    if (!bytes) {
      await fs.removeDir(dir);
      continue;
    }
    set(id, { status: 'ready', progress: 1, version: typeof note.version === 'string' ? note.version : 'unknown', bytes });
  }
}

/**
 * Downloads a region, or its newer map: only ever called from the hiker's own tap. The new
 * files go to a folder beside the old one and take its place only when all four are whole.
 * For the swap itself the old copy is set aside, not deleted, and goes back if the new one
 * cannot take its place: a failure at any point leaves whatever was there before, still served.
 *
 * 'sheet': Premium's limit does not allow it, and nothing was downloaded or changed. Else 'tried': the
 * region's state says how it went.
 */
export async function downloadRegionPack(regionId: string): Promise<'tried' | 'sheet'> {
  if (!fs || busy.has(regionId) || !regionOf(regionId)) return 'tried';
  busy.add(regionId);
  const wasPaused = isPaused(regionId);
  let whole = false;
  try {
    if ((await askMayDownload(regionId)) === 'sheet') return 'sheet';
    whole = await fetchRegion(regionId, fs);
  } finally {
    busy.delete(regionId);
    // Paused, or no longer, while this ran. Downloaded though paused (Premium is back, and a recording keeps
    // that from being acted on), it stays in use.
    if (isPaused(regionId) !== wasPaused) followPause(regionId);
  }
  if (whole) await downloadedRegion(regionId);
  return 'tried';
}

/** The download itself. True when the new map is whole and in use. */
async function fetchRegion(regionId: string, fs: PackFs): Promise<boolean> {
  const before = current[regionId];
  const had = before?.version ? { version: before.version, bytes: before.bytes } : {};
  const dir = dirOf(regionId);
  const fresh = `${dir}.new`;
  try {
    set(regionId, { status: 'downloading', progress: 0, ...had });
    // A copy an earlier try left set aside goes back first, or this try would delete it
    // before it had a new one in place.
    await settle(regionId).catch(() => {});
    await refreshManifest();
    const region = regionOf(regionId);
    if (!region) throw new Error('This region is no longer offered');
    await fs.removeDir(fresh);
    let done = 0;
    for (const f of region.files) {
      const path = fileOf(fresh, f.name);
      await fs.download(tileDownloadUrl(f, regionId), path, (p) =>
        set(regionId, {
          status: 'downloading',
          progress: Math.max(0, Math.min(1, (done + Math.max(0, Math.min(1, p)) * f.bytes) / region.bytes)),
          ...had
        })
      );
      const got = await fs.size(path);
      if (got !== f.bytes) throw new Error(`The ${f.name} file came through incomplete (${got ?? 0} of ${f.bytes} bytes)`);
      done += f.bytes;
    }
    await fs.writeText(noteOf(fresh), JSON.stringify({ version: region.version, bytes: region.bytes, terrain: terrainOf(region) }));
    // The swap. The map lets go of the old copy, which waits aside until the new one is in
    // place and reads back whole; only then is it deleted.
    const aside = asideOf(dir);
    const hadWhole = (await fs.readText(noteOf(dir))) !== null;
    for (const f of region.files) unregisterIfServed(regionId, f.name, before);
    await fs.removeDir(aside);
    if (hadWhole) await fs.moveDir(dir, aside);
    else await fs.removeDir(dir);
    let found: Awaited<ReturnType<typeof onPhone>>;
    try {
      await fs.moveDir(fresh, dir);
      found = await onPhone(regionId, region);
      if (!found) throw new Error('The downloaded map could not be read back');
    } catch (e) {
      if (hadWhole) {
        // If it cannot go back now it waits aside, whole, for the next try or the next start.
        await fs.removeDir(dir).catch(() => {});
        await fs.moveDir(aside, dir).catch(() => {});
      }
      throw e;
    }
    serve(regionId, region, found);
    set(regionId, withUpdate(regionId, { status: 'ready', progress: 1, version: found.version, bytes: found.bytes }));
    await fs.removeDir(aside).catch(() => {});
    return true;
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await fs.removeDir(fresh).catch(() => {});
    // A failure leaves in use whatever whole copy is on the phone; a first download leaves nothing.
    const old = await oldCopy(regionId).catch(() => null);
    if (old) {
      // Served again whether or not the swap had let go of it: registering twice is harmless.
      serve(regionId, old.region, old.found);
      set(regionId, withUpdate(regionId, { status: 'ready', progress: 1, version: old.found.version, bytes: old.found.bytes, error }));
    } else {
      set(regionId, { status: 'error', progress: 0, error });
    }
    return false;
  }
}

function unregisterIfServed(regionId: string, name: string, before: RegionPackState | undefined): void {
  if (before?.version) unregisterArchive(tileFileUrl(name, regionId));
}

/** The copy that was on the phone before an update, if it is whole. */
async function oldCopy(regionId: string) {
  const region = regionOf(regionId) ?? bundled.regions.find((r) => r.id === regionId);
  const found = region ? await onPhone(regionId, region) : null;
  return region && found ? { region, found } : null;
}

export async function deleteRegionPack(regionId: string): Promise<void> {
  if (!fs || busy.has(regionId)) return;
  const region = regionOf(regionId) ?? bundled.regions.find((r) => r.id === regionId);
  for (const f of region?.files ?? []) unregisterArchive(tileFileUrl(f.name, regionId));
  await fs.removeDir(dirOf(regionId));
  await fs.removeDir(`${dirOf(regionId)}.new`);
  await fs.removeDir(asideOf(dirOf(regionId)));
  set(regionId, { status: 'absent', progress: 0 });
  deletedRegion(regionId);
}
