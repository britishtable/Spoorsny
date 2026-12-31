import 'fake-indexeddb/auto';
import { get } from 'svelte/store';
import { expect, it, vi } from 'vitest';
import * as db from '$lib/journal/db';
import { failMove, movedAgain } from './failed-move-fixture';
import { hikeOf, trackOf } from './fixtures';
import { linesReady } from './lines-ready';
import { moveStores } from './move-stores';

vi.mock('$lib/errors/report', () => ({ reportError: vi.fn() }));
// As in a page that is up.
vi.mock('svelte', async (original) => ({ ...(await original<typeof import('svelte')>()), onMount: (fn: () => void) => { fn(); } }));

it('lines that cannot be read after the update was tried again are not waited for', async () => {
  await failMove([hikeOf({ id: 'h1', trackId: 't1' })], [trackOf({ id: 't1' })]);
  const ready = linesReady();
  const off = ready.subscribe(() => {});
  await new Promise((r) => setTimeout(r, 30));
  expect(get(ready)).toBe(false);
  await movedAgain(async () => {
    vi.spyOn(db, 'getAllPoints').mockRejectedValue(new Error('no'));
    await moveStores();
  });
  await vi.waitFor(() => expect(get(ready)).toBe(true));
  off();
});
