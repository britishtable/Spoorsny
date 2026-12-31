import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { closeCard, infoCard, type Card } from '$lib/map/info-card';
import type { Landmark } from '$lib/map/landmarks';
import { trackOf } from '$lib/library/fixtures';
import { walkOf } from '$lib/library/seed-fixtures';
import { whatsHere } from '$lib/map/whats-here';
import { savedTracks } from '$lib/tracks/store';
import { cardsOn, chosenLine } from './cards';

const walked = trackOf({
  id: 'line', name: 'Saturday recording', distanceM: 14200, ascentM: 1120, segments: [],
  startedAt: Date.UTC(2026, 11, 21, 6), endedAt: Date.UTC(2026, 11, 21, 11, 10), visible: true
});
const plan = trackOf({ id: 'plan', name: 'Over the back', source: 'imported', distanceM: 9000, ascentM: null, startedAt: null, endedAt: null, segments: [] });
/** A recording whose hike is not made yet. */
const waiting = trackOf({ id: 'waiting', name: 'Just now', segments: [], distanceM: 3000, startedAt: Date.UTC(2026, 11, 22, 23), endedAt: null });
const own = vi.hoisted(() => ({ hikes: [] as unknown[] }));
vi.mock('$lib/library/store', async () => {
  const { readable } = await import('svelte/store');
  return {
    kindOfLine: (id: string) => (({ line: 'hike', waiting: 'hike', plan: 'route' }) as Record<string, string>)[id] ?? null,
    ownHikes: { subscribe: (run: (v: unknown) => void) => { run(own.hikes); return () => {}; } },
    ownRoutes: readable([{ id: 'plan' }])
  };
});
vi.mock('$lib/tracks/store', async (original) => {
  const { writable } = await import('svelte/store');
  return { ...(await original<typeof import('$lib/tracks/store')>()), savedTracks: writable([]), setTrackVisible: vi.fn() };
});

const region = 'hex-river';
const hut: Landmark = {
  id: 'hex-river/perry-refuge', name: 'Perry Refuge', kind: 'hut', lon: 19.32, lat: -33.48, text: 'A small shelter. It sleeps four.',
  sources: [{ title: 'MCSA', url: 'https://www.mcsacapetown.co.za/perry-refuge/' }]
};
const line = (coordinates: number[][], properties: Record<string, unknown>) =>
  ({ type: 'Feature', properties, geometry: { type: 'LineString', coordinates } });
const walk = [[19.3, -33.5, 1000], [19.31, -33.5, 1200], [19.32, -33.5, 1100]];
const leg = line(walk, { routeId: 'r1', name: 'Ridge way', basis: 'osm', sac: 'hiking', note: 'No water in summer.' });
const other = line(walk, { routeId: 'r2', name: 'Valley way', basis: 'osm' });
// The bundled notices.json closes this route (SANParks, from 2026-04-20, until further notice).
const closedId = 'table-mountain--lions-head--lions-head-360-route';
const closed = line(walk, { routeId: closedId, name: "Lion's Head 360", basis: 'osm' });
const day = line(walk, {
  id: 'a', label: 'Day A', distanceM: 8400, ascentM: 213, descentM: 387,
  note: 'Permit needed.', water: 'Fill up at Perry.', streamsCrossed: 0, source: 'Drawn by the planner.'
});

const cards = cardsOn(
  { map: undefined, loaded: true, region: { id: region } } as never,
  {
    data: {
      network: { id: region, data: { features: [leg, other, closed] } },
      trip: { features: [day] },
      landmarks: { id: region, list: [hut] },
      places: { id: region, list: [] }
    } as never,
    guide: { along: () => null } as never,
    openDays: {
      shown: {
        routeId: 'h',
        hike: {
          dayList: [{
            day: 1, from: 'Car park', to: 'Hut', distanceM: 5100, ascentM: 952, basis: 'approximate',
            sleep: { name: 'Thomas Hut' }, published: { distanceM: 5000, source: { title: 'Robertson Tourism' } }
          }]
        }
      },
      days: { features: [line(walk, { routeId: 'h', day: 1 })] }
    } as never,
    routeTitle: (id) => (id === 'r1' ? 'Skeleton Gorge' : undefined),
    select: () => {},
    zoomTo: () => {},
    openPhoto: () => {}
  }
);

/** The card on show: in the one shape, with no plain `text` or `lines` left on it. */
function shown(): Card {
  const c = get(infoCard)!;
  expect(Object.keys(c)).not.toContain('text');
  expect(Object.keys(c)).not.toContain('lines');
  return c;
}
const chips = (c: Card) => (c.chips ?? []).map((x) => [x.label, x.value, ...(x.tone ? [x.tone] : [])]);
const tap = (kind: string, properties: Record<string, unknown>, at = [hut.lon, hut.lat]) =>
  ({ layer: { id: kind }, properties, geometry: { type: 'Point', coordinates: at } }) as never;

