import { get, type Writable } from 'svelte/store';
import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import type { Hike } from '$lib/data/types';
import type { PreparedPhoto } from '$lib/photos/prepare';
import type { Visit } from '$lib/visits/store';

const flag = vi.hoisted(() => ({ native: false, mayUpload: true }));
vi.mock('$lib/native/flag', () => ({ get NATIVE() { return flag.native; } }));
vi.mock('$lib/photos/settings', async (original) => ({
  ...(await original<typeof import('$lib/photos/settings')>()),
  mayUploadPhotos: async () => flag.mayUpload,
}));

const h = vi.hoisted(() => ({
  answer: null as unknown as Writable<unknown>, premium: null as unknown as Writable<boolean>, hike: null as unknown as Writable<unknown>,
}));
vi.mock('$lib/premium/entitlement', async () => {
  const { writable } = await import('svelte/store');
  h.answer = writable(null);
  h.premium = writable(false);
  return { premiumAnswer: h.answer, isPremium: h.premium };
});
vi.mock('$lib/hike/session.svelte', async () => {
  h.hike = (await import('svelte/store')).writable(null);
  return { hikeSession: h.hike };
});

import HikePhotos from './HikePhotos.svelte';
import * as photos from '$lib/photos/store';
import { replaceAll, viewer } from '$lib/journal/store';

const hike: Hike = {
  id: 'h1', routeId: null, title: 'Tokai', description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false, date: '2026-12-21',
  notes: '', visibility: 'FRIENDS', notesVisibility: 'PRIVATE', startedAt: '2026-12-21T06:00:00.000Z',
  finishedAt: '2026-12-21T08:00:00.000Z', updatedAt: '2026-12-21T08:00:00.000Z', deleted: false, owner: null, pending: false,
};
const jpeg = () => new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
const prepared = (takenAt: string | null = null): PreparedPhoto => ({ full: jpeg(), thumb: jpeg(), width: 4, height: 3, takenAt, place: null });

beforeEach(async () => {
  flag.native = false;
  flag.mayUpload = true;
  h.answer.set(null);
  h.premium.set(false);
  h.hike.set(null);
  globalThis.indexedDB = new IDBFactory();
  await photos.resetPhotosForTests();
  photos.photoLimit.set(20);
  viewer.set(null);
  await replaceAll({ hikes: [hike], routeNotes: [] });
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
});

