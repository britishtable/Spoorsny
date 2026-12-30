import { get, writable } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { closeCard, infoCard, showCard } from '$lib/map/info-card';
import type { TapHit, TapKind } from '$lib/map/tap-pick';
import { whatsHere } from '$lib/map/whats-here';
import { cardsOn } from './cards';

vi.mock('$lib/track/recorder', async () => {
  const { writable } = await import('svelte/store');
  return {
    waypoints: writable([{ id: 7, lon: 18.4, lat: -33.9, at: 0, note: 'Cairns' }]),
    deleteWaypoint: vi.fn(), noteWaypoint: vi.fn()
  };
});
vi.mock('$lib/tracks/store', async () => {
  const { writable } = await import('svelte/store');
  return {
    savedTracks: writable([{ id: 't1', name: 'Sunday walk', source: 'recorded', ascentM: null, startedAt: null, endedAt: null, segments: [] }]),
    profileStretches: () => [], setTrackVisible: vi.fn(), trackLine: () => '3 km', trackFacts: () => ({ source: 'Recorded', distance: '3 km', climb: null, time: null })
  };
});

const AT: [number, number] = [18.42, -33.98];
const select = vi.fn();
const zoomTo = vi.fn();
const openPhoto = vi.fn();
const dayLine = {
  properties: { routeId: 'h', day: 2 },
  geometry: { type: 'LineString', coordinates: [[18, -33], [18.1, -33.1]] }
};

const cards = () =>
  cardsOn({ map: null, region: { id: 'cape-town' } } as never, {
    data: { landmarks: { id: '', list: [] }, places: { id: '', list: [] }, trailheads: { id: '', list: [] }, network: null, trip: null },
    guide: { along: () => null },
    openDays: {
      shown: { routeId: 'h', hike: { dayList: [{ day: 2, from: 'A', to: 'B', distanceM: 6000, ascentM: 300, published: null }] } },
      days: { features: [dayLine] }
    },
    routeTitle: (id: string) => (id === 'a' ? 'Skeleton Gorge' : undefined),
    select,
    zoomTo,
    openPhoto
  } as never);

const hit = (kind: TapKind, data: unknown, name = 'x', layer = 'l'): TapHit => ({ kind, key: `${kind}:${name}`, name, layer, under: true, data });
const point = (props: Record<string, unknown>, layer = 'pois-hut') => ({
  layer: { id: layer }, properties: props, geometry: { type: 'Point', coordinates: [18.41, -33.97] }
});
const line = (props: Record<string, unknown>) => ({
  layer: { id: 'x' }, properties: props, geometry: { type: 'LineString', coordinates: [[18, -33], [18.1, -33.1]] }
});
const title = () => get(infoCard)?.title;

beforeEach(() => {
  closeCard();
  whatsHere.set(null);
  select.mockClear();
  zoomTo.mockClear();
  openPhoto.mockClear();
});

