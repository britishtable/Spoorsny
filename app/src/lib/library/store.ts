import { derived, type Readable } from 'svelte/store';
import type { Hike } from '$lib/data/types';
import { visibleHikes, walkedHikes } from '$lib/journal/store';
import { layerVisibility } from '$lib/map/layer-groups';
import { loadTracks, savedTracks, setTrackVisible, type SavedTrack } from '$lib/tracks/store';
import { ownRouteRecords } from './routes';
import { newestFirst } from './rule';

/**
 * Hikes and routes to follow, as the pages and the map read them, and the actions that put their lines
 * on the map and take them off.
 */

type Kind = 'hike' | 'route';
/** A hike, and its line as it is drawn and measured: null for one with none, and until the lines have been read. */
export interface OwnHike { hike: Hike; line: SavedTrack | null }

/** The viewer's live hikes, each with its line, newest first. */
export const ownHikes: Readable<OwnHike[]> = derived([visibleHikes, savedTracks], ([$visible, $tracks]) => {
  const lines = new Map($tracks.map((t) => [t.id, t]));
  return [...$visible].sort(newestFirst).map((hike) => ({ hike, line: (hike.line && lines.get(hike.line.fileId)) ?? null }));
});
/** Of those, the walks done, as the Hikes list and its count have them: not one under way, nor one planned for a day ahead. */
export const walkedOwnHikes: Readable<OwnHike[]> = derived([ownHikes, walkedHikes], ([$own, $walked]) => {
  const walked = new Set($walked);
  return $own.filter(({ hike }) => walked.has(hike));
});
/** The viewer's routes to follow, each as its line is drawn and measured. */
export const ownRoutes: Readable<SavedTrack[]> = derived([savedTracks, ownRouteRecords], ([$tracks, $routes]) => {
  const routes = new Set($routes.filter((r) => !r.deleted).map((r) => r.id));
  return $tracks.filter((t) => routes.has(t.id));
});

interface Known { lines: SavedTrack[]; kinds: ReadonlyMap<string, Kind> }
const known: Readable<Known> = derived([savedTracks, ownHikes], ([$tracks, $own]) => {
  const walked = new Set($own.map(({ hike }) => hike.line?.fileId));
  return { lines: $tracks, kinds: new Map($tracks.map((t): [string, Kind] => [t.id, walked.has(t.id) ? 'hike' : 'route'])) };
});
/** As it is now, for what cannot wait or is asked often. */
let current: Known;
known.subscribe((k) => { current = k; });

/**
 * What each of the viewer's lines is, by its id. Tells of every change that could alter what `kindOfLine`
 * says: follow this to know when to ask again, not the lines, which can tell of a change before it is known here.
 */
export const lineKinds: Readable<ReadonlyMap<string, Kind>> = derived(known, ($k) => $k.kinds);

/** Whose a line is, a hike's or a route's, as known now; null when it is no live line of the viewer's. */
export const kindOfLine = (id: string): Kind | null => current.kinds.get(id) ?? null;

/**
 * Writes those of `tracks` that are not so already. One shown is to be seen: the map's own switch for all
 * of them, in Layers, goes back on if it was off.
 */
async function put(tracks: SavedTrack[], on: boolean): Promise<void> {
  await Promise.all(tracks.filter((t) => t.visible !== on).map((t) => setTrackVisible(t.id, on)));
  if (on && tracks.length) layerVisibility.update((v) => (v.myTracks ? v : { ...v, myTracks: true }));
}

/** Puts one line on the map, or takes it off. */
export async function setOnMap(lineId: string, on: boolean): Promise<void> {
  await loadTracks();
  await put(current.lines.filter((t) => t.id === lineId), on);
}

/** Turns these on and leaves the others as they are. One whose points have not downloaded has nothing to draw, and is skipped. */
export async function showOnMap(lineIds: string[]): Promise<void> {
  await loadTracks();
  const asked = new Set(lineIds);
  await put(current.lines.filter((t) => asked.has(t.id) && !t.needsFile), true);
}

/** Takes every line of the viewer's off the map. */
export async function hideAll(): Promise<void> {
  await loadTracks();
  await put(current.lines, false);
}