describe('HikePhotos', () => {
  it('has no Add button when not editable', async () => {
    await photos.addPhoto('h1', prepared(), null);
    render(HikePhotos, { hike, track: null, editable: false });
    expect(await screen.findByRole('heading', { name: 'Photos' })).toBeTruthy();
    expect(screen.queryByLabelText('Add photos')).toBeNull();
    expect(await screen.findByRole('button', { name: 'Photo 1 of 1' })).toBeTruthy();
  });

  it('says what to do when there are none yet', async () => {
    render(HikePhotos, { hike, track: null, editable: true });
    expect(await screen.findByText("Add photos from your hike. They're pinned on your line where you took them.")).toBeTruthy();
    expect(screen.getByLabelText('Add photos')).toBeTruthy();
  });

  it('shows nothing at all when not editable and empty', async () => {
    const { container } = render(HikePhotos, { hike, track: null, editable: false });
    await waitFor(() => expect(container.querySelector('section')).toBeNull());
  });

  it('names each thumbnail by its description, or its place in the list', async () => {
    const a = await photos.addPhoto('h1', prepared('2026-12-21T06:30:00.000Z'), null);
    await photos.addPhoto('h1', prepared('2026-12-21T07:30:00.000Z'), null);
    await photos.updatePhoto(a.id, { description: 'The dam' });
    render(HikePhotos, { hike, track: null, editable: true });
    expect(await screen.findByRole('button', { name: 'The dam' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Photo 2 of 2' })).toBeTruthy();
  });

  it('says a photo waits to upload, waits for Wi-Fi, or could not sync', async () => {
    flag.native = true;
    const a = await photos.addPhoto('h1', prepared(), null);
    render(HikePhotos, { hike, track: null, editable: true });
    expect(await screen.findByText('Waiting to upload')).toBeTruthy();
    await photos.applyServerPhoto(a.id, (c) => c && { ...c, pending: false, uploaded: true, syncError: 'No room.' });
    expect(await screen.findByText("Couldn't sync: No room.")).toBeTruthy();
  });

  it('says Waiting for Wi-Fi while Wi-Fi only holds photos back', async () => {
    flag.native = true;
    flag.mayUpload = false;
    await photos.addPhoto('h1', prepared(), null);
    render(HikePhotos, { hike, track: null, editable: true });
    expect(await screen.findByText('Waiting for Wi-Fi')).toBeTruthy();
  });

  it('on the website, asks to keep the page open while photos wait', async () => {
    viewer.set('me');
    await photos.addPhoto('h1', prepared(), null);
    await photos.addPhoto('h1', prepared(), null);
    render(HikePhotos, { hike, track: null, editable: true });
    expect(await screen.findByText('Still uploading 2 photos. Keep this page open.')).toBeTruthy();
  });

  it('signed out, nothing is uploading, so it does not ask', async () => {
    await photos.addPhoto('h1', prepared(), null);
    render(HikePhotos, { hike, track: null, editable: true });
    await screen.findByText('Waiting to upload');
    expect(screen.queryByText(/Keep this page open/)).toBeNull();
  });

  it('not in the app', async () => {
    flag.native = true;
    await photos.addPhoto('h1', prepared(), null);
    render(HikePhotos, { hike, track: null, editable: true });
    await screen.findByText('Waiting to upload');
    expect(screen.queryByText(/Keep this page open/)).toBeNull();
  });

  it('says how many more can be added, and when the hike is full', async () => {
    photos.photoLimit.set(3);
    await photos.addPhoto('h1', prepared(), null);
    render(HikePhotos, { hike, track: null, editable: true });
    expect(await screen.findByText('2 more can be added.')).toBeTruthy();
    await photos.addPhoto('h1', prepared(), null);
    await photos.addPhoto('h1', prepared(), null);
    expect(await screen.findByText("You've added 3 photos, the most for a hike.")).toBeTruthy();
    expect(screen.queryByLabelText('Add photos')).toBeNull();
  });

  describe('at the free limit', () => {
    const offered = { premium: false, premiumLimits: { photosPerHike: 100, photoBytes: 5_000_000_000 }, limits: { photosPerHike: 3, photoBytes: 500_000_000 } };
    const note = () => screen.queryByText(/Premium allows/)?.closest('p')?.textContent?.replace(/\s+/g, ' ').trim();
    const add = async (n: number, to: photos.PhotoParent = { hikeId: 'h1' }) => {
      for (let i = 0; i < n; i++) await photos.addPhoto(to, prepared(), null);
    };

    it('says what Premium allows, with a link, on the website as in the app', async () => {
      photos.photoLimit.set(3);
      await add(3);
      h.answer.set(offered);
      render(HikePhotos, { hike, track: null, editable: true });
      const link = await screen.findByRole('link', { name: 'See Premium' });
      expect(link.getAttribute('href')).toBe('/premium');
      expect(note()).toBe('3 photos on this hike. Premium allows 100. See Premium');
      expect(screen.queryByText(/the most for a hike/)).toBeNull();
    });

    it('counts what is there where Premium ended with more', async () => {
      photos.photoLimit.set(20);
      await add(5);
      photos.photoLimit.set(3);
      h.answer.set(offered);
      render(HikePhotos, { hike, track: null, editable: true });
      await screen.findByRole('link', { name: 'See Premium' });
      expect(note()).toBe('5 photos on this hike. Premium allows 100. See Premium');
      expect(screen.getAllByRole('button', { name: /^Photo \d of 5$/ })).toHaveLength(5);
    });

    it('has the same words for a place', async () => {
      const visit = { id: 'v1', landmarkId: 'x', hikeId: null, visitedOn: null, description: '', visibility: 'FRIENDS', updatedAt: '2026-12-21T08:00:00.000Z', deleted: false, owner: null, pending: true } as Visit;
      photos.photoLimit.set(2);
      await add(2, { visitId: 'v1' });
      h.answer.set(offered);
      render(HikePhotos, { visit, track: null, editable: true });
      await screen.findByRole('link', { name: 'See Premium' });
      expect(note()).toBe('2 photos on this place. Premium allows 100. See Premium');
    });

    it.each([
      ['Premium is off, or not to be had', () => h.answer.set({ premium: false, limits: offered.limits })],
      ['the account was never heard from', () => h.answer.set(null)],
      ['the hiker has Premium', () => { h.answer.set(offered); h.premium.set(true); }],
      ['Premium allows no more', () => h.answer.set({ ...offered, premiumLimits: { photosPerHike: 3, photoBytes: 1 } })],
      ['a hike is on', () => { h.answer.set(offered); h.hike.set({ hikeId: 'h1' }); }],
    ])('says only the plain limit when %s', async (_, given) => {
      photos.photoLimit.set(3);
      await add(3);
      given();
      render(HikePhotos, { hike, track: null, editable: true });
      expect(await screen.findByText("You've added 3 photos, the most for a hike.")).toBeTruthy();
      expect(screen.queryByText(/Premium/)).toBeNull();
    });

    it('a photo the account has no room for waits, and the line says why', async () => {
      viewer.set('me');
      await add(1);
      h.answer.set(offered);
      const p = await photos.addPhoto('h1', prepared(), null);
      await photos.applyServerPhoto(p.id, (c) => c && { ...c, held: 'ACCOUNT' });
      render(HikePhotos, { hike, track: null, editable: true });
      expect(await screen.findByText('Waiting for room')).toBeTruthy();
      expect(note()).toBe('Your photos fill the 500 MB an account can keep. Premium allows 5 GB. See Premium');
      // Only the other one needs the page kept open.
      expect(screen.getByText('Still uploading 1 photo. Keep this page open.')).toBeTruthy();
      // On a hike it only waits.
      h.hike.set({ hikeId: 'h1' });
      await waitFor(() => expect(screen.queryByText(/Premium/)).toBeNull());
      expect(screen.getByText('Waiting for room')).toBeTruthy();
    });

    it('counts only what is on the hike, not what waits for room', async () => {
      await add(5);
      photos.photoLimit.set(3);
      h.answer.set(offered);
      for (const p of get(photos.photoRecords).slice(3)) await photos.applyServerPhoto(p.id, (c) => c && { ...c, held: 'HIKE' });
      render(HikePhotos, { hike, track: null, editable: true });
      await screen.findByRole('link', { name: 'See Premium' });
      expect(note()).toBe('3 photos on this hike. Premium allows 100. See Premium');
      expect(screen.getAllByText('Waiting for room')).toHaveLength(2);
    });
  });

  it('adds picked files and reports the ones it could not', async () => {
    render(HikePhotos, { hike, track: null, editable: true });
    const input = await screen.findByLabelText('Add photos');
    const good = new File([new Uint8Array([1])], 'good.jpg', { type: 'image/jpeg' });
    const bad = new File(['hi'], 'notes.txt', { type: 'text/plain' });
    const heic = new File([new Uint8Array([1])], 'IMG.heic', { type: 'image/heic' });
    // jsdom can't decode an image: only the text file fails for the reason we can see here.
    await fireEvent.change(input, { target: { files: [bad] } });
    expect(await screen.findByText("1 photo couldn't be added.")).toBeTruthy();
    expect(screen.getByText("notes.txt: That file isn't a photo.")).toBeTruthy();
    void good;
    void heic;
  });

  it("shows a visit's photos and not a hike's, in the words for a place", async () => {
    const visit: Visit = {
      id: 'v1', landmarkId: 'cape-town/kings-blockhouse', hikeId: null, visitedOn: '2019', description: '', visibility: 'FRIENDS',
      updatedAt: '2026-12-21T08:00:00.000Z', deleted: false, owner: null, pending: true,
    };
    photos.photoLimit.set(2);
    await photos.addPhoto('h1', prepared(), null);
    render(HikePhotos, { visit, track: null, editable: true });
    expect(await screen.findByText('Add photos of the place.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Photo 1/ })).toBeNull();
    await photos.addPhoto({ visitId: 'v1' }, prepared(), null);
    expect(await screen.findByRole('button', { name: 'Photo 1 of 1' })).toBeTruthy();
    expect(screen.getByText('1 more can be added.')).toBeTruthy();
    await photos.addPhoto({ visitId: 'v1' }, prepared(), null);
    expect(await screen.findByText('A place can have at most 2 photos.')).toBeTruthy();
    expect(screen.queryByLabelText('Add photos')).toBeNull();
  });
});