describe('openHit', () => {
  it('opens a marked spot by its id', () => {
    cards().openHit(hit('waypoint', { id: 7 }), AT);
    expect(title()).toBe('Cairns');
  });

  it("opens a hike mark from the feature's properties and point", () => {
    cards().openHit(hit('hike-mark', point({ kind: 'warning', name: 'Loose rock' }, 'hike-warning')), AT);
    expect(title()).toBe('Loose rock');
    expect(get(infoCard)?.at).toEqual([18.41, -33.97]);
  });

  it.each(['explore-place', 'landmark', 'gate', 'water', 'trailhead'] as TapKind[])("opens a %s as a landmark's card", (kind) => {
    cards().openHit(hit(kind, point({ name: 'Perry Refuge', kind: 'hut' })), AT);
    expect(title()).toBe('Perry Refuge');
  });

  it.each(['route', 'hike-all'] as TapKind[])('selects a %s, with no card', (kind) => {
    cards().openHit(hit(kind, { routeId: 'a' }), AT);
    expect(select).toHaveBeenCalledWith('a');
    expect(get(infoCard)).toBeNull();
  });

  it('zooms in on a cluster', () => {
    cards().openHit(hit('cluster', { center: [18.3, -33.8] }), AT);
    expect(zoomTo).toHaveBeenCalledWith([18.3, -33.8], 2);
  });

  it("opens a photo on its hike's page, with no card", () => {
    cards().openHit(hit('photo', { id: 'p1', trackId: 't1' }), AT);
    expect(openPhoto).toHaveBeenCalledWith('p1');
    expect(get(infoCard)).toBeNull();
  });

  it("opens a hike's day", () => {
    cards().openHit(hit('hike-day', { day: 2 }), AT);
    expect(title()).toBe('Day 2: A to B');
  });

  it("opens a trip's day", () => {
    cards().openHit(hit('trip-day', line({ id: 'd1', label: 'Day 1' })), AT);
    expect(get(infoCard)?.at).toEqual(AT);
    expect(get(infoCard)?.actions?.[0].label).toBe('Follow this day');
  });

  it.each(['own-hike', 'own-route'] as TapKind[])('opens the line of an %s by its id', (kind) => {
    cards().openHit(hit(kind, line({ id: 't1' })), AT);
    expect(title()).toBe('Sunday walk');
  });

  it.each(['path', 'waterway', 'cliff'] as TapKind[])('says what a %s is, where it was tapped', (kind) => {
    cards().openHit(hit(kind, { ...line({ name: 'Smuts Track' }), sourceLayer: 'paths' }), AT);
    expect(title()).toBeTruthy();
    expect(get(infoCard)?.at).toEqual(AT);
  });

  it('opens a place by its kind, whichever layer drew the hit', () => {
    cards().openHit(hit('place', { name: 'Kirstenbosch', kind: 'garden', ha: 5 }, 'Kirstenbosch', 'parks-fill'), AT);
    expect(title()).toBe('Kirstenbosch');
    expect(get(infoCard)?.sub).toBe('Botanical garden');
  });
});

describe("showWhatsHere", () => {
  const path = hit('path', { ...line({}), sourceLayer: 'paths' }, 'Path');
  const route = hit('route', { routeId: 'a' }, '');

  it('puts any card away and lists the hits, naming a route from its title', () => {
    showCard({ title: 'Old' });
    cards().showWhatsHere([route, hit('route', { routeId: 'none' }, ''), path], AT);
    expect(get(infoCard)).toBeNull();
    expect(get(whatsHere)?.at).toEqual(AT);
    expect(get(whatsHere)?.hits.map((h) => h.name)).toEqual(['Skeleton Gorge', '', 'Path']);
  });

  it('keeps the list behind a card picked from it', () => {
    const c = cards();
    c.showWhatsHere([route, path], AT);
    const list = get(whatsHere)!;
    list.open(list.hits[1], list.at);
    expect(get(infoCard)).not.toBeNull();
    expect(get(whatsHere)).toBe(list);
  });

  it('puts the list away when a route is picked: its preview is the answer', () => {
    const c = cards();
    c.showWhatsHere([route, path], AT);
    const list = get(whatsHere)!;
    list.open(list.hits[0], list.at);
    expect(select).toHaveBeenCalledWith('a');
    expect(get(whatsHere)).toBeNull();
  });

  it('drops an old list when something else is opened straight from the map', () => {
    const c = cards();
    c.showWhatsHere([route, path], AT);
    c.openHit(hit('waypoint', { id: 7 }), AT);
    expect(get(whatsHere)).toBeNull();
  });
});

describe('a card opened from elsewhere', () => {
  it('puts the list away: a search pick, a marked spot, a track shown on the map', () => {
    const c = cards();
    c.showWhatsHere([hit('path', { ...line({}), sourceLayer: 'paths' }, 'Path')], AT);
    c.showSearchPlace({ name: 'Perry Refuge', kind: 'hut', lon: 18.41, lat: -33.97 });
    expect(title()).toBe('Perry Refuge');
    expect(get(whatsHere)).toBeNull();
  });
});

