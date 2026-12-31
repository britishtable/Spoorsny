// @vitest-environment node
import { get } from 'svelte/store';
import { expect, it, vi } from 'vitest';
import { hikes, journalLoaded } from '$lib/journal/store';
import { reportError } from '$lib/errors/report';
import { initTrack, trackState } from '$lib/track/recorder';
import { loadTracks, tracksLoaded } from '$lib/tracks/store';
import { moveState, moveStores } from './move-stores';
import { startLibrary } from './start';

vi.mock('$lib/errors/report', () => ({ reportError: vi.fn() }));

// One process writes all the built pages, one after another: what one leaves set is in all those after it.
it('while pages are built, which is with no database, nothing is tried or said to have failed, and nothing is said to be read', async () => {
  expect([typeof window, typeof indexedDB]).toEqual(['undefined', 'undefined']);
  const before = [get(moveState), get(journalLoaded), get(tracksLoaded), get(hikes), get(trackState)];
  const begin = vi.fn();
  const stop = startLibrary(Promise.resolve(), begin);
  // As the map does where it is made.
  await loadTracks().catch(() => {});
  await initTrack({ start: async () => async () => {} }).catch(() => {});
  await moveStores();
  stop();
  expect(before[0]).toBe('unknown');
  expect([get(moveState), get(journalLoaded), get(tracksLoaded), get(hikes), get(trackState)]).toEqual(before);
  expect(begin).not.toHaveBeenCalled();
  expect(reportError).not.toHaveBeenCalled();
});
