import { get } from 'svelte/store';
import { reportError } from '$lib/errors/report';
import { hydrate, journalLoaded } from '$lib/journal/store';
import { hydrateOutbox } from '$lib/reports/outbox';
import { loadTracks } from '$lib/tracks/store';
import { moveState, moveStores } from './move-stores';

/**
 * The app's start: gives the hikes their lines where that is still to be done, reads them, and only then calls
 * `begin`, which starts the sync. Hikes on no account that were split from their recordings are joined to them before that. Where it could not be done nothing is read and nothing begins, until the hiker
 * tries again and it can. `signedIn` is the sign-in still being restored: the first sync must see it. Returns a teardown.
 */
export function startLibrary(signedIn: Promise<unknown>, begin: () => void): () => void {
  let stopped = false;
  let failed = false;
  const off = moveState.subscribe((state) => {
    if (state === 'unknown') return;
    const again = failed;
    failed = state === 'failed';
    const read = Promise.allSettled([signedIn, hydrate(), hydrateOutbox()]);
    if (failed) return;
    // The page open now asked for the lines when there were none to read.
    if (again) void loadTracks().catch(() => {});
    void read.then(async () => {
      // Those on an account are joined once the sync has heard all there is of them (sync/sync.ts).
      // Loaded here, as it brings in what cannot be where pages are built.
      if (get(journalLoaded)) await import('./join').then(({ joinSplitHikes }) => joinSplitHikes(null)).catch(reportError);
      if (!stopped) begin();
    });
  });
  void moveStores();
  return () => {
    stopped = true;
    off();
  };
}
