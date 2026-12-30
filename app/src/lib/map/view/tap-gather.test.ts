import { describe, it, expect } from 'vitest';
import type { MapGeoJSONFeature } from 'maplibre-gl';
import { decideTap } from '$lib/map/tap-pick';
import { BASE_LANDMARK_LAYERS, decideAt, gatherHits, landmarkKey, TAP_RADIUS_PX, TAP_SOURCES } from './tap-gather';

const AT = { x: 100, y: 200 };

/** A feature of a layer, drawn `px` from the tap: 0 is under the finger. */
type Drawn = { layer: string; px: number; properties?: Record<string, unknown>; sourceLayer?: string; at?: [number, number] };

/** The box half-size a query asked for; a point ([x, y]) is 0. */
const reachOf = (g: unknown): number => (Array.isArray((g as unknown[])[0]) ? (g as number[][])[1][0] - AT.x : 0);

function stubMap(drawn: Drawn[], present = drawn.map((d) => d.layer)) {
  const queries: { geometry: unknown; layers: string[] }[] = [];
  const map = {
    getLayer: (id: string) => (present.includes(id) ? { id } : undefined),
    queryRenderedFeatures(geometry: unknown, options: { layers: string[] }) {
      for (const id of options.layers) if (!present.includes(id)) throw new Error(`no layer ${id}`);
      queries.push({ geometry, layers: options.layers });
      const reach = reachOf(geometry);
      return drawn
        .filter((d) => options.layers.includes(d.layer) && d.px <= reach)
        .map((d) => ({
          layer: { id: d.layer },
          sourceLayer: d.sourceLayer,
          properties: d.properties ?? {},
          geometry: { type: 'Point', coordinates: d.at ?? [18.4, -33.9] }
        }));
    }
  };
  return { map: map as never as Parameters<typeof gatherHits>[0], queries };
}

const gather = (drawn: Drawn[], present?: string[]) => gatherHits(stubMap(drawn, present).map, AT);
const path = (px: number, layer = 'paths'): Drawn => ({ layer, px, sourceLayer: 'paths', properties: { highway: 'path', name: 'Contour Path' } });
const park = (layer: string, px: number, p: Record<string, unknown> = {}): Drawn =>
  ({ layer, px, properties: { name: 'Kirstenbosch', kind: 'garden', ha: 528, osm_id: 'r1', ...p } });

