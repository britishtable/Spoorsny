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
import { saveRecording } from '../tracks/save-recording';
import { hikeOnRecorder } from './recording';

/** The hiker's own track on the recorder, or null. One with no line in it is nothing to keep. */
export const unsavedTrack: Readable<{ figures: string; running: boolean } | null> = derived(
  [trackState, hikeOnRecorder],
  ([$track, $hike]) => ($hike === null && hasLine($track.points) ? { figures: trackSummary($track.points), running: $track.recording } : null)
);

/** A hike cannot record yet: the hiker's own track is on the recorder. Nothing has been started. */
export class UnsavedTrackError extends Error {
  constructor() {
    super('Save or clear the track on the map first.');
    this.name = 'UnsavedTrackError';
  }
}

/** An empty recorder for a hike about to start, or UnsavedTrackError. With a hike under way it does nothing: that start is refused. */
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

/** Stops it if it is running and files it in My tracks, as a track alone. Not filed, it is left as it was. */
export async function saveUnsavedTrack(): Promise<void> {
  const { recording } = get(trackState);
  if (recording) await stopTrack();
  try {
    await saveRecording({ name: '', asHike: false, routeId: null, visibility: 'PRIVATE', hideEnds: true });
  } catch (e) {
    if (recording) await startTrack().catch((err) => console.warn('track: recording', err));
    throw e;
  }
}

export async function clearUnsavedTrack(): Promise<void> {
  if (get(trackState).recording) await stopTrack();
  await clearTrack();
}
