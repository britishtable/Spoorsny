import { onMount } from 'svelte';
import { derived, get, writable, type Readable } from 'svelte/store';
import { journalLoaded } from '$lib/journal/store';
import { loadTracks, tracksLoaded } from '$lib/tracks/store';
import { moveState } from './move-stores';

/**
 * For a page of hikes or routes, called as it is made: reads the lines, and is true once there is nothing more to wait
 * for. Lines that cannot be read are not waited for; those not read because the move failed are, as they are
 * read once it is made (start.ts).
 */
export function linesReady(): Readable<boolean> {
  const unreadable = writable(false);
  onMount(() => void loadTracks().catch(() => { if (get(moveState) !== 'failed') unreadable.set(true); }));
  return derived([tracksLoaded, journalLoaded, unreadable], ([$all, $hikes, $not]) => $all || ($hikes && $not));
}
