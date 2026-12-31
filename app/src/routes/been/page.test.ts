import { render, screen, fireEvent, within } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import type { Hike } from '$lib/data/types';

const nav = vi.hoisted(() => ({ goto: vi.fn(async () => {}) }));
vi.mock('$app/navigation', () => nav);

import Page from './+page.svelte';
import * as visits from '$lib/visits/store';
import { replaceAll, viewer } from '$lib/journal/store';
import { resetDbForTests } from '$lib/journal/db';
import { placeRequest } from '$lib/map/place-request';
import { currentRegion } from '$lib/map/region';

const YEAR = new Date().getFullYear();
const row = (region: string, slug: string, name: string, kind = 'peak', lon = 18.4, lat = -33.9) => ({ id: `${region}/${slug}`, region, name, kind, lon, lat });
const INDEX = [
  row('cape-town', 'devils-peak', "Devil's Peak", 'peak', 18.4392, -33.9547),
  row('cape-town', 'kings-blockhouse', "King's Blockhouse", 'history'),
  row('cape-town', 'woodstock-cave', 'Woodstock Cave', 'cave'),
  row('cederberg', 'wolfberg-arch', 'Wolfberg Arch', 'rock', 19.28, -32.46),
];

function hike(id: string, date: string, patch: Partial<Hike> = {}): Hike {
  return {
    id, routeId: null, title: 'Tokai', description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false, date,
    notes: '', visibility: 'FRIENDS', notesVisibility: 'PRIVATE', startedAt: null, finishedAt: `${date}T10:00:00.000Z`,
    updatedAt: `${date}T10:00:00.000Z`, deleted: false, owner: null, pending: false, ...patch,
  };
}
const visit = (id: string, landmarkId: string, patch: Partial<visits.Visit> = {}): visits.Visit => ({
  id, landmarkId, hikeId: null, visitedOn: null, description: '', visibility: 'FRIENDS',
  updatedAt: '2026-12-21T09:00:00.000Z', deleted: false, owner: null, pending: false, ...patch,
});
const put = (v: visits.Visit) => visits.applyServerVisit(v.id, () => v);

let online = true;
let fetched = 0;

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  await resetDbForTests();
  await visits.resetVisitsForTests();
  viewer.set(null);
  placeRequest.set(null);
  nav.goto.mockClear();
  online = true;
  fetched = 0;
  await replaceAll({ hikes: [hike('h1', `${YEAR}-03-02`), hike('h0', '2021-05-05')], routeNotes: [] });
  vi.stubGlobal('fetch', (async (input: RequestInfo | URL) => {
    if (!online) throw new TypeError('Failed to fetch');
    fetched++;
    expect(String(input)).toMatch(/\/data\/landmark-index\.json$/);
    return new Response(JSON.stringify(INDEX), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch);
});

afterEach(() => vi.unstubAllGlobals());

describe("Places you've been", () => {
  it('says how many places in all and this year, and counts each area', async () => {
    await put(visit('a', 'cape-town/devils-peak', { hikeId: 'h1', visibility: null }));
    await put(visit('b', 'cape-town/devils-peak', { visitedOn: '2019' }));
    await put(visit('c', 'cape-town/woodstock-cave', { hikeId: 'h0', visibility: null }));
    await put(visit('d', 'cederberg/wolfberg-arch'));
    // Not in the list of places: counted nowhere.
    await put(visit('e', 'cape-town/kloof-nek-parking', { visitedOn: String(YEAR) }));
    render(Page);
    expect(await screen.findByRole('heading', { level: 1, name: "Places you've been" })).toBeTruthy();
    expect(await screen.findByText('3 places in all, 1 this year.')).toBeTruthy();
    const areas = [...document.querySelectorAll('summary')].map((s) => s.textContent?.trim());
    expect(areas).toEqual(['Cape Town: 2 of 3', 'Cederberg: 1 of 1']);
  });

  it("lists an area's places with the ticked ones first, and opens the map on one", async () => {
    await put(visit('c', 'cape-town/woodstock-cave', { visitedOn: '2019' }));
    render(Page);
    const group = (await screen.findByText('Cape Town: 1 of 3')).closest('details')!;
    const items = within(group).getAllByRole('listitem');
    expect(items.map((li) => li.querySelector('.place')!.textContent)).toEqual(['Woodstock Cave', "Devil's Peak", "King's Blockhouse"]);
    expect(within(items[0]).getByRole('img', { name: 'Been here' })).toBeTruthy();
    expect(within(items[1]).queryByRole('img', { name: 'Been here' })).toBeNull();
    expect(items[0].textContent).toContain('Cave');

    await fireEvent.click(within(items[1]).getByRole('button', { name: "Devil's Peak" }));
    expect(get(placeRequest)).toEqual({ name: "Devil's Peak", kind: 'peak', lon: 18.4392, lat: -33.9547, regionId: 'cape-town' });
    expect(get(currentRegion).id).toBe('cape-town');
    expect(nav.goto).toHaveBeenCalledWith('/');
  });

  it('says what to do when nothing is ticked, and still shows the areas', async () => {
    render(Page);
    expect(await screen.findByText('Nothing ticked yet. End a hike with a line, or open a place on the map and tap "I\'ve been here".')).toBeTruthy();
    expect(screen.queryByText(/in all/)).toBeNull();
    expect(screen.getByText('Cape Town: 0 of 3')).toBeTruthy();
  });

  it("leaves out another account's ticks, and a hike's tick whose hike is gone", async () => {
    viewer.set('me');
    await put(visit('theirs', 'cape-town/devils-peak', { owner: 'someone-else', visitedOn: '2019' }));
    await put(visit('orphan', 'cape-town/woodstock-cave', { hikeId: 'not-here', visibility: null, owner: 'me' }));
    render(Page);
    expect(await screen.findByText('Cape Town: 0 of 3')).toBeTruthy();
    expect(screen.getByText(/Nothing ticked yet/)).toBeTruthy();
  });

  it('with no signal and no list yet, says the list needs signal the first time', async () => {
    online = false;
    await put(visit('c', 'cape-town/woodstock-cave'));
    render(Page);
    expect(await screen.findByText('The list of places needs signal the first time.')).toBeTruthy();
    expect(document.querySelector('details')).toBeNull();
  });

  it('opens with no signal once the list has been read', async () => {
    await put(visit('c', 'cape-town/woodstock-cave'));
    const first = render(Page);
    await screen.findByText('Cape Town: 1 of 3');
    expect(fetched).toBe(1);
    first.unmount();
    online = false;
    render(Page);
    expect(await screen.findByText('Cape Town: 1 of 3')).toBeTruthy();
    expect(screen.getByText('1 place in all, none this year.')).toBeTruthy();
  });
});
