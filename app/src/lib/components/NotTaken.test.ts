import 'fake-indexeddb/auto';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Hike } from '$lib/data/types';
import { applyServerHike, hikes, logHike, readNotTaken } from '$lib/journal/store';
import NotTaken from './NotTaken.svelte';

const LINE = "This hike's line wasn't sent, because the hike has been shared from another of your devices since: sharing it again shows its line too.";
const held = (id: string): Hike => ({
  ...get(hikes).get(id)!, notTaken: 'line', visibility: 'PUBLIC', shareConfirmed: true, pending: false,
  line: { fileId: 'rec', source: 'recorded', startedAt: 1, endedAt: 2, bbox: [18, -34, 18.1, -33.9], uploaded: true, untaken: true, held: 'shared' }
});
const now = (id: string) => get(hikes).get(id)!;

describe('a line that is held back', () => {
  let id: string;
  beforeEach(async () => {
    ({ id } = await logHike({ routeId: null, date: '2026-12-21', notes: '', title: 'Mine' }));
    await applyServerHike(held(id));
  });

  it('is shared by one button, with whom the hike is shared with already, and then nothing is said', async () => {
    const { rerender } = render(NotTaken, { hike: now(id) });
    expect(screen.getByRole('status').textContent).toContain(LINE);
    await fireEvent.click(screen.getByRole('button', { name: 'Share its line' }));
    await waitFor(() => expect(now(id).line).not.toHaveProperty('held'));
    expect(now(id)).toMatchObject({ visibility: 'PUBLIC', pending: true, line: { fileId: 'rec' } });
    await rerender({ hike: now(id) });
    expect(screen.getByRole('status').textContent).toBe('');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is said in a place that was there before it: what is put there is read out once', async () => {
    const { notTaken: _n, ...quiet } = now(id);
    const { rerender } = render(NotTaken, { hike: quiet });
    const place = screen.getByRole('status');
    expect(place.textContent).toBe('');
    await rerender({ hike: now(id) });
    expect(screen.getByRole('status')).toBe(place);
    expect(place.textContent).toContain(LINE);
  });

  it('signed out of the hike\'s account it is still said, with no button: the line cannot be shared from here', async () => {
    await applyServerHike({ ...held(id), owner: 'another' });
    render(NotTaken, { hike: now(id) });
    expect(screen.getByRole('status').textContent).toContain(LINE);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is said for as long as it is held: there is nothing to put the sentence away with', async () => {
    render(NotTaken, { hike: now(id) });
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Share its line']);
    await readNotTaken(id);
    expect(now(id).notTaken).toBe('line');
  });

  it('says so where the line could not be shared', async () => {
    render(NotTaken, { hike: now(id) });
    // Gone from the phone since the page was drawn.
    const was = now(id);
    hikes.set(new Map());
    await fireEvent.click(screen.getByRole('button', { name: 'Share its line' }));
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't share its line. Try again.");
    hikes.set(new Map([[id, was]]));
    expect(now(id).line!.held).toBe('shared');
  });
});

it('the other two are put away with OK, and share no line', async () => {
  const { id } = await logHike({ routeId: null, date: '2026-12-21', notes: '', title: 'Mine' });
  await applyServerHike({ ...now(id), notTaken: 'sharing' });
  render(NotTaken, { hike: now(id) });
  expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['OK']);
});