describe('gatherHits', () => {
  it('marks what is at the point as under, and what is only in the box as near', () => {
    const hits = gather([
      { layer: 'pins', px: 0, properties: { id: 'a', title: 'A' } },
      { layer: 'pins', px: 20, properties: { id: 'b', title: 'B' } },
      { layer: 'pins', px: TAP_RADIUS_PX + 1, properties: { id: 'c', title: 'C' } }
    ]);
    expect(hits.map((h) => [h.key, h.under])).toEqual([['route:a', true], ['route:b', false]]);
  });

  it('gives a route pin and its trail line one key, and the line the pin\'s name', () => {
    const hits = gather([
      { layer: 'pins', px: 15, properties: { id: 'skeleton-gorge', title: 'Skeleton Gorge' } },
      { layer: 'area-trails', px: 0, properties: { routeId: 'skeleton-gorge' } }
    ]);
    expect(hits.map((h) => h.key)).toEqual(['route:skeleton-gorge', 'route:skeleton-gorge']);
    expect(hits.map((h) => h.name)).toEqual(['Skeleton Gorge', 'Skeleton Gorge']);
    expect(hits.map((h) => h.data)).toEqual([{ routeId: 'skeleton-gorge' }, { routeId: 'skeleton-gorge' }]);
  });

  it('gives a listed hike line the route key', () => {
    const [hit] = gather([{ layer: 'hike-all-line', px: 0, properties: { routeId: 'otter', name: 'Otter Trail' } }]);
    expect(hit).toMatchObject({ kind: 'hike-all', key: 'route:otter', name: 'Otter Trail' });
  });

  it('skips missing layers without throwing', () => {
    expect(gather([park('parks-outline', 0)], ['parks-outline'])).toHaveLength(1);
    expect(gather([], [])).toEqual([]);
  });

  it('gives one hit per layer and key', () => {
    expect(gather([path(0), path(0), path(5)])).toHaveLength(1);
  });

  it('takes a path as under within 8 px, and near beyond', () => {
    expect(gather([path(8)])[0]).toMatchObject({ kind: 'path', under: true, name: 'Contour Path', fact: 'Footpath' });
    expect(gather([path(9, 'paths-bike-only')])[0].under).toBe(false);
  });

  it('gathers a place outline within 8 px only, never as under', () => {
    expect(gather([park('parks-outline', 0)])[0].under).toBe(false);
    expect(gather([park('own-places-outline', 8)])[0].under).toBe(false);
    expect(gather([park('parks-outline', 9)])).toEqual([]);
  });

  it('gathers a place name and fill at the point only, the fill as fill-only', () => {
    expect(gather([park('parks-label', 1), park('parks-fill', 1)])).toEqual([]);
    const [fill] = gather([park('parks-fill', 0)]);
    expect(fill).toMatchObject({ kind: 'place', key: 'place:r1', fillOnly: true, under: true });
    expect(fill.data).toEqual({ name: 'Kirstenbosch', kind: 'garden', ha: 528, osmId: 'r1' });
  });

  it('puts the smallest of nested places first, and skips one with no name', () => {
    const hits = gather([
      park('parks-label', 0, { name: 'Table Mountain', kind: 'national_park', ha: 22000, osm_id: 'r2' }),
      park('parks-label', 0),
      park('parks-label', 0, { name: '', osm_id: 'r3' })
    ]);
    expect(hits.map((h) => h.key)).toEqual(['place:r1', 'place:r2']);
  });

  it('lets a place name at the tap point beat paths, streams and cliffs', () => {
    const hits = gather([
      park('parks-label', 0),
      path(0),
      { layer: 'waterways', px: 0, sourceLayer: 'waterways', properties: { waterway: 'stream' } },
      { layer: 'cliffs-teeth', px: 0, sourceLayer: 'cliffs' }
    ]);
    expect(hits.filter((h) => h.under).map((h) => h.kind)).toEqual(['place']);
    expect(hits).toHaveLength(4);
    expect(decideTap(hits, 'close')).toMatchObject({ kind: 'open', hit: { kind: 'place' } });
  });

  it('lets a path within 8 px beat a place outline', () => {
    expect(decideTap(gather([park('parks-outline', 0), path(6)]), 'close')).toMatchObject({ kind: 'open', hit: { kind: 'path' } });
  });

  it('opens what is under the finger just inside a place\'s boundary, not a list', () => {
    const boundary = [park('parks-fill', 0), park('parks-outline', 5)];
    expect(decideTap(gather([...boundary, path(0)]), 'mid')).toMatchObject({ kind: 'open', hit: { kind: 'path' } });
    const pin = { layer: 'pins', px: 0, properties: { id: 'a', title: 'A' } };
    expect(decideTap(gather([...boundary, pin]), 'mid')).toMatchObject({ kind: 'open', hit: { kind: 'route' } });
  });

  it('does not name a route after a trail segment', () => {
    const [hit] = gather([{ layer: 'area-trails', px: 0, properties: { routeId: 'a', name: 'From Kloof Nek' } }]);
    expect(hit).toMatchObject({ kind: 'route', key: 'route:a', name: '' });
  });

  it('gives gates and water their own kinds by the kind property', () => {
    const hits = gather([
      { layer: 'landmark-gates', px: 0, properties: { kind: 'park-gate', name: 'Gate 1' } },
      { layer: 'pois-gate-dot', px: 0, properties: { kind: 'gate' } },
      { layer: 'pois-water', px: 0, properties: { kind: 'water', name: 'Spring' } },
      { layer: 'pois-waterfall', px: 0, properties: { kind: 'waterfall', name: 'Falls' } },
      { layer: 'pois-trailhead', px: 0, properties: { kind: 'trailhead', name: 'Start' } },
      { layer: 'peaks-major', px: 0, properties: { name: "Devil's Peak", ele: 1000 } }
    ]);
    expect(Object.fromEntries(hits.map((h) => [h.name, h.kind]))).toEqual({
      'Gate 1': 'gate', Gate: 'gate', Spring: 'water', Falls: 'water', Start: 'landmark', "Devil's Peak": 'landmark'
    });
    expect(hits.find((h) => h.name === "Devil's Peak")?.fact).toBe('1000 m');
  });

  it('gives an Explore place and the base landmark under it one key', () => {
    const hits = gather([
      { layer: 'explore-places', px: 0, properties: { name: 'Maclear\'s Beacon', kind: 'peak' } },
      { layer: 'peaks-dot', px: 0, properties: { name: 'Maclear\'s Beacon' } }
    ]);
    expect(new Set(hits.map((h) => h.key)).size).toBe(1);
    expect(hits[0].kind).toBe('explore-place');
  });

  it('reads marks, days, trip, own lines, spots and clusters', () => {
    const at: [number, number] = [19, -34];
    const hits = gather([
      { layer: 'waypoints-dot', px: 0, properties: { id: 7, note: '' } },
      { layer: 'hike-night', px: 0, properties: { kind: 'night', name: 'Night 1 · Hut' }, at },
      { layer: 'hike-day-line', px: 0, properties: { day: 2, from: 'A', to: 'B' } },
      { layer: 'trip-line', px: 0, properties: { id: 'd1', label: 'Day 1' } },
      { layer: 'own-hikes-line', px: 0, properties: { id: 't1', name: 'Sunday', kind: 'hike', chosen: false } },
      { layer: 'own-routes-line', px: 0, properties: { id: 't2', name: 'A plan', kind: 'route', chosen: false } },
      { layer: 'pins-cluster', px: 0, properties: { cluster_id: 3, point_count: 4 }, at }
    ]);
    expect(hits.map((h) => [h.kind, h.key, h.name])).toEqual([
      ['waypoint', 'wp:7', 'Marked spot'],
      ['hike-mark', 'mark:night:Night 1 · Hut@19.00000,-34.00000', 'Night 1 · Hut'],
      ['cluster', 'cluster:3', '4 routes'],
      ['hike-day', 'day:2', 'A to B'],
      ['trip-day', 'trip:d1', 'Day 1'],
      ['own-hike', 'line:t1', 'Sunday'],
      ['own-route', 'line:t2', 'A plan']
    ]);
    expect(hits.find((h) => h.kind === 'cluster')?.data).toEqual({ center: at });
    expect(hits.find((h) => h.kind === 'waypoint')?.data).toEqual({ id: 7 });
  });

  it("counts an own line within 8 px as under the finger, as the path it follows, and the chosen one as one thing", () => {
    const own = (layer: string, px: number) => ({ layer, px, properties: { id: 't1', name: 'Sunday', kind: 'hike', chosen: true } });
    const under = (px: number) => gather([own('own-hikes-line', px)]).map((h) => h.under);
    expect([under(0), under(8), under(9)]).toEqual([[true], [true], [false]]);
    expect(decideTap(gather([own('own-chosen-line', 0), own('own-hikes-line', 0)]), 'close')).toMatchObject({ kind: 'open', hit: { key: 'line:t1' } });
  });

  it('queries once for each box size', () => {
    const { map, queries } = stubMap([path(0), park('parks-label', 0)], ['pins', 'paths', 'parks-label', 'parks-outline']);
    gatherHits(map, AT);
    expect(queries.map((q) => reachOf(q.geometry))).toEqual([0, 8, 22]);
  });

  it('covers the base landmark layers', () => {
    const layers = TAP_SOURCES.flatMap((s) => s.layers);
    for (const id of [...BASE_LANDMARK_LAYERS, 'cliffs-teeth', 'own-places-fill']) expect(layers).toContain(id);
  });

  it('takes another workstream\'s source', () => {
    const own = { layers: ['extra'], hit: (f: MapGeoJSONFeature) => ({ kind: 'trailhead' as const, key: 'x', name: 'X', data: f }) };
    expect(gatherHits(stubMap([{ layer: 'extra', px: 30 }]).map, AT, [own], 40)).toMatchObject([{ layer: 'extra', under: false }]);
  });
});

