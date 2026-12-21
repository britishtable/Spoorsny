import { describe, it, expect, vi } from 'vitest';
import type { Landmark } from '$lib/map/landmarks';
import { areaPlaces, exploreGroups, firstSentence, kindPlural, listedOnce, loadWriteUps, placesInShape, readAreaShapes, toggleKind, shapeCentre, parkRows, loadParks } from './explore';
import type { PlaceEntry } from '$lib/map/places';

const place = (name: string, kind: string, lon = 0, lat = 0, text = `${name} is here.`): Landmark => ({
  name, kind, lon, lat, text, sources: [{ title: 't', url: 'https://x.test/' }]
});

describe('exploreGroups', () => {
  it('groups by kind with history first, then caves, waterfalls and the rest in their order', () => {
    const groups = exploreGroups(
      [place('P', 'peak'), place('C', 'cave'), place('H', 'history'), place('W', 'waterfall'), place('U', 'hut')],
      [0, 0]
    );
    expect(groups.map((g) => g.kind)).toEqual(['history', 'cave', 'waterfall', 'hut', 'peak']);
    expect(groups.map((g) => g.label)).toEqual(['History', 'Caves', 'Waterfalls', 'Huts', 'Peaks']);
  });

  it('lists rock formations (the Maltese Cross, the Wolfberg Arch) among the places gone out of the way for, before viewpoints and huts', () => {
    const groups = exploreGroups([place('U', 'hut'), place('V', 'viewpoint'), place('Maltese Cross', 'rock'), place('W', 'waterfall')], [0, 0]);
    expect(groups.map((g) => g.kind)).toEqual(['waterfall', 'rock', 'viewpoint', 'hut']);
    expect(groups[1].label).toBe('Rock formations');
  });

  it('orders a kind nearest the centre first, then by name', () => {
    const groups = exploreGroups(
      [place('Far', 'cave', 0.3, 0), place('Near', 'cave', 0.01, 0), place('B', 'cave', 0.1, 0), place('A', 'cave', -0.1, 0)],
      [0, 0]
    );
    expect(groups[0].places.map((p) => p.name)).toEqual(['Near', 'A', 'B', 'Far']);
  });

  it('puts a kind it has no order for after the known ones, and still names it', () => {
    const groups = exploreGroups([place('X', 'spaceport'), place('H', 'history')], [0, 0]);
    expect(groups.map((g) => g.kind)).toEqual(['history', 'spaceport']);
    expect(groups[1].label).toBe('Other places');
  });

  it('is empty for no places', () => expect(exploreGroups([], [0, 0])).toEqual([]));
});

describe('kindPlural', () => {
  it.each([
    ['history', 'History'], ['cave', 'Caves'], ['hut', 'Huts'], ['pass', 'Passes'], ['camp', 'Campsites'],
    ['place', 'Named places'], ['water', 'Water'], ['rock', 'Rock formations'], ['nonsense', 'Other places']
  ])('%s is %s', (k, label) => expect(kindPlural(k)).toBe(label));
});

describe('placesInShape', () => {
  const square = [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]];
  it('keeps only the places inside any of the rings', () => {
    const inside = place('In', 'cave', 0.5, 0.5);
    const outside = place('Out', 'cave', 1.5, 0.5);
    const second = place('Second', 'cave', 5.5, 5.5);
    const rings = [...square, [[5, 5], [6, 5], [6, 6], [5, 6], [5, 5]]];
    expect(placesInShape([inside, outside, second], rings)).toEqual([inside, second]);
  });
  it('with no rings, keeps nothing', () => expect(placesInShape([place('In', 'cave', 0.5, 0.5)], [])).toEqual([]));
});

describe('toggleKind', () => {
  it('turns a shown kind off and a hidden one back on, kept sorted', () => {
    expect(toggleKind([], 'peak')).toEqual(['peak']);
    expect(toggleKind(['peak'], 'cave')).toEqual(['cave', 'peak']);
    expect(toggleKind(['cave', 'peak'], 'peak')).toEqual(['cave']);
  });
});

describe('firstSentence', () => {
  it.each([
    ['A ruined fort. Built in 1781 by the Dutch.', 'A ruined fort.'],
    ['One sentence only', 'One sentence only'],
    ['Named for St. James, the saint. More here.', 'Named for St. James, the saint.'],
    ['Built c. 1890 by farmers. Later restored.', 'Built c. 1890 by farmers.'],
    ['  Padded.   Next one.', 'Padded.'],
    ['Ends with a question? Yes it does.', 'Ends with a question?'],
    ['', '']
  ])('%j -> %j', (text, want) => expect(firstSentence(text)).toBe(want));
});

describe('shapeCentre', () => {
  it('is the middle of the rings given', () => expect(shapeCentre([[[0, 0], [2, 0], [2, 4], [0, 4]]])).toEqual([1, 2]));
  it('is null for none', () => expect(shapeCentre([])).toBeNull());
});

