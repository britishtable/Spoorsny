import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';

const h = vi.hoisted(() => ({ made: { json: '{}', leftOut: 0, wordsLeftOut: false, premiumLeftOut: false } }));
vi.mock('$lib/journal/export-all', async (original) => ({
  ...(await original<typeof import('$lib/journal/export-all')>()), exportAll: async () => h.made, handOver: async () => {}
}));
import MoveFailed from './MoveFailed.svelte';

const exported = async (over: Partial<typeof h.made>) => {
  h.made = { json: '{}', leftOut: 0, wordsLeftOut: false, premiumLeftOut: false, ...over };
  render(MoveFailed);
  await fireEvent.click(screen.getByRole('button', { name: 'Export everything' }));
  await screen.findByRole('button', { name: 'Export everything' });
  return screen.queryAllByRole('status').map((s) => s.textContent);
};

describe('an export while the update could not be finished', () => {
  it('says all that is not in the file', async () => {
    expect(await exported({ leftOut: 1, wordsLeftOut: true, premiumLeftOut: true })).toEqual([
      "1 hike or route line isn't on this device, so it's not in the file.",
      "Your comments and reactions couldn't be downloaded, so they're not in this file. Try again with signal.",
      "What we keep about your Premium couldn't be downloaded, so it's not in this file. Try again with signal."
    ]);
  });
  it('says nothing where all of it is', async () => {
    expect(await exported({})).toEqual([]);
  });
});
