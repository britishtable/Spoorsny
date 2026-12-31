import 'fake-indexeddb/auto';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { importOpened, openedTrack } from './opened';
import { deleteRoute } from '$lib/library/routes';
import { loadTracks, savedTracks } from './store';

const GPX = `<gpx><trk><name>From WhatsApp</name><trkseg><trkpt lat="-33.9" lon="18.4"/><trkpt lat="-33.91" lon="18.4"/></trkseg></trk></gpx>`;
const TWO = `<gpx><trk><name>A</name><trkseg><trkpt lat="1" lon="1"/><trkpt lat="1.1" lon="1"/></trkseg></trk><trk><name>B</name><trkseg><trkpt lat="2" lon="2"/><trkpt lat="2.1" lon="2"/></trkseg></trk></gpx>`;

beforeEach(async () => {
  openedTrack.set(null);
  await loadTracks();
  for (const t of get(savedTracks)) await deleteRoute(t.id);
});

describe('a file opened from another app', () => {
  it('is imported, and Routes to follow is asked to open it', async () => {
    const go = vi.fn();
    await importOpened({ name: 'walk.gpx', text: GPX }, go);
    const [t] = get(savedTracks);
    expect(t).toMatchObject({ name: 'From WhatsApp', source: 'imported' });
    // Nothing to say, which takes away what was said of a file before it.
    expect(get(openedTrack)).toEqual({});
    expect(go).toHaveBeenCalledWith(`/routes?id=${t.id}`);
  });

  it('with several routes is imported whole, and says how many', async () => {
    await importOpened({ name: 'trip.gpx', text: TWO }, vi.fn());
    expect(get(savedTracks)).toHaveLength(2);
    expect(get(openedTrack)).toEqual({ note: 'Imported 2 routes.' });
  });

  it('that is not GPX says why, on Routes to follow, and imports nothing', async () => {
    const go = vi.fn();
    await importOpened({ name: 'photo.jpg', text: 'JFIF' }, go);
    expect(get(savedTracks)).toEqual([]);
    expect(get(openedTrack)).toEqual({ problem: "This isn't a GPX file." });
    expect(go).toHaveBeenCalledWith('/routes');
  });

  it('that was too big or could not be read says so', async () => {
    await importOpened({ name: 'huge.gpx', tooBig: true }, vi.fn());
    expect(get(openedTrack)).toEqual({ problem: 'This file is too big to import (20 MB at most).' });
    await importOpened({ name: 'gone.gpx' }, vi.fn());
    expect(get(openedTrack)).toEqual({ problem: "Couldn't read that file. Try opening it again." });
  });
});
