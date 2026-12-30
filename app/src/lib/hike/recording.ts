/**
 * Which hike the recording is for, so that finishing it, however that is done, switches the recorder
 * off again. A recording begun with no hike under way belongs to none.
 */
import { derived, get, writable, type Readable } from 'svelte/store';
import type { Hike, Visibility } from '../data/types';
import { journalLoaded, visibleHikes } from '../journal/store';
import { clearTrack, flushTrack, startTrack, stopTrack, trackReady, trackState, type TrackState } from '../track/recorder';
import { hasLine } from '../track/track';
import { HikeNotSavedError, saveRecording } from '../tracks/save-recording';

export const RECORDING_KEY = 'ks-hike-recording';

export function recordingOwner(): string | null {
  try {
    return globalThis.localStorage?.getItem(RECORDING_KEY) ?? null;
  } catch {
    return null;
  }
}

const owner = writable<string | null>(recordingOwner());

/**
 * The hike under way whose recording is on the recorder, or null. Such a recording is paused and resumed;
 * it is saved by ending the hike and thrown away by discarding it. Null too when the hike is over, gone or
 * another account's: nothing here could end it, so its line is the hiker's to save or clear.
 */
export const hikeOnRecorder: Readable<string | null> = derived([owner, visibleHikes, journalLoaded], ([$owner, $hikes, $loaded]) =>
  $owner !== null && (!$loaded || $hikes.some((h) => h.id === $owner && h.startedAt !== null && h.finishedAt === null)) ? $owner : null
);

/** The hike under way has a recording, and it is paused. */
export const recordingPaused: Readable<boolean> = derived(
  [hikeOnRecorder, trackState], ([$hike, $track]) => $hike !== null && !$track.recording && $track.ready !== false
);

/** Call once the recorder has started, or has failed to: the hike's recording is then paused. */
export function claimRecording(hikeId: string): void {
  try {
    globalThis.localStorage?.setItem(RECORDING_KEY, hikeId);
  } catch {
    // Full or blocked: the hiker stops this recording from its own button.
  }
  owner.set(recordingOwner());
}

/** Waits until what is on the recorder is known; false when it cannot be. */
async function recorderRead(): Promise<boolean> {
  try {
    await trackReady();
    return true;
  } catch (e) {
    console.warn('hike: recording', e);
    return false;
  }
}

/** Stops the recorder if it is recording this hike, and empties it of points that make no line. */
export async function releaseRecording(hikeId: string): Promise<void> {
  if (recordingOwner() !== hikeId) return;
  // Not read yet, a recorder with a line in it looks empty: it is emptied only once it is known to be.
  const read = await recorderRead();
  if (recordingOwner() !== hikeId) return;
  try {
    await stopTrack();
    if (read && !hasLine(get(trackState).points)) await clearTrack();
  } catch (e) {
    console.warn('hike: recording', e);
  }
  try {
    globalThis.localStorage?.removeItem(RECORDING_KEY);
  } catch {
    /* blocked: nothing was saved */
  }
  owner.set(recordingOwner());
}

/** The phone's first fix may be a moment older than the hike it was started for: this much older is still the hike's. */
export const FIRST_FIX_MS = 60_000;

/** Whether a track was begun before the hike: then it is not the hike's, or not only the hike's. */
export function fromBefore(hike: Pick<Hike, 'startedAt'>, points: { at: number }[]): boolean {
  return points.length > 0 && !(points[0].at >= Date.parse(hike.startedAt ?? '') - FIRST_FIX_MS);
}

/**
 * What is on the recorder, for a hike under way: 'own', all recorded for this hike; 'other', a recording
 * that is not this hike's, or one with points from before the hike; or 'none'.
 */
export function recordingOf(hike: Pick<Hike, 'id' | 'startedAt'>): 'own' | 'other' | 'none' {
  const { points } = get(trackState);
  if (!points.length) return 'none';
  return recordingOwner() === hike.id && !fromBefore(hike, points) ? 'own' : 'other';
}

/**
 * Whether ending a hike under way leaves it with no line, and what then becomes of the recorder's: 'nothing' is
 * there, one that is not this hike's is 'kept' on the recorder, or this hike's is saved as a hike 'apart', as this
 * one ended before now (`earlier`) or is an account's that is signed out (`locked`). Null when it has its line, or that is not known yet.
 */
export function withoutLine(hike: Pick<Hike, 'id' | 'trackId'>, track: TrackState, { earlier, locked }: { earlier: boolean; locked: boolean }): 'nothing' | 'kept' | 'apart' | null {
  if (hike.trackId !== null || track.ready === false) return null;
  const line = hasLine(track.points);
  if (recordingOwner() === hike.id) return !line ? 'nothing' : earlier || locked ? 'apart' : null;
  return line || track.recording ? 'kept' : 'nothing';
}

/** Stops the recording of a discarded hike, and throws away its line. Any other recording is left as it is. */
export async function discardRecording(hike: Pick<Hike, 'id' | 'startedAt'>): Promise<void> {
  if (recordingOwner() === hike.id) await recorderRead();
  const own = recordingOf(hike) === 'own';
  await releaseRecording(hike.id);
  if (own) await clearTrack();
}

/**
 * Saves this hike's recording, as Save does from the recorder's own button: with `open` (the hike is
 * still under way in the journal) as the hike's track, which finishes the hike; otherwise as a hike of its
 * own that only the hiker sees, since the line may run on past where this one ended. The recorder is emptied, so the next hike starts afresh. A
 * recording with no line in it is left for releaseRecording to stop.
 *
 * Throws when the track could not be filed: the points stay, and the recorder runs on (or stays paused),
 * as the hike does. A track filed whose hike could not be saved is not thrown, as finishing the hike goes on: it is
 * answered with true, for the hiker to be told.
 */
export async function fileRecording(hikeId: string, open: { routeId: string | null; visibility: Visibility; routeFirst?: boolean; hideEnds?: boolean; showEndsChosen?: true } | null): Promise<boolean> {
  if (recordingOwner() !== hikeId) return false;
  await flushTrack();
  if (!hasLine(get(trackState).points)) return false;
  const wasRecording = get(trackState).recording;
  // Paused, its last point is where it was paused: the hike went on to now.
  const endedAt = wasRecording ? undefined : Date.now();
  await stopTrack();
  try {
    await saveRecording(open ? {
      name: '',
      routeId: open.routeId,
      visibility: open.visibility,
      // Shown whole unless the hiker asked for the ends to be hidden.
      hideEnds: open.hideEnds ?? false,
      ...(open.showEndsChosen ? { showEndsChosen: true as const } : {}),
      routeFirst: open.routeFirst,
      activeHikeId: hikeId,
      endedAt
    } : { name: '', routeId: null });
    return false;
  } catch (e) {
    if (e instanceof HikeNotSavedError) {
      console.warn('hike: recording filed, hike not saved', e);
      return true;
    }
    // Not filed: the hike is still running, so is its recording.
    if (wasRecording) await startTrack().catch((err) => console.warn('hike: recording', err));
    throw e;
  }
}
