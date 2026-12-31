import { render, screen, fireEvent, waitFor, within } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import type { Hike } from '$lib/data/types';
import BeenHere from './BeenHere.svelte';
import * as visits from '$lib/visits/store';
import * as photos from '$lib/photos/store';
import { replaceAll, viewer } from '$lib/journal/store';

const HUT = 'cape-town/kings-blockhouse';

function hike(id: string, date: string): Hike {
  return {
    id, routeId: null, title: 'Tokai', description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false, date,
    notes: '', visibility: 'FRIENDS', notesVisibility: 'PRIVATE', startedAt: null, finishedAt: `${date}T10:00:00.000Z`,
    updatedAt: `${date}T10:00:00.000Z`, deleted: false, owner: null, pending: false,
  };
}
const visit = (id: string, patch: Partial<visits.Visit> = {}): visits.Visit => ({
  id, landmarkId: HUT, hikeId: null, visitedOn: null, description: '', visibility: 'FRIENDS',
  updatedAt: '2026-12-21T09:00:00.000Z', deleted: false, owner: null, pending: false, ...patch,
});
const put = (v: visits.Visit) => visits.applyServerVisit(v.id, () => v);
const rows = () => screen.getAllByRole('listitem').map((li) => li.querySelector('.when')!.textContent);

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  await visits.resetVisitsForTests();
  await photos.resetPhotosForTests();
  viewer.set(null);
  await replaceAll({ hikes: [hike('h1', '2026-07-14'), hike('h2', '2025-01-02')], routeNotes: [] });
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
});

describe('BeenHere', () => {
  it('is a button when the place is not ticked, which opens the form', async () => {
    render(BeenHere, { landmarkId: HUT });
    const button = await screen.findByRole('button', { name: "I've been here" });
    expect(screen.queryByText('Been here')).toBeNull();
    await fireEvent.click(button);
    expect(await screen.findByRole('group', { name: 'When?' })).toBeTruthy();
    // Nothing is ticked until the form is saved.
    expect(get(visits.visitRecords)).toEqual([]);
  });

  it.each([
    ['2019-07-14', 'On 14 July 2019'],
    ['2019-07', 'In July 2019'],
    ['2019', 'In 2019'],
    [null, 'Date not recorded'],
  ])('says a by-hand visit of %s as "%s"', async (visitedOn, words) => {
    await put(visit('v1', { visitedOn }));
    render(BeenHere, { landmarkId: HUT });
    expect(await screen.findByText(words)).toBeTruthy();
    expect(screen.getByText('Been here')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: "I've been here" })).toBeNull();
  });

  it("links a hike's visit to its hike, newest first, with no Edit", async () => {
    await put(visit('old', { hikeId: 'h2', visibility: null }));
    await put(visit('new', { hikeId: 'h1', visibility: null }));
    await put(visit('other-place', { landmarkId: 'cape-town/devils-peak', visitedOn: '2020' }));
    render(BeenHere, { landmarkId: HUT });
    const link = await screen.findByRole('link', { name: 'On your hike of 14 July 2026' });
    expect(link.getAttribute('href')).toBe('/hike?id=h1');
    expect(rows()).toEqual(['On your hike of 14 July 2026', 'On your hike of 2 January 2025']);
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('shows the words of a by-hand visit', async () => {
    await put(visit('v1', { visitedOn: '2019', description: 'Windy, and the view went on for ever.' }));
    render(BeenHere, { landmarkId: HUT });
    expect(await screen.findByText('Windy, and the view went on for ever.')).toBeTruthy();
  });

  it('offers "Add your own visit" until there is one', async () => {
    await put(visit('hv', { hikeId: 'h1', visibility: null }));
    render(BeenHere, { landmarkId: HUT });
    const add = await screen.findByRole('button', { name: 'Add your own visit' });
    await fireEvent.click(add);
    expect(await screen.findByRole('group', { name: 'When?' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add your own visit' })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await put(visit('mine', { visitedOn: '2019' }));
    await screen.findByText('In 2019');
    expect(screen.queryByRole('button', { name: 'Add your own visit' })).toBeNull();
  });

  it('Remove asks first, in the words for a by-hand visit, and unticks it', async () => {
    await put(visit('v1', { visitedOn: '2019', owner: 'me' }));
    viewer.set('me');
    render(BeenHere, { landmarkId: HUT });
    await fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    const ask = await screen.findByRole('alertdialog');
    expect(ask.textContent).toContain('Remove this tick? Its photos are removed too.');
    // Keep leaves it.
    await fireEvent.click(within(ask).getByRole('button', { name: 'Keep' }));
    expect(screen.getByText('In 2019')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove tick' }));
    expect(await screen.findByRole('button', { name: "I've been here" })).toBeTruthy();
    expect(get(visits.visitRecords)).toEqual([expect.objectContaining({ id: 'v1', deleted: true, pending: true })]);
  });

  it("Remove asks in the words for a hike's visit, and leaves the hike", async () => {
    await put(visit('hv', { hikeId: 'h1', visibility: null }));
    render(BeenHere, { landmarkId: HUT });
    await fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    const ask = await screen.findByRole('alertdialog');
    expect(ask.textContent).toContain("Remove this tick? Your hike isn't changed.");
    await fireEvent.click(within(ask).getByRole('button', { name: 'Remove tick' }));
    await waitFor(() => expect(get(visits.visibleVisits)).toEqual([]));
    expect(get(visits.visitRecords)[0]).toMatchObject({ id: 'hv', deleted: true, pending: true, hikeId: 'h1' });
  });

  it('Edit opens the form on that visit', async () => {
    await put(visit('v1', { visitedOn: '2019', description: 'Windy' }));
    render(BeenHere, { landmarkId: HUT });
    await fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(((await screen.findByLabelText('Year')) as HTMLInputElement).value).toBe('2019');
    expect((screen.getByLabelText('Say something about it (optional)') as HTMLTextAreaElement).value).toBe('Windy');
  });
});
