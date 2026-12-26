import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import DeleteHike from './DeleteHike.svelte';
import { hikes, logHike, replaceAll } from '../journal/store';

beforeEach(async () => { await replaceAll({ hikes: [], routeNotes: [] }); });

describe('DeleteHike', () => {
  it('asks once, saying what goes with it, and then it is gone', async () => {
    const hike = await logHike({ routeId: 'r1', date: '2026-07-14', notes: 'n' });
    const ondeleted = vi.fn();
    render(DeleteHike, { hike, ondeleted });
    await fireEvent.click(screen.getByRole('button', { name: 'Delete this hike' }));
    const ask = screen.getByRole('group', { name: 'Delete this hike?' });
    expect(ask.textContent).toContain("Its photos, your notes and review, and what friends said on it go too. You can't undo this.");
    expect(ask.textContent).not.toContain('My tracks');
    await fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('group')).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Delete this hike' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(ondeleted).toHaveBeenCalled());
    expect(get(hikes).get(hike.id)).toMatchObject({ deleted: true, notes: '', pending: true });
  });

  it('a hike with a track says the track stays', async () => {
    const hike = await logHike({ routeId: null, title: 'K', date: '2026-07-14', notes: '', trackId: 't1' });
    render(DeleteHike, { hike });
    await fireEvent.click(screen.getByRole('button', { name: 'Delete this hike' }));
    expect(screen.getByRole('group').textContent).toContain('Its track stays in My tracks.');
  });

  it("an account's hike, signed out, cannot be deleted here", async () => {
    const hike = await logHike({ routeId: 'r1', date: null, notes: '' });
    render(DeleteHike, { hike: { ...hike, owner: 'u1' } });
    expect(screen.queryByRole('button')).toBeNull();
  });
});