describe('landmarkKey', () => {
  it("is exported, so another source's landmark merges with the base map's copy of it", () => {
    const own = {
      layers: ['trailheads'],
      hit: (f: MapGeoJSONFeature) => ({ kind: 'trailhead' as const, key: landmarkKey(f, 'trailhead'), name: 'Constantia Nek', data: f })
    };
    const drawn: Drawn[] = [
      { layer: 'pois-trailhead', px: 0, properties: { name: 'Constantia Nek', kind: 'trailhead' } },
      { layer: 'trailheads', px: 0, properties: { name: 'Constantia Nek' } }
    ];
    const hits = gatherHits(stubMap(drawn).map, AT, [...TAP_SOURCES, own]);
    expect(new Set(hits.map((x) => x.key))).toEqual(new Set(['lm:constantia nek']));
    expect(decideTap(hits, 'close')).toMatchObject({ kind: 'open' });
  });
});

describe('the trailheads layer', () => {
  const own = (properties: Record<string, unknown>): Drawn => ({ layer: 'trailheads', px: 0, properties: { id: 'neck', name: 'Constantia Nek', ...properties } });
  const hitsOf = (...drawn: Drawn[]) => gatherHits(stubMap(drawn).map, AT);

  it("stands for the base map's landmark of the same name, so its card opens", () => {
    const hits = hitsOf({ layer: 'pois-trailhead', px: 0, properties: { name: 'Constantia Nek', kind: 'trailhead' } }, own({}));
    expect(decideTap(hits, 'close')).toMatchObject({ kind: 'open', hit: { kind: 'trailhead', layer: 'trailheads' } });
  });

  it('merges with a landmark it names by another name', () => {
    const hits = hitsOf(
      { layer: 'landmark-gates', px: 0, properties: { name: "Gate 1", kind: 'park-gate' } },
      own({ name: 'Kirstenbosch Gate 1', landmark: 'Gate 1' })
    );
    expect(new Set(hits.map((h) => h.key))).toEqual(new Set(['lm:gate 1']));
    expect(decideTap(hits, 'close')).toMatchObject({ kind: 'open', hit: { kind: 'trailhead', name: 'Kirstenbosch Gate 1' } });
  });

  it("takes the place of the base map's unnamed car park under it", () => {
    const hits = hitsOf({ layer: 'pois-trailhead-dot', px: 0, properties: { kind: 'trailhead' } }, own({}));
    expect(hits.map((h) => h.layer)).toEqual(['trailheads']);
  });
});

