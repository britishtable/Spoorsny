import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import VisitForm from './VisitForm.svelte';
import * as visits from '$lib/visits/store';
import * as photos from '$lib/photos/store';
import { newHikeVisibility, replaceAll, viewer } from '$lib/journal/store';

const HUT = 'cape-town/kings-blockhouse';
const visit = (patch: Partial<visits.Visit> = {}): visits.Visit => ({
  id: 'v1', landmarkId: HUT, hikeId: null, visitedOn: '2019-07', description: 'Windy', visibility: 'PRIVATE',
  updatedAt: '2026-12-21T09:00:00.000Z', deleted: false, owner: null, pending: false, ...patch,
});
const choose = (label: string) => fireEvent.click(screen.getByRole('radio', { name: label }));
const type = (label: string, value: string) => fireEvent.input(screen.getByLabelText(label), { target: { value } });
const save = () => screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
const only = () => get(visits.visitRecords)[0];

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  await visits.resetVisitsForTests();
  await photos.resetPhotosForTests();
  viewer.set(null);
  newHikeVisibility.set('FRIENDS');
  await replaceAll({ hikes: [], routeNotes: [] });
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
});

describe('VisitForm', () => {
  it('a date saves the full date', async () => {
    render(VisitForm, { landmarkId: HUT, onclose: () => {} });
    // Nothing chosen yet: there is no date to save.
    expect(save().disabled).toBe(true);
    await type('Date', '2019-07-14');
    await fireEvent.click(save());
    await waitFor(() => expect(only()).toMatchObject({ landmarkId: HUT, hikeId: null, visitedOn: '2019-07-14', visibility: 'FRIENDS', pending: true }));
  });

  it('a month saves the month and year', async () => {
    render(VisitForm, { landmarkId: HUT, onclose: () => {} });
    await choose('A month');
    await type('Year', '2019');
    expect(save().disabled).toBe(true);
    await fireEvent.change(screen.getByLabelText('Month'), { target: { value: '07' } });
    await fireEvent.click(save());
    await waitFor(() => expect(only()?.visitedOn).toBe('2019-07'));
  });

  it('just a year saves the year', async () => {
    render(VisitForm, { landmarkId: HUT, onclose: () => {} });
    await choose('Just a year');
    await type('Year', '2019');
    await fireEvent.click(save());
    await waitFor(() => expect(only()?.visitedOn).toBe('2019'));
  });

  it('"I don\'t remember" saves no date', async () => {
    render(VisitForm, { landmarkId: HUT, onclose: () => {} });
    await choose("I don't remember");
    expect(screen.queryByLabelText('Date')).toBeNull();
    await fireEvent.click(save());
    await waitFor(() => expect(get(visits.visitRecords)).toHaveLength(1));
    expect(only().visitedOn).toBeNull();
  });

  it('a date still to come cannot be saved, and says why', async () => {
    render(VisitForm, { landmarkId: HUT, onclose: () => {} });
    await choose('Just a year');
    await type('Year', String(new Date().getFullYear() + 1));
    expect(await screen.findByText("That date hasn't happened yet.")).toBeTruthy();
    expect(save().disabled).toBe(true);
    await type('Year', '2019');
    expect(screen.queryByText("That date hasn't happened yet.")).toBeNull();
    expect(save().disabled).toBe(false);
    await type('Year', '1850');
    expect(await screen.findByText('Choose a date from 1900 on.')).toBeTruthy();
    expect(save().disabled).toBe(true);
  });

  it('starts shared with whoever new hikes are, and saves the choice made', async () => {
    newHikeVisibility.set('PUBLIC');
    render(VisitForm, { landmarkId: HUT, onclose: () => {} });
    const who = screen.getByLabelText('Who can see this') as HTMLSelectElement;
    expect(who.value).toBe('PUBLIC');
    expect([...who.options].map((o) => o.textContent)).toEqual(['Just me', 'Friends', 'Everyone']);
    expect(screen.getByText('Nobody else sees your places yet.')).toBeTruthy();
    await fireEvent.change(who, { target: { value: 'PRIVATE' } });
    await choose("I don't remember");
    await fireEvent.click(save());
    await waitFor(() => expect(only()?.visibility).toBe('PRIVATE'));
  });

  it('once saved, stays open with the photos of the place', async () => {
    const onclose = vi.fn();
    render(VisitForm, { landmarkId: HUT, onclose });
    expect(screen.queryByRole('heading', { name: 'Photos' })).toBeNull();
    await choose("I don't remember");
    await fireEvent.click(save());
    expect(await screen.findByRole('heading', { name: 'Photos' })).toBeTruthy();
    expect(screen.getByLabelText('Add photos')).toBeTruthy();
    expect(onclose).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onclose).toHaveBeenCalledTimes(1);
  });

  it('edit starts from the visit, saves through updateVisit and closes', async () => {
    const v = visit();
    await visits.applyServerVisit(v.id, () => v);
    const onclose = vi.fn();
    render(VisitForm, { landmarkId: HUT, visit: v, onclose });
    expect((screen.getByRole('radio', { name: 'A month' }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Month') as HTMLSelectElement).value).toBe('07');
    expect((screen.getByLabelText('Year') as HTMLInputElement).value).toBe('2019');
    expect((screen.getByLabelText('Who can see this') as HTMLSelectElement).value).toBe('PRIVATE');
    expect(screen.getByRole('heading', { name: 'Photos' })).toBeTruthy();
    await choose('A date');
    await type('Date', '2019-07-14');
    await type('Say something about it (optional)', 'Windy, then still');
    await fireEvent.click(save());
    await waitFor(() => expect(onclose).toHaveBeenCalledTimes(1));
    expect(get(visits.visitRecords)).toEqual([
      expect.objectContaining({ id: 'v1', visitedOn: '2019-07-14', description: 'Windy, then still', visibility: 'PRIVATE', pending: true }),
    ]);
  });

  it('the description stops at 500, and counts from 450', async () => {
    render(VisitForm, { landmarkId: HUT, onclose: () => {} });
    const words = screen.getByLabelText('Say something about it (optional)') as HTMLTextAreaElement;
    expect(words.maxLength).toBe(500);
    await type('Say something about it (optional)', 'x'.repeat(449));
    expect(screen.queryByText(/of 500/)).toBeNull();
    await type('Say something about it (optional)', 'x'.repeat(450));
    expect(await screen.findByText('450 of 500')).toBeTruthy();
    // Past the field's own stop (a paste a browser let through): the store cuts it.
    await type('Say something about it (optional)', 'x'.repeat(520));
    await choose("I don't remember");
    await fireEvent.click(save());
    await waitFor(() => expect(only()?.description).toHaveLength(500));
  });

  it('says so when the tick cannot be changed from this account', async () => {
    const v = visit({ owner: 'someone-else' });
    await visits.applyServerVisit(v.id, () => v);
    viewer.set('me');
    render(VisitForm, { landmarkId: HUT, visit: v, onclose: () => {} });
    await fireEvent.click(save());
    expect(await screen.findByText('Sign in to change places saved to your account.')).toBeTruthy();
  });
});
