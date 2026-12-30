import { describe, expect, it } from 'vitest';
import { framing, MY_TRACK_LAYERS, TRACK_COLOUR, trackOnMap, trackRegion, tracksGeoJson } from './layer';
import type { SavedTrack } from './store';
import { LAYER_GROUPS, GROUP_INFO, DEFAULT_VISIBILITY } from '$lib/map/layer-groups';
import { GUIDE_COLOUR } from '$lib/map/guidance';

const track = (over: Partial<SavedTrack>): SavedTrack => ({
  id: 'a', name: 'A', source: 'imported', addedAt: 1, distanceM: 0, ascentM: null, startedAt: null, endedAt: null,
  bbox: [18.4, -34, 18.41, -33.99], visible: true, movingS: null, updatedAt: '2026-12-21T00:00:00.000Z',
  deleted: false, owner: null, pending: false, uploaded: true,
  segments: [[[18.4, -34, null, null], [18.41, -33.99, 10, 5]]], marks: [], ...over
});

describe('saved tracks on the map', () => {
  it('draws each visible track as one feature of its segments, never joining them', () => {
    const fc = tracksGeoJson([
      track({ segments: [[[1, 1, null, null], [2, 2, null, null]], [[5, 5, null, null], [6, 6, 3, null]]] }),
      track({ id: 'b', visible: false })
    ]);
    expect(fc.features).toHaveLength(1);
    expect(fc.features[0].properties).toEqual({ id: 'a', name: 'A' });
    expect(fc.features[0].geometry).toEqual({ type: 'MultiLineString', coordinates: [[[1, 1], [2, 2]], [[5, 5], [6, 6]]] });
  });

  it('draws a track’s marks as named points', () => {
    const fc = tracksGeoJson([track({ marks: [{ lon: 18.4, lat: -34, name: 'Hut' }] })]);
    expect(fc.features[1]).toEqual({
      type: 'Feature', properties: { id: 'a', mark: 'Hut' }, geometry: { type: 'Point', coordinates: [18.4, -34] }
    });
  });

  it('thins a very long track for drawing, keeping both ends', () => {
    const long = Array.from({ length: 12_001 }, (_, i): [number, number, null, null] => [18 + i * 1e-5, -34, null, null]);
    const line = (tracksGeoJson([track({ segments: [long] })]).features[0].geometry as GeoJSON.MultiLineString).coordinates[0];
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

  it('has its own colour and a switch in Layers, on from the start', () => {
    expect(TRACK_COLOUR).not.toBe(GUIDE_COLOUR);
    expect(LAYER_GROUPS.myTracks).toEqual([...MY_TRACK_LAYERS]);
    expect(GROUP_INFO.myTracks).toMatchObject({ label: 'My tracks', section: 'Lines', swatch: `line:${TRACK_COLOUR}` });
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