describe('loadWriteUps', () => {
  it("reads each region's file, and a file that cannot be read is an empty list", async () => {
    const fetchFn = vi.fn(async (url: string) => {
      if (url.includes('hex-river')) throw new Error('offline');
      if (url.includes('cederberg')) return new Response('nope', { status: 404 });
      return new Response(JSON.stringify({ landmarks: [place('A', 'cave')] }));
    });
    const out = await loadWriteUps(fetchFn as unknown as typeof fetch, '/b', ['cape-town', 'hex-river', 'cederberg']);
    expect(fetchFn).toHaveBeenCalledWith('/b/data/landmarks-cape-town.json');
    expect(out['cape-town'].map((p) => p.name)).toEqual(['A']);
    expect(out['hex-river']).toEqual([]);
    expect(out.cederberg).toEqual([]);
  });
});

describe('the places listed in an entered area', () => {
  const here = [place('In', 'hut', 0.5, 0.5), place('Out', 'hut', 5, 5)];
  const ring = [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]];
  const area = { id: 'a', name: 'The Area' };

  it("are those inside its shape, under the area's name", () =>
    expect(areaPlaces(here, area, ring, false)).toEqual({ places: [here[0]], area }));

  it('wait for the shapes, and for the write-ups', () => {
    expect(areaPlaces(here, area, null, false)).toEqual({ places: null, area });
    expect(areaPlaces(null, area, ring, false)).toEqual({ places: null, area });
  });

  it("are the region's, its name dropped from the heading, when the shapes cannot be read", () =>
    expect(areaPlaces(here, area, null, true)).toEqual({ places: here, area: null }));

  it("are the region's outside an area", () => expect(areaPlaces(here, null, null, false)).toEqual({ places: here, area: null }));
});

describe('reading the area shapes', () => {
  const ok = { ok: true, json: async () => ({ type: 'FeatureCollection', features: [] }) } as Response;
  const bad = { ok: false, status: 500, json: async () => ({}) } as Response;

  it('asks once more after a failure', async () => {
    const get = vi.fn().mockResolvedValueOnce(bad).mockResolvedValueOnce(ok);
    expect(await readAreaShapes('u', get)).toEqual({ type: 'FeatureCollection', features: [] });
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('gives up, with null, after a second failure', async () => {
    const get = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(bad);
    expect(await readAreaShapes('u', get)).toBeNull();
    expect(get).toHaveBeenCalledTimes(2);
  });
});

describe('a place written up twice', () => {
  it('is listed once when two points share its name and words, and twice when the words differ', () => {
    const a = place('Cape Point', 'history', 18.48442, -34.35, 'Same words.');
    const b = place('Cape Point', 'viewpoint', 18.49498, -34.35, 'Same words.');
    const c = place('Cape Point', 'history', 18.5, -34.35, 'Other words.');
    expect(listedOnce([a, b])).toEqual([a]);
    expect(listedOnce([a, b, c])).toEqual([a, c]);
    const groups = exploreGroups([a, b], [18.48, -34.35]);
    expect(groups.flatMap((g) => g.places)).toEqual([a]);
  });
});

describe("Explore's Places group", () => {
  const entry = (name: string, over: Partial<PlaceEntry> = {}): PlaceEntry => ({
    id: name, name, kind: 'forest', about: `${name} is a forest.`, centre: [18.4, -34], lz: 11,
    sources: [{ title: 's', url: 'https://x.test/' }], checked: '2026-12-21', ...over
  });

  it('comes first and holds every entry, sorted by name', () => {
    const parks = parkRows([entry('Tokai Forest'), entry('Cecilia Forest'), entry('Newlands Forest')]);
    const groups = exploreGroups([place('H', 'history'), place('N', 'place')], [0, 0], parks);
    expect(groups.map((g) => g.label)).toEqual(['Places', 'History', 'Named places']);
    expect(groups[0].places.map((p) => p.name)).toEqual(['Cecilia Forest', 'Newlands Forest', 'Tokai Forest']);
  });
  it('is not there with no entries', () =>
    expect(exploreGroups([place('H', 'history')], [0, 0], parkRows([])).map((g) => g.label)).toEqual(['History']));
  it('a row stands at the centre, says what is written, and keeps its entry', () => {
    const e = entry('Cecilia Forest');
    expect(parkRows([e])).toEqual([{ name: e.name, kind: 'forest', lon: 18.4, lat: -34, text: e.about, sources: e.sources, park: e }]);
  });
  it("reads every region's entries; a file that cannot be read is an empty list", async () => {
    const got = await loadParks(
      (async (url: string) => (url === '/b/data/places-a.json' ? { ok: true, json: async () => ({ places: [entry('A')] }) } : { ok: false })) as unknown as typeof fetch,
      '/b', ['a', 'z']
    );
    expect(got.a.map((p) => p.name)).toEqual(['A']);
    expect(got.z).toEqual([]);
  });
});
