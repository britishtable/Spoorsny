import { describe, expect, it } from 'vitest';
import type { Hike } from '$lib/data/types';
import type { SavedTrack } from '$lib/tracks/store';
import { HIKE_LINE_COLOUR } from '$lib/tracks/layer';
import type { Photo } from './store';
import { PHOTO_PIN_LAYERS, PHOTO_PINS_SOURCE, photoPinLayers, photoPinsGeoJson } from './layer';

const track = (id: string, over: Partial<SavedTrack> = {}): SavedTrack => ({
  id, name: id, source: 'recorded', addedAt: 1, distanceM: 0, ascentM: null, startedAt: null, endedAt: null,
  bbox: [18.4, -34, 18.41, -33.99], visible: true, movingS: null, updatedAt: '2026-12-21T00:00:00.000Z',
  deleted: false, owner: null, pending: false, uploaded: true, segments: [[[18.4, -34, null, null]]], marks: [], ...over,
});

const hike = (id: string, trackId: string | null, over: Partial<Hike> = {}): Hike => ({
  id, routeId: null, title: 'T', description: '', hideEnds: false, date: '2026-12-21', notes: '',
  line: trackId === null ? null : { fileId: trackId, source: 'recorded', startedAt: null, endedAt: null, bbox: [18.4, -34, 18.41, -33.99], uploaded: true },
  distanceM: null, ascentM: null, movingS: null, visible: true,
  visibility: 'FRIENDS', notesVisibility: 'PRIVATE', startedAt: null, finishedAt: null,
  updatedAt: '2026-12-21T00:00:00.000Z', deleted: false, owner: null, pending: false, ...over,
});

const photo = (id: string, hikeId: string, over: Partial<Photo> = {}): Photo => ({
  id, hikeId, description: '', takenAt: null, pin: { lon: 18.405, lat: -33.995, alongM: 10 }, width: 4, height: 3,
  addedAt: 1, updatedAt: '2026-12-21T00:00:00.000Z', deleted: false, owner: null, pending: false, uploaded: true,
  hasFull: true, hasThumb: true, ...over,
} as Photo);

describe('photo pins', () => {
  it('only pinned, live photos of hikes shown on the map appear, with id and trackId', () => {
    const fc = photoPinsGeoJson(
      [
        photo('p1', 'h1'),
        photo('unpinned', 'h1', { pin: null }),
        photo('gone', 'h1', { deleted: true }),
        photo('hidden', 'h2'),
        photo('notrack', 'h3'),
        photo('nohike', 'h9'),
        photo('deadhike', 'h4'),
      ],
      [hike('h1', 't1'), hike('h2', 't2'), hike('h3', null), hike('h4', 't1', { deleted: true })],
      [track('t1'), track('t2', { visible: false })],
    );
    expect(fc.features).toEqual([
      { type: 'Feature', properties: { id: 'p1', trackId: 't1' }, geometry: { type: 'Point', coordinates: [18.405, -33.995] } },
    ]);
  });

  it('a line that is not on this device shows no pins', () => {
    expect(photoPinsGeoJson([photo('p1', 'h1')], [hike('h1', 't1')], []).features).toEqual([]);
  });

  it("draws white circles ringed in the colour of a hike's line from zoom 11", () => {
    const layers = photoPinLayers();
    expect(layers.map((l) => l.id)).toEqual([...PHOTO_PIN_LAYERS]);
    for (const l of layers) {
      expect(l.type).toBe('circle');
      expect((l as { source: string }).source).toBe(PHOTO_PINS_SOURCE);
      expect(l.minzoom).toBe(11);
    }
    const pin = layers.find((l) => l.id === 'photo-pins')! as { paint: Record<string, unknown> };
    expect(pin.paint['circle-color']).toBe('#ffffff');
    expect(pin.paint['circle-stroke-color']).toBe(HIKE_LINE_COLOUR);
  });
});
