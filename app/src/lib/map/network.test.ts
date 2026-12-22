import { describe, expect, it } from 'vitest';
import network from '../../../../data/network-hex-river.geojson?raw';
import { regionById } from './region';
import { networkSummary, legNear, tripLabelPoints, tripSummary, tripBadge, alsoOn, sameRouteName } from './network';

const fc = JSON.parse(network) as {
  features: { properties: Record<string, string>; geometry: { type: string; coordinates: number[][] } }[];
};

describe('data/network-hex-river.geojson', () => {
  it('has unique ids', () => {
    const ids = fc.features.map((f) => f.properties.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(fc.features.map((f) => [f.properties.id, f] as const))('%s is a valid line inside the region', (_, f) => {
    expect(['osm', 'track', 'approximate']).toContain(f.properties.basis);
    expect(f.properties.name).toBeTruthy();
    expect(f.properties.source).toBeTruthy();
    expect(f.geometry.type).toBe('LineString');
    expect(f.geometry.coordinates.length).toBeGreaterThanOrEqual(2);
    const { west, south, east, north } = regionById('hex-river').bbox;
    for (const [lon, lat] of f.geometry.coordinates) {
      expect(lon).toBeGreaterThanOrEqual(west);
      expect(lon).toBeLessThanOrEqual(east);
      expect(lat).toBeGreaterThanOrEqual(south);
      expect(lat).toBeLessThanOrEqual(north);
    }
  });
});

describe('networkSummary', () => {
  const line = (basis: string) => ({
    properties: { name: 'Pells Hut to Perry Refuge', basis, note: 'No water in summer.' },
    geometry: { type: 'LineString' as const, coordinates: [[19.3, -33.5], [19.31, -33.5]] }
  });
  it('says the line is approximate when it is', () => {
    const s = networkSummary(line('approximate'));
    expect(s.title).toBe('Pells Hut to Perry Refuge');
    expect(s.basis).toBe('Approximate: placed from route descriptions and the terrain, not a mapped path');
    expect(s.distance).toBe('927 m');
    expect(s.note).toBe('No water in summer.');
  });
  it('says a mapped line follows paths on the map', () => {
    expect(networkSummary(line('osm')).basis).toBe('Follows paths and tracks mapped in OpenStreetMap');
  });
});

describe('trip', () => {
  const day = {
    type: 'Feature' as const,
    properties: { id: 'day-a', label: 'Day A', distanceM: 8400, ascentM: 213, descentM: 387, note: 'Sleep at Perry.' },
    geometry: { type: 'LineString' as const, coordinates: [[19.3, -33.5], [19.32, -33.5]] }
  };
  it('labels each day halfway along with its distance and climb', () => {
    const out = tripLabelPoints({ type: 'FeatureCollection', features: [day] });
    const pt = out.features[1];
    expect((pt.geometry.coordinates as number[])[0]).toBeCloseTo(19.31, 3);
    expect(pt.properties).toMatchObject({ label: 'Day A · 8.4 km · +213 m' });
  });
  it('summarises a day for its popup', () => {
    expect(tripSummary(day)).toEqual({
      title: 'Day A', distance: '8.4 km', climb: '↑213 m ↓387 m', note: 'Sleep at Perry.', water: null, streams: null, source: null
    });
  });
  it('says where to find water, which mapped streams the day crosses, and where the line came from', () => {
    const d = { properties: { ...day.properties, water: 'Fill up at Perry Refuge.', streamsCrossed: 2, streamsSeasonal: 1,
      streamNames: ['Valsrivier'], source: "Route drawn by the group's planner (M2M.gpx)." } };
    expect(tripSummary(d)).toMatchObject({
      water: 'Fill up at Perry Refuge.',
      streams: 'Crosses 2 mapped streams (1 seasonal): Valsrivier',
      source: "Route drawn by the group's planner (M2M.gpx)."
    });
  });
  it('does not call no mapped streams no water', () => {
    const d = { properties: { ...day.properties, streamsCrossed: 0, streamsSeasonal: 0, streamNames: [] } };
    expect(tripSummary(d).streams).toBe('Crosses no streams mapped in OpenStreetMap; small ones often are not.');
  });
});

// Trip files are the hiker's own and stay out of git (.gitignore), so this checks whichever are
// on this computer, and none in CI.
const tripFiles = Object.entries(import.meta.glob('../../../../data/trip-*.geojson', { query: '?raw', import: 'default', eager: true }) as Record<string, string>);
describe.skipIf(tripFiles.length === 0).each(tripFiles)('%s', (_, raw) => {
  const trip = JSON.parse(raw) as typeof fc;
  it.each(trip.features.map((f) => [f.properties.id, f] as const))('%s is a day line with its stats', (_, f) => {
    expect(f.geometry.type).toBe('LineString');
    expect(f.properties.label).toBeTruthy();
    for (const k of ['distanceM', 'ascentM', 'descentM']) expect(typeof (f.properties as Record<string, unknown>)[k]).toBe('number');
  });
});

describe('trip badges', () => {
  it.each([
    ['Day A', 'A'], ['Day B', 'B'], ['Day 1', '1'], ['Day 1 (alt: path)', '1 alt'], ['Day 1 (optional)', '1+'], ['Day 4', '4']
  ])('%s is badged %s', (label, badge) => {
    expect(tripBadge(label)).toBe(badge);
  });
  it('puts the badge on the label point', () => {
    const fc = { type: 'FeatureCollection' as const, features: [{ type: 'Feature' as const,
      properties: { id: 'day-a', label: 'Day A', distanceM: 1000, ascentM: 10, descentM: 0 },
      geometry: { type: 'LineString' as const, coordinates: [[19.3, -33.5], [19.31, -33.5]] } }] };
    expect(tripLabelPoints(fc).features[1].properties).toMatchObject({ badge: 'A' });
  });
});

describe('a named OpenStreetMap route on the card', () => {
  const line = (props: Record<string, unknown>, coords: number[][] = [[18.4, -33.95, 100], [18.4, -33.94, 300], [18.4, -33.93, 250]]) => ({
    properties: { name: 'Pipe Track', basis: 'osm', ...props },
    geometry: { type: 'LineString' as const, coordinates: coords }
  });

  it('gives its climb and descent from the heights', () => {
    expect(networkSummary(line({})).climb).toBe('↑200 m ↓50 m');
  });

  it('gives the climb in whole metres', () => {
    expect(networkSummary(line({}, [[18.4, -33.95, 244.3], [18.4, -33.94, 266.2], [18.4, -33.93, 256.0]])).climb).toBe('↑22 m ↓10 m');
  });

  it('gives no climb for a line without heights', () => {
    expect(networkSummary(line({}, [[18.4, -33.95], [18.4, -33.94]])).climb).toBeNull();
  });

  it("words its difficulty with the scale's own name", () => {
    expect(networkSummary(line({ sac: 'mountain_hiking' })).difficulty).toBe('Mountain hiking (SAC T2)');
    expect(networkSummary(line({ sac: 'demanding_alpine_hiking' })).difficulty).toBe('Demanding alpine hiking (SAC T5)');
    expect(networkSummary(line({})).difficulty).toBeNull();
  });

  it('links its own website, then OpenStreetMap', () => {
    expect(networkSummary(line({ osmRelation: 6305522, website: 'https://www.example.org/pipe' })).links).toEqual([
      { title: 'Route website', host: 'example.org', url: 'https://www.example.org/pipe' },
      { title: 'On OpenStreetMap', host: 'OpenStreetMap', url: 'https://www.openstreetmap.org/relation/6305522' }
    ]);
  });

  it('has no links when it is not from an OpenStreetMap route', () => {
    expect(networkSummary(line({})).links).toEqual([]);
  });

  it('ignores a website that is not a web address', () => {
    expect(networkSummary(line({ osmRelation: 1, website: 'not a url' })).links.map((l) => l.title)).toEqual(['On OpenStreetMap']);
  });
});

describe('alsoOn', () => {
  it('names each other route once, never the tapped one', () => {
    expect(alsoOn(['Pipe Track', 'Kasteelspoort', 'Pipe Track', 'Kasteelspoort', 'Apostles Path'], 'Pipe Track')).toEqual(['Kasteelspoort', 'Apostles Path']);
  });
});

describe('sameRouteName', () => {
  it('matches across case, apostrophes and spacing, and nothing looser', () => {
    expect(sameRouteName("Lion's Head Summit", 'lions head  summit')).toBe(true);
    expect(sameRouteName('India Venster', 'India Venster')).toBe(true);
    expect(sameRouteName('Kasteelspoort', 'Kasteelpoort')).toBe(false);
    expect(sameRouteName('Platteklip Gorge', 'Platteklip')).toBe(false);
  });
});

describe('legNear', () => {
  const leg = (id: string, routeId: string, coordinates: number[][]) => ({ properties: { id, routeId }, geometry: { type: 'LineString', coordinates } });
  const west = leg('west', 'r1', [[19.0, -33.4], [19.1, -33.4]]);
  const east = leg('east', 'r1', [[19.1, -33.4], [19.2, -33.4]]);
  const other = leg('other', 'r2', [[19.14, -33.39], [19.16, -33.39]]);
  it("picks the tapped route's leg nearest the tap", () => {
    expect(legNear([west, east, other], 'r1', [19.05, -33.401])).toBe(west);
    expect(legNear([west, east, other], 'r1', [19.15, -33.401])).toBe(east);
  });
  it("never answers with another route's leg, however near", () => {
    expect(legNear([west, east, other], 'r1', [19.15, -33.39])).toBe(east);
  });
  it('measures to the line, not to its corners', () => {
    const long = leg('long', 'r1', [[19.0, -33.5], [19.4, -33.5]]);
    const corner = leg('corner', 'r1', [[19.2, -33.47], [19.2, -33.3]]);
    expect(legNear([long, corner], 'r1', [19.2, -33.499])).toBe(long);
  });
  it('is null for a route with no leg in the network', () => {
    expect(legNear([west], 'guide-route', [19.05, -33.4])).toBeNull();
    expect(legNear([], 'r1', [19.05, -33.4])).toBeNull();
  });
});
