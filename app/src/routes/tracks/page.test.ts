import { render } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';

const nav = vi.hoisted(() => ({ goto: vi.fn(async () => {}) }));
vi.mock('$app/navigation', () => nav);

import Page from './+page.svelte';
import { hikeOf, trackOf } from '$lib/library/fixtures';
import { journalLoaded, replaceAll, viewer } from '$lib/journal/store';
import { applyServerTrack, trackRecords } from '$lib/tracks/store';

beforeEach(async () => {
  nav.goto.mockClear();
  viewer.set(null);
  journalLoaded.set(true);
  for (const t of get(trackRecords)) await applyServerTrack(t.id, () => null);
  await applyServerTrack('plan', () => trackOf({ id: 'plan', source: 'imported' }));
  await applyServerTrack('line', () => trackOf({ id: 'line' }));
  await replaceAll({ routeNotes: [], hikes: [
    hikeOf({ id: 'newer', trackId: 'line', date: '2026-12-02' }), hikeOf({ id: 'older', trackId: 'line', date: '2026-12-01' })
  ] });
});

/** The address, past SvelteKit's warning about changing it any other way than its own. */
const at = (to: string) => History.prototype.replaceState.call(history, null, '', to);

describe('the old address of saved lines', () => {
  it.each([
    ['/tracks', '/routes'], ['/tracks?id=plan', '/routes?id=plan'], ['/tracks?id=gone', '/routes'], ['/tracks?id=line', '/hike?id=older']
  ])('%s leads to %s, in its place', async (from, to) => {
    at(from);
    render(Page);
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith(to, { replaceState: true }));
    expect(nav.goto).toHaveBeenCalledOnce();
  });

  it('waits for the hikes, or a line of theirs would be taken for a route', async () => {
    journalLoaded.set(false);
    at('/tracks?id=line');
    render(Page);
    await new Promise((r) => setTimeout(r, 30));
    expect(nav.goto).not.toHaveBeenCalled();
    journalLoaded.set(true);
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/hike?id=older', { replaceState: true }));
  });
});
