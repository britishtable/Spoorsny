import { onMount } from 'svelte';
import { derived, get, writable, type Readable } from 'svelte/store';
import { journalLoaded, journalUnreadable } from '$lib/journal/store';
import { loadTracks, tracksLoaded } from '$lib/tracks/store';
import { moveState } from './move-stores';

/**
 * For a page of hikes or routes, called as it is made: reads the lines, and is true once there is nothing more to wait
 * for. What cannot be read is not waited for; lines not read because the move failed are, and are asked for again
 * once it is made.
 */
export function linesReady(): Readable<boolean> {
  const unreadable = writable(false);
  const read = () => void loadTracks().catch(() => { if (get(moveState) !== 'failed') unreadable.set(true); });
  onMount(() => {
    read();
    let failed = false;
    return moveState.subscribe((state) => {
      if (failed && state === 'done') read();
      failed = state === 'failed';
    });
  });
  return derived([tracksLoaded, journalLoaded, unreadable, journalUnreadable], ([$all, $hikes, $not, $noHikes]) => $all || $noHikes || ($hikes && $not));
}
