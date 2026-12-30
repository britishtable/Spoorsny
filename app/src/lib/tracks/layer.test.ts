import { describe, expect, it } from 'vitest';
import { addAreaLayers } from '$lib/map/area-layers';
import { buildStyle } from '$lib/map/style';
import { REGIONS } from '$lib/map/region';
import { addOwnLines, framing, HIKE_LINE_COLOUR, myTrackLayers, OWN_LINE_LAYERS, trackOnMap, trackRegion, tracksGeoJson } from './layer';
import type { SavedTrack } from './store';
import { LAYER_GROUPS, GROUP_INFO, DEFAULT_VISIBILITY } from '$lib/map/layer-groups';
import { GUIDE_COLOUR } from '$lib/map/guidance';

const track = (over: Partial<SavedTrack>): SavedTrack => ({
  id: 'a', name: 'A', source: 'imported', addedAt: 1, distanceM: 0, ascentM: null, startedAt: null, endedAt: null,
  bbox: [18.4, -34, 18.41, -33.99], visible: true, movingS: null, updatedAt: '2026-12-21T00:00:00.000Z',
  deleted: false, owner: null, pending: false, uploaded: true,
  segments: [[[18.4, -34, null, null], [18.41, -33.99, 10, 5]]], marks: [], ...over
});

const hike = () => 'hike' as const;

