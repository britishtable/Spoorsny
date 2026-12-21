import { render, screen } from '@testing-library/svelte';
import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import ActiveHikeBanner from './ActiveHikeBanner.svelte';
import { replaceAll, startHike } from '../journal/store';
import type { Hike } from '../data/types';

const offRoute = (title: string): Hike => ({
  id: 'h1', routeId: null, title, description: '', hideEnds: false, trackId: 't1',
  date: '2026-12-21', notes: '', visibility: 'FRIENDS', notesVisibility: 'PRIVATE',
  startedAt: '2026-12-21T08:00:00.000Z', finishedAt: null, updatedAt: '2026-12-21T08:00:00.000Z',
  deleted: false, owner: null, pending: true
});

beforeEach(async () => { await replaceAll({ hikes: [], routeNotes: [] }); });

describe('ActiveHikeBanner', () => {
  it('hidden with no active hike; links to the route when active', async () => {
    render(ActiveHikeBanner);
    expect(screen.queryByText('Hike in progress')).toBeNull();
    await startHike('r9');
    await screen.findByText('Hike in progress');
    expect(screen.getByRole('link', { name: 'Open' }).getAttribute('href')).toMatch(/\/route\/r9$/);
  });

  it('a hike with no route shows its title, or "Untitled hike", and no route link', async () => {
    await replaceAll({ hikes: [offRoute('Kloof walk')], routeNotes: [] });
    const { unmount } = render(ActiveHikeBanner);
    expect(screen.getByText('Hike in progress: Kloof walk')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    unmount();
    await replaceAll({ hikes: [offRoute('  ')], routeNotes: [] });
    render(ActiveHikeBanner);
    expect(screen.getByText('Hike in progress: Untitled hike')).toBeTruthy();
  });
});