describe('answerTap', () => {
  const path = hit('path', { ...line({ name: 'Smuts Track' }), sourceLayer: 'paths' }, 'Smuts Track');
  const old = () => cards().showWhatsHere([path, hit('landmark', point({ name: 'Perry Refuge' }))], AT);

  it('opens the one thing, and a new tap puts an old list away first', () => {
    old();
    cards().answerTap({ kind: 'open', hit: path }, AT);
    expect(title()).toBe('Smuts Track');
    expect(get(whatsHere)).toBeNull();
  });

  it('lists several, in place of any card', () => {
    showCard({ title: 'Old' });
    cards().answerTap({ kind: 'choose', hits: [path, hit('route', { routeId: 'a' }, '')] }, AT);
    expect(get(infoCard)).toBeNull();
    expect(get(whatsHere)?.hits.map((h) => h.name)).toEqual(['Smuts Track', 'Skeleton Gorge']);
  });

  it('puts the card and the list away on nothing', () => {
    old();
    showCard({ title: 'Old' });
    cards().answerTap({ kind: 'none' }, AT);
    expect(get(infoCard)).toBeNull();
    expect(get(whatsHere)).toBeNull();
  });

  it("leaves a route under the finger on a trail line to the line's own handler (its leg card)", () => {
    old();
    showCard({ title: 'Old' });
    cards().answerTap({ kind: 'open', hit: hit('route', { routeId: 'a' }, '', 'area-trails') }, AT);
    expect(select).not.toHaveBeenCalled();
    expect(get(infoCard)).toBeNull();
    expect(get(whatsHere)).toBeNull();
  });

  it('a cluster tapped with a card open zooms and puts the card away', () => {
    showCard({ title: 'Perry Refuge' });
    cards().answerTap({ kind: 'open', hit: hit('cluster', { center: [18.3, -33.8] }, '3 routes', 'pins-cluster') }, AT);
    expect(zoomTo).toHaveBeenCalledWith([18.3, -33.8], 2);
    expect(get(infoCard)).toBeNull();
  });

  it.each([['pins', 'route'], ['hike-all-line', 'hike-all']] as const)(
    're-tapping the selected route (%s) with a card open puts the card away', (layer, kind) => {
      showCard({ title: 'Smuts Track' });
      cards().answerTap({ kind: 'open', hit: hit(kind, { routeId: 'a' }, '', layer) }, AT);
      expect(select).toHaveBeenCalledWith('a');
      expect(get(infoCard)).toBeNull();
    }
  );

  it('selects a route from its pin, as the pin did', () => {
    cards().answerTap({ kind: 'open', hit: hit('route', { routeId: 'a' }, '', 'pins') }, AT);
    expect(select).toHaveBeenCalledWith('a');
  });
});

describe('a trailhead', () => {
  const navigateTo = vi.fn();
  const entry = {
    id: 'cecilia', name: 'Cecilia Forest parking', lon: 18.42664, lat: -33.99856, placeId: 'cecilia-forest', routes: [],
    sources: [{ title: 't', url: 'https://example.org/' }], checked: '2026-12-22'
  };
  const forest = {
    id: 'cecilia-forest', name: 'Cecilia Forest', kind: 'forest', about: 'A forest.', fee: { chip: 'Free' },
    sources: [{ title: 't', url: 'https://example.org/' }], checked: '2026-12-22'
  };
  const open = () =>
    cardsOn({ map: null, region: { id: 'cape-town' } } as never, {
      data: { trailheads: { id: 'cape-town', list: [entry] }, places: { id: 'cape-town', list: [forest] } },
      guide: { navigateTo }, routeTitle: () => undefined
    } as never).openHit(hit('trailhead', point({ id: 'cecilia' }, 'trailheads')), AT);

  it('opens its card, with Navigate here and the way to its place', () => {
    open();
    const card = get(infoCard)!;
    expect(card.title).toBe('Cecilia Forest parking');
    expect(card.chips).toEqual([{ label: 'Fee', value: 'Free' }]);
    expect(card.actions!.map((a) => a.label)).toEqual(['Navigate here', 'See Cecilia Forest']);
    // As the pages' own links do it, so the app's WebView takes the same path.
    const clicked: string[][] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push([this.getAttribute('href')!, this.target, this.rel, String(this.isConnected)]);
    });
    card.actions![0].run();
    expect(clicked).toEqual([
      ['https://www.google.com/maps/dir/?api=1&destination=-33.99856,18.42664&travelmode=driving', '_blank', 'noopener', 'true']]);
    expect(document.querySelector('a')).toBeNull();
    expect(navigateTo).not.toHaveBeenCalled();
    click.mockRestore();
    card.actions![1].run();
    expect(title()).toBe('Cecilia Forest');
  });
});
