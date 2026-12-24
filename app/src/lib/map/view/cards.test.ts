import { get } from 'svelte/store';
import { beforeEach, describe, expect, it } from 'vitest';
import { closeCard, infoCard, type Card } from '$lib/map/info-card';
import type { Landmark } from '$lib/map/landmarks';
import type { SavedTrack } from '$lib/tracks/store';
import { cardsOn } from './cards';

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
    routeTitle: () => undefined,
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

beforeEach(() => closeCard());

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
  it('a track: distance, climb, time and date', () => {
    const t = {
      id: 't', name: 'Walk', source: 'recorded', distanceM: 14200, ascentM: 1120, segments: [], waypoints: [],
      startedAt: new Date(2026, 11, 21, 8, 0).getTime(), endedAt: new Date(2026, 11, 21, 13, 10).getTime()
    } as unknown as SavedTrack;
    cards.openTrackCard(t);
    const c = shown();
    expect(c.sub).toBe('Recorded');
    expect(c.chips!.map((x) => x.label)).toEqual(['Distance', 'Climb', 'Time', 'Date']);
    expect(c.chips![1].value).toBe('1,120 m up');
    expect(c.chips![2].value).toBe('5 h 10');
    expect(c.chips![3].value).toContain('2026');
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