describe('saved tracks on the map', () => {
  it('draws each visible track as one feature of its segments, never joining them', () => {
    const fc = tracksGeoJson([
      track({ segments: [[[1, 1, null, null], [2, 2, null, null]], [[5, 5, null, null], [6, 6, 3, null]]] }),
      track({ id: 'b', visible: false })
    ], hike);
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0].properties).toEqual({ id: 'a', name: 'A', kind: 'hike', chosen: false });
    expect(fc.features[0].geometry).toEqual({ type: 'MultiLineString', coordinates: [[[1, 1], [2, 2]], [[5, 5], [6, 6]]] });
  });

  it('draws a track’s marks as named points', () => {
    const fc = tracksGeoJson([track({ marks: [{ lon: 18.4, lat: -34, name: 'Hut' }] })], hike);
    expect(fc.features[1]).toEqual({
      type: 'Feature', properties: { id: 'a', mark: 'Hut' }, geometry: { type: 'Point', coordinates: [18.4, -34] }
    });
  });

  it('thins a very long track for drawing, keeping both ends', () => {
    const long = Array.from({ length: 12_001 }, (_, i): [number, number, null, null] => [18 + i * 1e-5, -34, null, null]);
    const line = (tracksGeoJson([track({ segments: [long] })], hike).features[0].geometry as GeoJSON.MultiLineString).coordinates[0];
    expect(line.length).toBeLessThanOrEqual(5001);
    expect(line.length).toBeGreaterThan(3000);
    expect(line[0]).toEqual([18, -34]);
    expect(line.at(-1)).toEqual([long.at(-1)![0], -34]);
  });

  it('says which mapped region a track lies in, by its middle', () => {
    expect(trackRegion(track({ bbox: [18.40, -33.98, 18.42, -33.95] }))?.id).toBe('cape-town');
    expect(trackRegion(track({ bbox: [19.30, -33.52, 19.43, -33.48] }))?.id).toBe('hex-river');
    expect(trackRegion(track({ bbox: [28.0, -26.2, 28.1, -26.1] }))).toBeNull();
  });

  it('says whether the map can show a track at all: anywhere on the country map, by its middle', () => {
    // The Drakensberg: in no region, on the country map.
    expect(trackOnMap(track({ bbox: [29.2, -29.1, 29.4, -28.9] }))).toBe(true);
    expect(trackOnMap(track({ bbox: [18.40, -33.98, 18.42, -33.95] }))).toBe(true);
    // Namibia, north of the box.
    expect(trackOnMap(track({ bbox: [16.0, -19.5, 16.2, -19.3] }))).toBe(false);
    // Its middle inside, a corner outside.
    expect(trackOnMap(track({ bbox: [34.0, -25.0, 36.0, -24.0] }))).toBe(true);
    expect(trackOnMap(track({ bbox: [35.0, -25.0, 37.0, -24.0] }))).toBe(false);
  });

  it("tells a hike's line from a route's, marks only the chosen one, and leaves out what is neither", () => {
    const kinds = new Map([['a', 'hike'], ['b', 'hike'], ['c', 'route']] as const);
    const all = ['a', 'b', 'c', 'd'].map((id) => track({ id, name: id, marks: [{ lon: 18.4, lat: -34, name: `${id} spot` }] }));
    const drawn = (chosen?: string | null) => tracksGeoJson(all, (id) => kinds.get(id as 'a') ?? null, chosen).features;
    const lines = (chosen?: string | null) =>
      drawn(chosen).flatMap(({ properties: p }) => (p?.name ? [[p.id, p.kind, p.chosen]] : []));
    expect(lines()).toEqual([['a', 'hike', false], ['b', 'hike', false], ['c', 'route', false]]);
    expect(lines('b')).toEqual([['a', 'hike', false], ['b', 'hike', true], ['c', 'route', false]]);
    expect(lines('c').map((l) => l[2])).toEqual([false, false, true]);
    expect(drawn().flatMap((f) => f.properties?.mark ?? [])).toEqual(['a spot', 'b spot', 'c spot']);
  });

  it('draws hikes thin and green, the chosen one thicker on a pale casing, and routes to follow dotted', () => {
    const layers = myTrackLayers();
    expect(layers.map((l) => l.id)).toEqual([...OWN_LINE_LAYERS]);
    const paint = (id: string) => layers.find((l) => l.id === id)!.paint as Record<string, unknown>;
    expect(paint('own-hikes-line')).toEqual({ 'line-color': '#2f5d4e', 'line-width': 2.4, 'line-opacity': 0.7 });
    expect(paint('own-chosen-line')).toEqual({ 'line-color': '#2f5d4e', 'line-width': 4.2, 'line-opacity': 1 });
    expect(paint('own-chosen-casing')).toMatchObject({ 'line-color': '#fafaf7' });
    expect(paint('own-routes-line')).toMatchObject({
      'line-color': '#1b2420', 'line-width': ['case', ['get', 'chosen'], 4.2, 2.6], 'line-dasharray': [0.8, 2.4]
    });
    // Round ends would make the dots dashes.
    expect(layers.find((l) => l.id === 'own-routes-line')!.layout).toMatchObject({ 'line-cap': 'butt' });
    expect(JSON.stringify(layers)).not.toContain('#7c3aed');
  });

  it.each(REGIONS.map((r) => [r.id, r] as const))("puts them under the names of the map of %s, and over the written routes' lines", (_, region) => {
    const layers = buildStyle('selfhosted', '', region).layers.slice();
    const map = {
      addSource() {},
      getSource: () => ({}),
      getLayer: (id: string) => layers.find((l) => l.id === id),
      getStyle: () => ({ layers }),
      addLayer(l: (typeof layers)[number], before?: string) { layers.splice(before ? layers.findIndex((x) => x.id === before) : layers.length, 0, l); },
      moveLayer(id: string, before?: string) { this.addLayer(layers.splice(layers.findIndex((l) => l.id === id), 1)[0], before); }
    };
    addAreaLayers(map as never, { washes: [], enteredArea: null, areaColors: {}, areaNames: {}, washMaxZoom: 11, trailColors: {}, trailNames: {} });
    addOwnLines(map as never, tracksGeoJson([], hike));
    const at = (id: string) => layers.findIndex((l) => l.id === id);
    const named = layers.findIndex((l) => l.type === 'symbol' && l.source !== 'route-lines' && l.layout?.['text-field'] !== undefined);
    const lines = OWN_LINE_LAYERS.slice(0, 4).map(at);
    expect(lines).toEqual([...lines].sort((a, b) => a - b));
    // Wider than a hike's line, which may run along one: over it they would hide it.
    for (const id of ['paths', 'area-trails', 'route-line', 'route-line-active']) {
      expect(at(id)).toBeGreaterThan(-1);
      expect(at(id)).toBeLessThan(lines[0]);
    }
    expect(lines[3]).toBeLessThan(named);
    expect(at('my-tracks-mark-label')).toBe(layers.length - 1);
  });

  it('has its own colour and a switch in Layers, on from the start', () => {
    expect(HIKE_LINE_COLOUR).not.toBe(GUIDE_COLOUR);
    expect(LAYER_GROUPS.myTracks).toEqual([...OWN_LINE_LAYERS]);
    expect(GROUP_INFO.myTracks).toMatchObject({ label: 'Hikes and routes to follow', section: 'Lines', swatch: `line:${HIKE_LINE_COLOUR}` });
    expect(GROUP_INFO.myTracks.help).not.toMatch(/track/i);
    expect(DEFAULT_VISIBILITY.myTracks).toBe(true);
  });
});

describe('framing several tracks', () => {
  const town = track({ bbox: [18.40, -33.98, 18.42, -33.95] });
  const hex = track({ bbox: [19.30, -33.52, 19.43, -33.48] });
  const abroad = track({ bbox: [2.3, 48.8, 2.4, 48.9] });

  it('is the box round them all, in the region they share', () => {
    const f = framing([town, track({ bbox: [18.38, -33.96, 18.41, -33.94] })]);
    expect(f?.bbox).toEqual([18.38, -33.98, 18.42, -33.94]);
    expect(f?.region?.id).toBe('cape-town');
  });
  it('is in no one region when they are in two', () => {
    expect(framing([town, hex])).toEqual({ bbox: [18.40, -33.98, 19.43, -33.48], region: null });
  });
  it('leaves out one the map cannot show, and is nothing with none it can', () => {
    expect(framing([abroad, town])?.bbox).toEqual(town.bbox);
    expect(framing([abroad])).toBeNull();
    expect(framing([])).toBeNull();
  });
});
