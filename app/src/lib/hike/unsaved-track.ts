/**
 * What the hiker recorded themselves and has not saved, as a hike is about to start. The recorder holds
 * one track, and a hike's line is its own: carried on, two walks would be one, and where the first of
 * them ended (home, it may be) would be shown in the middle of a hike's line.
 */
import { derived, get, type Readable } from 'svelte/store';
import { activeHike, hydrate, journalLoaded } from '../journal/store';
import { NATIVE } from '../native/flag';
import { clearTrack, startTrack, stopTrack, trackReady, trackState } from '../track/recorder';
import { hasLine, trackSummary } from '../track/track';
import { HikeNotSavedError, saveRecording, type SaveRecordingInput } from '../tracks/save-recording';
import { fromBefore, hikeOnRecorder } from './recording';

/** The hiker's own track on the recorder, or null. One with no line in it is nothing to keep. */
export const unsavedTrack: Readable<{ figures: string; running: boolean } | null> = derived(
  [trackState, hikeOnRecorder],
  ([$track, $hike]) => ($hike === null && hasLine($track.points) ? { figures: trackSummary($track.points), running: $track.recording } : null)
);

/** A hike cannot record yet: the hiker's own track is on the recorder. Nothing has been started. */
export class UnsavedTrackError extends Error {
  constructor() {
    super('Save or clear the recording on the map first.');
    this.name = 'UnsavedTrackError';
  }
}

/** An empty recorder for a hike about to start, or UnsavedTrackError; TrackNotReadError when it can't be known. With a hike under way it does nothing: that start is refused. */
export async function emptyRecorder(): Promise<void> {
  if (!NATIVE) return;
  if (!get(journalLoaded)) await hydrate();
  if (get(activeHike)) return;
  await trackReady();
  if (get(unsavedTrack)) throw new UnsavedTrackError();
  if (get(trackState).recording) await stopTrack();
  // Stopping can bring in points the phone had kept back.
  if (get(unsavedTrack)) throw new UnsavedTrackError();
  if (get(trackState).points.length) await clearTrack();
}

/** Stops it if it is running and saves it as a hike only the hiker sees. Not filed, it is left as it was. */
export async function saveUnsavedTrack(): Promise<void> {
  const { recording } = get(trackState);
  if (recording) await stopTrack();
  try {
    await saveRecording({ name: '', routeId: null });
  } catch (e) {
    if (e instanceof HikeNotSavedError) {
      // Filed, and off the recorder: it is given its hike later (library/adopt.ts), and this one can start.
      console.warn('track: filed, hike not saved', e);
      return;
    }
    if (recording) await startTrack().catch((err) => console.warn('track: recording', err));
    throw e;
  }
}

export async function clearUnsavedTrack(): Promise<void> {
  if (get(trackState).recording) await stopTrack();
  await clearTrack();
}

/** A hike is under way, and what is on the recorder was begun before it: it may have been started without recording, or on the website. */
export const olderTrack: Readable<boolean> = derived(
  [activeHike, trackState], ([$active, $track]) => $active !== null && fromBefore($active, $track.points)
);

/**
 * Saves the track as the map's own button does. During a hike, one recorded since it began is that hike's,
 * and ends it; one begun before the hike is not, so it is a hike of its own, and the hike
 * under way goes on.
 */
export function saveFromMap(choice: Omit<SaveRecordingInput, 'routeId' | 'activeHikeId'>): ReturnType<typeof saveRecording> {
  const hike = get(olderTrack) ? null : get(activeHike);
  return saveRecording({ ...choice, routeId: hike?.routeId ?? null, activeHikeId: hike?.id ?? null });
}

/**
 * Whether the record button may start, or carry on, now. Not over a track from before the hike under way:
 * false, for that to be saved or cleared first. Points of it that make no line are cleared here.
 */
export async function readyToRecord(): Promise<boolean> {
  if (!get(journalLoaded)) await hydrate();
  await trackReady();
  if (!get(olderTrack)) return true;
  if (get(unsavedTrack)) return false;
  await clearTrack();
  return true;
}
