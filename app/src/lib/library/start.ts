import { hydrate } from '$lib/journal/store';
import { hydrateOutbox } from '$lib/reports/outbox';
import { loadTracks } from '$lib/tracks/store';
import { moveState, moveStores } from './move-stores';

/**
 * The app's start: gives the hikes their lines where that is still to be done, reads them, and only then calls
 * `begin`, which starts the sync. Where it could not be done nothing is read and nothing begins, until the hiker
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
    void read.then(() => { if (!stopped) begin(); });
  });
  void moveStores();
  return () => {
    stopped = true;
    off();
  };
}
