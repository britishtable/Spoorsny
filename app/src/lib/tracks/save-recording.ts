import { get } from 'svelte/store';
import { clearTrack, flushTrack, trackState, waypoints } from '$lib/track/recorder';
import { hasLine, type TrackPoint } from '$lib/track/track';
import { adoptHike, hikes, isLocked, logHike, updateHike, viewer } from '$lib/journal/store';
import { saDate } from '$lib/journal/sa-date';
import type { Visibility } from '$lib/data/types';
import { adoptWhenSignedOut } from '$lib/library/adopt';
import { adoptionOf } from '$lib/library/rule';
import { markBeingSaved } from './being-saved';
import * as store from './store';

/** "Hike 17 Dec 2026": the day the recording began. */
export function defaultTrackName(points: TrackPoint[]): string {
  const day = new Date(points[0]?.at ?? Date.now());
  return `Hike ${day.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

async function mapHeights(track: store.SavedTrack): Promise<void> {
  try {
    const [{ trackRegion }, { terrainReader }] = await Promise.all([import('./layer'), import('./terrain-reader')]);
    const region = trackRegion(track);
    if (region) await store.giveHeights(track.id, terrainReader(region));
  } catch { /* no terrain to read now: the hike's page asks again */ }
}

/** What the hiker is told then, wherever they saved it. */
export const HIKE_LATER = "What you recorded is kept, but its hike couldn't be saved yet. It will show in Hikes later, for only you to see.";

/** The track was filed but its hike could not be saved: adoption (library/adopt.ts) gives it one later, that only the hiker sees. */
export class HikeNotSavedError extends Error {
  constructor(readonly trackId: string, cause: unknown) {
    super(HIKE_LATER, { cause });
    this.name = 'HikeNotSavedError';
  }
}

export interface SaveRecordingInput {
  name: string;
  /** The route being followed, if any. */
  routeId: string | null;
  /** Left out when no hike form was filled in: the hike is then the one adoption would make, that only the hiker sees. */
  visibility?: Visibility;
  /** Left out when the hiker did not change it: as the hike in progress has it, and off for a new one. */
  hideEnds?: boolean;
  /** The hiker turned hiding the ends off. */
  showEndsChosen?: true;
  /** Its map comes before its photos for others; left out when it was not asked. */
  routeFirst?: boolean;
  /** The hike in progress (Start hike), if any: the track is that hike's, and finishes it. */
  activeHikeId?: string | null;
  /** When that hike ended (ms), if it may be after the last point: the recording was paused then. */
  endedAt?: number;
}

/**
 * Files the finished recording, with the spots marked while it ran, and saves the hike walked on it (or, with
 * a hike in progress, gives it the track and finishes it): titled with the name given, dated by its first
 * point, timed by its points. The recorder is emptied once the track is filed; if filing fails it is left as it was.
 */
export async function saveRecording(input: SaveRecordingInput): Promise<{ trackId: string; hikeId: string }> {
  const id = crypto.randomUUID();
  const saved = markBeingSaved(id);
  try {
    return await save(input, id);
  } catch (err) {
    saved();
    // Signed in, the next sync sees to it. Signed out, there is none: tried once more now, and then when the app starts.
    if (err instanceof HikeNotSavedError) void adoptWhenSignedOut().catch(() => {});
    throw err;
  } finally {
    saved();
  }
}

async function save(input: SaveRecordingInput, id: string): Promise<{ trackId: string; hikeId: string }> {
  await flushTrack();
  const points = get(trackState).points;
  if (!hasLine(points)) throw new Error('nothing recorded');
  const from = points[0].at;
  const to = points[points.length - 1].at;
  const marks = get(waypoints).filter((w) => w.at >= from && w.at <= to);
  const name = input.name.trim() || defaultTrackName(points);
  const [track] = await store.addTracks([store.fromRecording(points, marks, name)], 'recorded', [id]);
  // The track is filed: a hike that fails to save can be made from it later, the recording cannot.
  await clearTrack();
  // The phone's GPS heights wander by tens of metres: the map's, where it can be read now (tried
  // again when the hike is opened).
  void mapHeights(track);
  const lead = input.routeFirst === undefined ? {} : { routeFirst: input.routeFirst };
  const ends = {
    ...(input.hideEnds === undefined ? {} : { hideEnds: input.hideEnds }), ...(input.showEndsChosen ? { showEndsChosen: true as const } : {})
  };
  try {
    // Under the track's own id, as adoption makes it: a later run, here or on another device, finds it made.
    if (input.visibility === undefined) return { trackId: track.id, hikeId: (await adoptHike(adoptionOf(track))).id };
    const active = input.activeHikeId ? get(hikes).get(input.activeHikeId) : undefined;
    if (active && !active.deleted && active.finishedAt === null && !isLocked(active, get(viewer))) {
      // Never finished before it began: the recording may have started first.
      const end = Math.max(to, input.endedAt ?? to, active.startedAt === null ? to : Date.parse(active.startedAt));
      await updateHike(active.id, {
        finishedAt: new Date(end).toISOString(), trackId: track.id, visibility: input.visibility, ...ends, ...lead,
        ...(active.routeId === null && !active.title.trim() ? { title: name } : {})
      });
      return { trackId: track.id, hikeId: active.id };
    }
    const hike = await logHike({
      routeId: input.routeId, title: name, trackId: track.id, notes: '',
      date: saDate(from), startedAt: new Date(from).toISOString(), finishedAt: new Date(to).toISOString(),
      visibility: input.visibility, hideEnds: input.hideEnds, ...lead
    });
    return { trackId: track.id, hikeId: hike.id };
  } catch (err) {
    throw new HikeNotSavedError(track.id, err);
  }
}
