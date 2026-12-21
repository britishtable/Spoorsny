import { get } from 'svelte/store';
import { clearTrack, flushTrack, trackState, waypoints } from '$lib/track/recorder';
import type { TrackPoint } from '$lib/track/track';
import { logHike } from '$lib/journal/store';
import type { Visibility } from '$lib/data/types';
import * as store from './store';

/** "Track 17 Dec 2026": the day the recording began. */
export function defaultTrackName(points: TrackPoint[]): string {
  const day = new Date(points[0]?.at ?? Date.now());
  return `Track ${day.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
}

/** The day of an instant in South Africa, as YYYY-MM-DD: a hike is dated where it was walked. */
export function saDate(ms: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg', year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date(ms));
}

/** The track was filed but its hike could not be saved: it can be added from My tracks. */
export class HikeNotSavedError extends Error {
  constructor(readonly trackId: string, cause: unknown) {
    super("The track is in My tracks, but the hike couldn't be saved. Add it from there.", { cause });
    this.name = 'HikeNotSavedError';
  }
}

export interface SaveRecordingInput {
  name: string;
  /** Also log a hike walked on the new track. */
  asHike: boolean;
  /** The route being followed, if any. */
  routeId: string | null;
  visibility: Visibility;
  hideEnds: boolean;
}

/**
 * Files the finished recording in My tracks, with the spots marked while it ran, and, asked to,
 * logs a hike walked on it: titled with the track's name, dated by its first point, timed by its
 * points. The recorder is emptied once the track is filed; if filing fails it is left as it was.
 */
export async function saveRecording(input: SaveRecordingInput): Promise<{ trackId: string; hikeId: string | null }> {
  await flushTrack();
  const points = get(trackState).points;
  if (points.length < 2) throw new Error('nothing recorded');
  const from = points[0].at;
  const to = points[points.length - 1].at;
  const marks = get(waypoints).filter((w) => w.at >= from && w.at <= to);
  const name = input.name.trim() || defaultTrackName(points);
  const [track] = await store.addTracks([store.fromRecording(points, marks, name)], 'recorded');
  // The track is filed: a hike that fails to save can be added from My tracks, the recording cannot.
  await clearTrack();
  if (!input.asHike) return { trackId: track.id, hikeId: null };
  try {
    const hike = await logHike({
      routeId: input.routeId, title: name, trackId: track.id, notes: '',
      date: saDate(from), startedAt: new Date(from).toISOString(), finishedAt: new Date(to).toISOString(),
      visibility: input.visibility, hideEnds: input.hideEnds
    });
    return { trackId: track.id, hikeId: hike.id };
  } catch (err) {
    throw new HikeNotSavedError(track.id, err);
  }
}
