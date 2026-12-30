import { derived, type Readable } from 'svelte/store';
import { hikes, viewer, visibleHikes, walkedHikes } from '$lib/journal/store';
import { layerVisibility } from '$lib/map/layer-groups';
import { loadTracks, savedTracks, setTrackVisible, trackLocked, type SavedTrack } from '$lib/tracks/store';
import { library, type OwnHike } from './rule';

/**
 * Hikes and routes to follow, as the pages and the map read them, and the actions that put their lines
 * on the map and take them off.
 */

type Kind = 'hike' | 'route';
interface Own {
  hikes: OwnHike[];
  routes: SavedTrack[];
  unread: number;
  /** Recordings that are walks and have no hike yet. */
  waiting: SavedTrack[];
  /** Every live track of the viewer's, in a list or not. */
  tracks: SavedTrack[];
  kinds: ReadonlyMap<string, Kind>;
}

/**
 * The rule, run once for each change; all below reads this. As in adoption, every hike is looked at,
 * deleted ones and another account's too, for the lines they own; only the viewer's are given out.
 * Unlike there, an account's tracks count when signed out, as its hikes and tracks stay in use then.
 *
 * `hikes` comes after `visibleHikes`, which is made from it: the other way round, one change of the
 * hikes could run this twice.
 */
const own: Readable<Own> = derived([visibleHikes, savedTracks, hikes], ([$visible, $tracks, $hikes]) => {
  const { hikes: all, routes, unread, adopt, pair } = library([...$hikes.values()], $tracks);
  const mine = new Set($visible.map((h) => h.id));
  const listed = all.filter(({ hike }) => mine.has(hike.id));
  const toFollow = new Set(routes);
  const kinds = new Map($tracks.map((t): [string, Kind] => [t.id, toFollow.has(t) ? 'route' : 'hike']));
  const without = new Set([...adopt, ...pair].map((a) => a.trackId));
  const waiting = $tracks.filter((t) => without.has(t.id));
  return { hikes: listed, routes, unread, waiting, tracks: $tracks, kinds };
});

/** `own` as it is now, for what cannot wait or is asked often. Followed before the stores below, so whoever they tell finds it up to date. */
let current: Own;
own.subscribe((o) => { current = o; });

/** The viewer's live hikes, each with the line it owns, newest first. */
export const ownHikes: Readable<OwnHike[]> = derived(own, ($o) => $o.hikes);
/** Of those, the walks done, as the Hikes list and its count have them: not one under way, nor one planned for a day ahead. */
export const walkedOwnHikes: Readable<OwnHike[]> = derived([ownHikes, walkedHikes], ([$own, $walked]) => {
  const walked = new Set($walked.map((h) => h.id));
  return $own.filter(({ hike }) => walked.has(hike.id));
});
/** Imported tracks no hike owns, and recordings whose hike was deleted. */
export const ownRoutes: Readable<SavedTrack[]> = derived(own, ($o) => $o.routes);
/** How many recordings cannot be read as a walk, and so are in neither list. */
export const unreadRecordings: Readable<number> = derived(own, ($o) => $o.unread);
/** How many recordings are still to become hikes (adopt.ts), and so are in neither list yet. */
export const waitingRecordings: Readable<number> = derived(own, ($o) => $o.waiting.length);
/** Of those, the ones of an account the viewer is signed out of: they wait until it is signed in. */
export const recordingsToSignInFor: Readable<number> = derived([own, viewer], ([$o, $v]) => $o.waiting.filter((t) => trackLocked(t, $v)).length);

/**
 * What each of the viewer's tracks is, by its id. Tells of every change that could alter what `kindOfLine`
 * says: follow this to know when to ask again, not the tracks, which can tell of a change before it is known here.
 */
export const lineKinds: Readable<ReadonlyMap<string, Kind>> = derived(own, ($o) => $o.kinds);

/**
 * What a track is, as known now; null when it is not a live track of the viewer's. A recording still
 * without a hike is a hike's all the same: it is a walk, and about to be given one.
 */
export const kindOfLine = (id: string): Kind | null => current.kinds.get(id) ?? null;

/** The lines the lists show: those the hiker can put on the map. */
const listedLines = (): SavedTrack[] => [...current.hikes.flatMap(({ line }) => line ?? []), ...current.routes];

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
  await put(listedLines().filter((t) => t.id === lineId), on);
}

/** Turns these on and leaves the others as they are. One whose points have not downloaded has nothing to draw, and is skipped. */
export async function showOnMap(lineIds: string[]): Promise<void> {
  await loadTracks();
  const asked = new Set(lineIds);
  await put(listedLines().filter((t) => asked.has(t.id) && !t.needsFile), true);
}

/** Takes every line of the viewer's off the map: a recording still without a hike too, as nothing is to be left. */
export async function hideAll(): Promise<void> {
  await loadTracks();
  await put(current.tracks, false);
}