beforeEach(() => {
  closeCard();
  whatsHere.set(null);
  own.hikes = [{ hike: walkOf({ id: 'h1', title: 'Up the kloof', date: '2026-12-21' }, walked), line: walked }];
  (savedTracks as unknown as import('svelte/store').Writable<unknown>).set([walked, plan, waiting]);
});

describe('every card in the one shape', () => {
  it('a landmark: a summary, the height a chip, the rest folded', () => {
    cards.showLandmark(tap('pois-hut', { kind: 'hut', name: 'Perry Refuge', ele: '1900' }));
    const c = shown();
    expect(c.summary).toBe('A small shelter. It sleeps four.');
    expect(chips(c)).toEqual([['Height', '1,900 m']]);
    expect(c.sub).toBe('Hut');
  });
  it("a landmark's card carries its id, to be ticked; one with no entry carries none", () => {
    cards.showLandmark(tap('pois-hut', { kind: 'hut', name: 'Perry Refuge', ele: '1900' }));
    expect(shown().landmarkId).toBe('hex-river/perry-refuge');
    cards.showLandmark(tap('peaks', { name: 'Conical Peak' }, [19.4, -33.4]));
    expect(Object.keys(shown())).not.toContain('landmarkId');
  });
  it('a landmark with nothing written says so', () => {
    cards.showLandmark(tap('peaks', { name: 'Conical Peak' }, [19.4, -33.4]));
    expect(shown().summary).toBe('Nothing published about this place was found when the map was made.');
  });
  it('a place picked in the search', () => {
    cards.showSearchPlace({ name: 'Perry Refuge', kind: 'hut', lon: hut.lon, lat: hut.lat, ele: 1900 });
    const c = shown();
    expect(c.summary).toBe('A small shelter. It sleeps four.');
    expect(chips(c)).toEqual([['Height', '1,900 m']]);
  });
  it('a leg: distance, climb, difficulty, what else uses it and how it was placed, the note in sight', () => {
    cards.openLegCard('r1', [19.31, -33.5], ['r1', 'r2']);
    const c = shown();
    expect(c.summary).toBe('No water in summer.');
    expect(c.chips!.map((x) => x.label)).toEqual(['Distance', 'Climb', 'Difficulty', 'Also part of', 'Line']);
    expect(c.chips![0].value).toMatch(/km$/);
    expect(c.chips![1].value).toBe('↑200 m ↓100 m');
    expect(c.chips![3].value).toBe('Valley way');
    expect(c.chips![4]).toEqual({ label: 'Line', value: 'Follows paths and tracks mapped in OpenStreetMap', tone: 'muted' });
    expect(c.sections).toBeUndefined();
  });
  it("a leg of a closed route says the closure first, as a warning", () => {
    cards.openLegCard(closedId, [19.31, -33.5], [closedId]);
    const c = shown();
    expect(c.chips![0]).toMatchObject({ label: 'Closed', tone: 'warn' });
    expect(c.chips![0].value).toMatch(/^Closure notice of /);
  });
  it('a path', () => {
    cards.showInfo({ title: 'Path', summary: 'Footpath', chips: [{ label: 'Bikes', value: 'No bikes' }] }, { lng: 19, lat: -33 });
    expect(chips(shown())).toEqual([['Bikes', 'No bikes']]);
  });
  it('a marked spot: when, and where it was marked', () => {
    cards.showWaypoint({ id: 'w', at: new Date(2026, 11, 21, 9, 5).getTime(), lon: 19, lat: -33, note: '' } as never, 'at your position');
    const c = shown();
    expect(c.chips!.map((x) => x.label)).toEqual(['Marked', 'Where']);
    expect(c.chips![0].value).toContain('09:05');
    expect(c.chips![1]).toEqual({ label: 'Where', value: 'at your position', tone: 'muted' });
  });
  it("a hike's own line: named as the hike, its day and distance, and the way to its page", () => {
    cards.openTrackCard(walked, [18.4, -34]);
    const c = shown();
    expect([c.title, c.sub]).toEqual(['Up the kloof', '21 Dec 2026 · 14.2 km']);
    expect(chips(c)).toEqual([['Climb', '1,120 m up'], ['Time', '5 h 10']]);
    expect(c.link).toEqual({ href: '/hike?id=h1', label: 'Details' });
    expect(c.actions?.map((a) => a.label)).toEqual(['Follow again', 'Hide']);
    expect(JSON.stringify(c)).not.toMatch(/track/i);
  });
  it('a hike on a written route is named as the lists name it, by the route', () => {
    own.hikes = [{ hike: walkOf({ id: 'h1', title: '', routeId: 'r1', date: '2026-12-21' }, walked), line: walked }];
    cards.openTrackCard(walked);
    expect(shown().title).toBe('Skeleton Gorge');
  });
  it('takes the time its page says, from its start to its finish', () => {
    const hike = walkOf({ id: 'h1', startedAt: '2026-12-21T06:00:00Z', finishedAt: '2026-12-21T08:30:00Z', date: '2026-12-21' }, walked);
    own.hikes = [{ hike, line: walked }];
    cards.openTrackCard(walked);
    expect(chips(shown())).toContainEqual(['Time', '2 h 30']);
  });
  it('a recording still without its hike: its own name and day in South Africa, and no page', () => {
    cards.openTrackCard(waiting);
    const c = shown();
    expect([c.title, c.sub, c.link]).toEqual(['Just now', '23 Dec 2026 · 3.0 km', undefined]);
  });
  it('a route to follow: says so, and leads to its page', () => {
    cards.openTrackCard(plan);
    const c = shown();
    expect([c.title, c.sub]).toEqual(['Over the back', 'Route to follow']);
    expect(chips(c)).toEqual([['Distance', '9.0 km']]);
    expect(c.link).toEqual({ href: '/routes?id=plan', label: 'Details' });
    expect(c.actions?.map((a) => a.label)).toEqual(['Follow', 'Hide']);
    expect(JSON.stringify(c)).not.toMatch(/track/i);
  });
  it("a hike's day: its figures, and an approximate line warned of", () => {
    cards.openDayCard(1, [19.3, -33.5]);
    expect(chips(shown())).toEqual([
      ['Distance', '5.0 km published'],
      ['Climb', '↑ ≈952 m'],
      ['Approximate line', 'a guess at the way, not a mapped path', 'warn'],
      ['Sleep', 'Thomas Hut'],
      ['Distance published by', 'Robertson Tourism', 'muted']
    ]);
  });
  it("a night's mark gives its hut's card", () => {
    cards.openHikeMark({ kind: 'night', name: 'Night 1 · Perry Refuge' }, [hut.lon, hut.lat]);
    const c = shown();
    expect(c.summary).toBe('A small shelter. It sleeps four.');
    expect(c.sub).toBe('Night 1 · Perry Refuge');
  });
  it('a warning mark warns in sight', () => {
    cards.openHikeMark({ kind: 'warning', name: 'Stay high' }, [19, -33]);
    expect(chips(shown())).toEqual([['Warning', 'Marked as a warning by the walker who recorded this hike.', 'warn']]);
  });
  it('a waypoint mark has nothing to add to its words', () => {
    cards.openHikeMark({ kind: 'waypoint', name: 'Cairn' }, [19, -33]);
    expect(shown().chips).toBeUndefined();
  });
  it("a trip's day: the note in sight, never folded", () => {
    cards.tripDay(day as never, [19.3, -33.5]);
    const c = shown();
    expect(c.summary).toBe('Permit needed.');
    expect(chips(c)).toEqual([
      ['Distance', '8.4 km'],
      ['Climb', '↑213 m ↓387 m'],
      ['Water', 'Fill up at Perry.', 'muted'],
      ['Streams', 'Crosses no streams mapped in OpenStreetMap; small ones often are not.', 'muted'],
      ['Line from', 'Drawn by the planner.', 'muted']
    ]);
    expect(c.sections).toBeUndefined();
    expect(c.profile).toBeTruthy();
  });
});

