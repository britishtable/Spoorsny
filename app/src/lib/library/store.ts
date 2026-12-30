import { derived, type Readable } from 'svelte/store';
import { hikes, visibleHikes } from '$lib/journal/store';
import { loadTracks, savedTracks, setTrackVisible, type SavedTrack } from '$lib/tracks/store';
import { library, type OwnHike } from './rule';

/**
 * Hikes and routes to follow, as the pages and the map read them, and the actions that put their lines
 * on the map and take them off.
 */

interface Own { hikes: OwnHike[]; routes: SavedTrack[]; unread: number; lines: Map<string, { kind: 'hike' | 'route'; track: SavedTrack }> }

/**
 * The rule, run once for each change; all below reads this. As in adoption, every hike is looked at,
 * deleted ones and another account's too, for the lines they own; only the viewer's are given out.
 * Unlike there, an account's tracks count when signed out, as its hikes and tracks stay in use then.
 *
 * `hikes` comes after `visibleHikes`, which is made from it: the other way round, one change of the
 * hikes could run this twice.
 */
const own: Readable<Own> = derived([visibleHikes, savedTracks, hikes], ([$visible, $tracks, $hikes]) => {
  const { hikes: all, routes, unread } = library([...$hikes.values()], $tracks);
  const mine = new Set($visible.map((h) => h.id));
  const listed = all.filter(({ hike }) => mine.has(hike.id));
  const lines: Own['lines'] = new Map(routes.map((track) => [track.id, { kind: 'route', track }]));
  for (const { line } of listed) if (line) lines.set(line.id, { kind: 'hike', track: line });
  return { hikes: listed, routes, unread, lines };
});

/** `own` as it is now, for what cannot wait or is asked often. Followed before the stores below, so whoever they tell finds it up to date. */
let current: Own;
own.subscribe((o) => { current = o; });

/** The viewer's live hikes, each with the line it owns, newest first. */
export const ownHikes: Readable<OwnHike[]> = derived(own, ($o) => $o.hikes);
/** Imported tracks no hike owns. */
export const ownRoutes: Readable<SavedTrack[]> = derived(own, ($o) => $o.routes);
/** How many recordings cannot be read as a walk, and so are in neither list. */
export const unreadRecordings: Readable<number> = derived(own, ($o) => $o.unread);

/**
 * What a track is to the viewer; null for one in neither list. Reads what is known now: to hear of
 * changes, follow `ownHikes` and `ownRoutes`, not the tracks, which can tell of a change before this knows it.
 */
export const kindOfLine = (id: string): 'hike' | 'route' | null => current.lines.get(id)?.kind ?? null;

/** Writes those of `ids` that are a hike's line or a route and are not so already. */
async function put(ids: Iterable<string>, on: boolean, may: (t: SavedTrack) => boolean = () => true): Promise<void> {
  const changing = [...new Set(ids)].filter((id) => {
    const track = current.lines.get(id)?.track;
    return track !== undefined && track.visible !== on && may(track);
  });
  await Promise.all(changing.map((id) => setTrackVisible(id, on)));
}

/** Puts one line on the map, or takes it off. */
export async function setOnMap(lineId: string, on: boolean): Promise<void> {
  await loadTracks();
  await put([lineId], on);
}

/** Turns these on and leaves the others as they are. One whose points have not downloaded has nothing to draw, and is skipped. */
export async function showOnMap(lineIds: string[]): Promise<void> {
  await loadTracks();
  await put(lineIds, true, (t) => !t.needsFile);
}

/** Takes every hike's line and every route off the map. */
export async function hideAll(): Promise<void> {
  await loadTracks();
  await put(current.lines.keys(), false);
}
