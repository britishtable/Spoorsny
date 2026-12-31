import { get } from 'svelte/store';
import { NotMovedError } from '$lib/library/move-stores';
import { trackState } from '$lib/track/recorder';

/**
 * What to say of a save that failed, where it is because the hikes on this device could not be given their lines: only
 * trying that again helps. Null for any other error. `recording`: whether there is one waiting, which is kept.
 */
export const notMoved = (e: unknown, recording = get(trackState).points.length > 0): string | null =>
  e instanceof NotMovedError
    ? `The update could not be finished, so this cannot be saved yet. Open Hikes and choose Try again.${recording ? ' Your recording is kept.' : ''}`
    : null;