describe('the chosen line', () => {
  const lineHit = (id: string, kind: 'own-hike' | 'own-route') => ({
    kind, key: `line:${id}`, name: id === 'plan' ? 'Over the back' : 'As recorded', layer: 'own-hikes-line', under: true, data: { properties: { id } }
  });
  const AT: [number, number] = [18.4, -34];

  it('is the one whose card is open, one at a time, until the card goes', () => {
    expect(get(chosenLine)).toBeNull();
    cards.answerTap({ kind: 'open', hit: lineHit('line', 'own-hike') }, AT);
    expect(get(chosenLine)).toBe('line');
    cards.answerTap({ kind: 'open', hit: lineHit('plan', 'own-route') }, AT);
    expect(get(chosenLine)).toBe('plan');
    closeCard();
    expect(get(chosenLine)).toBeNull();
  });
  it('is none after a tap elsewhere, another thing’s card, or Hide', () => {
    const choose = () => cards.openTrackCard(walked, AT);
    choose();
    cards.answerTap({ kind: 'none' }, AT);
    expect(get(chosenLine)).toBeNull();
    choose();
    cards.showInfo({ title: 'Path', chips: [] }, { lng: 18.4, lat: -34 });
    expect(get(chosenLine)).toBeNull();
    choose();
    get(infoCard)!.actions!.find((a) => a.label === 'Hide')!.run();
    expect(get(chosenLine)).toBeNull();
  });
  it('is listed by the name of its hike, with the day, among several things', () => {
    cards.showWhatsHere([lineHit('line', 'own-hike'), lineHit('plan', 'own-route')], AT);
    expect(get(whatsHere)?.hits.map((h) => [h.name, h.fact])).toEqual([['Up the kloof', '21 Dec 2026'], ['Over the back', undefined]]);
    expect(get(chosenLine)).toBeNull();
  });
});
