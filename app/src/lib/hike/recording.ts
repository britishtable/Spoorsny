/**
 * Which hike switched the recorder on, so that finishing it, however that is done, switches it
 * off again. A recording the hiker started themselves belongs to no hike.
 */
import { get } from 'svelte/store';
import { newHikeVisibility } from '../journal/store';
import { flushTrack, startTrack, stopTrack, trackState } from '../track/recorder';
import { HikeNotSavedError, saveRecording } from '../tracks/save-recording';

export const RECORDING_KEY = 'ks-hike-recording';

export function recordingOwner(): string | null {
  try {
    return globalThis.localStorage?.getItem(RECORDING_KEY) ?? null;
  } catch {
    return null;
  }
}

/** Call once the recorder has started. */
export function claimRecording(hikeId: string): void {
  try {
    globalThis.localStorage?.setItem(RECORDING_KEY, hikeId);
  } catch {
    // Full or blocked: the hiker stops this recording from its own button.
  }
}

/** Stops the recorder if this hike started it. */
export async function releaseRecording(hikeId: string): Promise<void> {
  if (recordingOwner() !== hikeId) return;
  try {
    await stopTrack();
  } catch (e) {
    console.warn('hike: recording', e);
  }
  try {
    globalThis.localStorage?.removeItem(RECORDING_KEY);
  } catch {
    /* blocked: nothing was saved */
  }
}

/**
 * Files the recording this hike started in My tracks, as Save does from the recorder's own button:
 * with `open` (the hike is still under way in the journal) as the hike's track, which finishes the
 * hike; otherwise as a track alone. The recorder is emptied, so the next hike starts afresh. A
 * recording with nothing in it is left for releaseRecording to stop.
 *
 * Throws when the track could not be filed: the points stay, and the recorder runs on, as the hike
 * does. A track filed whose hike could not be saved is not thrown: finishing the hike tries again.
 */
export async function fileRecording(hikeId: string, open: { routeId: string | null } | null): Promise<void> {
  if (recordingOwner() !== hikeId) return;
  await flushTrack();
  if (get(trackState).points.length < 2) return;
  await stopTrack();
  try {
    await saveRecording({
      name: '',
      asHike: open !== null,
      routeId: open?.routeId ?? null,
      visibility: get(newHikeVisibility),
      // Where a walk starts and ends is kept back unless the hiker shows it from My tracks.
      hideEnds: true,
      activeHikeId: open ? hikeId : null
    });
  } catch (e) {
    if (e instanceof HikeNotSavedError) {
      console.warn('hike: recording filed, hike not saved', e);
      return;
    }
    // Not filed: the hike is still running, so is its recording.
    await startTrack().catch((err) => console.warn('hike: recording', err));
    throw e;
  }
}