describe('decideAt', () => {
  const at = (drawn: Drawn[], zoom: number, openHike: string | null = null, regionBoxes = false) => {
    const { map } = stubMap(drawn);
    return decideAt({ ...(map as object), getZoom: () => zoom } as never, AT, openHike, regionBoxes);
  };
  const tmnp = park('parks-fill', 0, { name: 'Table Mountain National Park', osm_id: 'r2', ha: 25000 });

  it("out, a place's ground opens the place; closer in it opens nothing", () => {
    expect(at([tmnp], 10)).toMatchObject({ kind: 'open', hit: { kind: 'place', name: 'Table Mountain National Park' } });
    expect(at([tmnp], 12)).toEqual({ kind: 'none' });
  });

  it("an area's wash over a place's ground is the area's: the place's fill does not answer", () => {
    expect(at([tmnp, { layer: 'area-fill', px: 0, properties: { areaId: 'table-mountain' } }], 10)).toEqual({ kind: 'none' });
    // Its name still does.
    expect(at([park('parks-label', 0), park('parks-fill', 0), { layer: 'area-fill', px: 0 }], 10))
      .toMatchObject({ kind: 'open', hit: { kind: 'place', name: 'Kirstenbosch' } });
  });

  it("on an area's wash only what is under the finger answers: a pin, landmark or line only near does not (R21)", () => {
    const wash: Drawn = { layer: 'area-fill', px: 0, properties: { areaId: 'table-mountain' } };
    const near: Drawn[] = [
      { layer: 'pins', px: 15, properties: { id: 'a', title: 'A' } },
      { layer: 'peaks-dot', px: 10, properties: { name: 'Maclear Beacon' } },
      { layer: 'area-trails', px: 12, properties: { routeId: 'b' } },
      park('parks-label', 5)
    ];
    expect(at([wash, ...near], 12)).toEqual({ kind: 'none' });
    expect(at([wash, ...near], 10)).toEqual({ kind: 'none' });
    // Under the finger, it still takes the tap.
    expect(at([wash, { layer: 'pins', px: 0, properties: { id: 'a', title: 'A' } }, ...near], 12))
      .toMatchObject({ kind: 'open', hit: { key: 'route:a' } });
    // With no wash, the near pin and the rest still answer.
    expect(at(near, 12)).not.toEqual({ kind: 'none' });
  });

  it("on the country view a region's box is treated as under: only what is under the finger answers", () => {
    const box: Drawn = { layer: 'region-outline-fill', px: 0, properties: { id: 'cape-peninsula' } };
    const pin: Drawn = { layer: 'pins', px: 15, properties: { id: 'a', title: 'A' } };
    expect(at([box, pin], 8, null, true)).toEqual({ kind: 'none' });
    expect(at([box, { ...pin, px: 0 }], 8, null, true)).toMatchObject({ kind: 'open', hit: { key: 'route:a' } });
    // From the handover zoom the box gives way, and when the box does not take taps (an area entered).
    expect(at([box, pin], 9, null, true)).toMatchObject({ kind: 'open', hit: { key: 'route:a' } });
    expect(at([box, pin], 8, null, false)).toMatchObject({ kind: 'open', hit: { key: 'route:a' } });
  });

  it("the open hike's own pin yields to its day line under the finger", () => {
    const drawn: Drawn[] = [
      { layer: 'pins', px: 0, properties: { id: 'otter', title: 'Otter Trail' } },
      { layer: 'hike-day-line', px: 0, properties: { day: 2, from: 'Ngubu', to: 'Scott' } }
    ];
    expect(at(drawn, 12, 'otter')).toMatchObject({ kind: 'open', hit: { kind: 'hike-day' } });
    // Another route's pin there is drawn over the day line, and opens.
    expect(at(drawn, 12, null)).toMatchObject({ kind: 'open', hit: { kind: 'route' } });
  });

  it('decides in the zoom band the map is at', () => {
    const drawn: Drawn[] = [
      { layer: 'area-trails', px: 0, properties: { routeId: 'a' } },
      path(0)
    ];
    // Mid, the route's line is what was aimed at over its path (R20); close, paths come first.
    expect(at(drawn, 12)).toMatchObject({ kind: 'open', hit: { kind: 'route', layer: 'area-trails' } });
    expect(at(drawn, 15)).toMatchObject({ kind: 'choose', hits: [{ kind: 'path' }, { kind: 'route' }] });
  });
});
