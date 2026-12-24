import { describe, expect, it } from 'vitest';
import raw from '../../../../data/landmarks-hex-river.json?raw';
import rawCape from '../../../../data/landmarks-cape-town.json?raw';
import rawCederberg from '../../../../data/landmarks-cederberg.json?raw';
import rawCederbergNames from '../../../../data/map-names-cederberg.json?raw';
import { kindLabel, landmarkFor, landmarkPopup, type Landmark } from './landmarks';
import { regionById } from './region';

const data = JSON.parse(raw) as { landmarks: Landmark[] };

const files = [
  ['hex-river', data],
  ['cape-town', JSON.parse(rawCape) as { landmarks: Landmark[] }]
] as const;
const KINDS = ['hut', 'peak', 'pass', 'saddle', 'cave', 'river', 'place', 'cliff', 'viewpoint', 'water', 'camp', 'range', 'waterfall', 'history', 'trailhead', 'kloof'];

describe.each(files)('data/landmarks-%s.json', (region, file) => {
  it.each(file.landmarks.map((l) => [l.name, l] as const))('%s has a kind the map can tap', (_, l) => {
    expect(KINDS).toContain(l.kind);
  });
  it.each(file.landmarks.map((l) => [l.name, l] as const))('%s has text, sources and a place in the region', (_, l) => {
    expect(l.text.length).toBeGreaterThan(20);
    expect(l.sources.length).toBeGreaterThan(0);
    for (const s of l.sources) expect(s.url).toMatch(/^https?:\/\//);
    const b = regionById(region).bbox;
    expect(l.lon).toBeGreaterThanOrEqual(b.west);
    expect(l.lon).toBeLessThanOrEqual(b.east);
    expect(l.lat).toBeGreaterThanOrEqual(b.south);
    expect(l.lat).toBeLessThanOrEqual(b.north);
  });
});

describe('data/landmarks-cape-town.json trailheads', () => {
  const cape = (JSON.parse(rawCape) as { landmarks: Landmark[] }).landmarks;
  const heads = cape.filter((l) => l.kind === 'trailhead');

  it('has the parking and start for the most-walked routes', () => {
    expect(heads.length).toBeGreaterThanOrEqual(12);
    for (const name of ['Platteklip Gorge parking', "Lion's Head parking", 'Constantia Nek parking', 'Silvermine Dam parking']) {
      expect(heads.map((l) => l.name)).toContain(name);
    }
  });

  it.each(heads.map((l) => [l.name, l] as const))(
    '%s says where to start from a Mountain Meanders page, and stands on the OpenStreetMap car park it cites',
    (_, l) => {
      expect(l.sources.some((s) => s.url.startsWith('https://sites.google.com/site/mountainmeanderswiki/'))).toBe(true);
      expect(l.position).toMatch(/^https:\/\/www\.openstreetmap\.org\/(node|way)\/\d+$/);
      expect(l.sources.map((s) => s.url)).toContain(l.position);
      for (const s of l.sources) expect(s.url).not.toMatch(/darklife|alltrails/i);
    }
  );

  it('never sends a reader to a start the app will not draw a line from: the Silvermine circuit runs on closed paths', () => {
    const dam = heads.find((l) => l.name === 'Silvermine Dam parking')!;
    expect(dam.sources.map((s) => s.url).join(' ')).not.toContain('circuit-of-the-ridges');
    expect(dam.text).not.toMatch(/Steenberg Ridge/);
  });

  it('matches a tapped car park to its trailhead, and never to a neighbouring one', () => {
    const lower = heads.find((l) => l.name === 'Lower Cable Station parking')!;
    expect(landmarkFor(cape, { lon: lower.lon, lat: lower.lat, kind: 'trailhead' })).toBe(lower);
    for (const a of heads) for (const b of heads) {
      if (a !== b) expect(Math.hypot((a.lon - b.lon) * 92_000, (a.lat - b.lat) * 111_000)).toBeGreaterThan(400);
    }
  });
});

describe('data/landmarks-cederberg.json', () => {
  const ced = (JSON.parse(rawCederberg) as { landmarks: Landmark[] }).landmarks;
  const names = (JSON.parse(rawCederbergNames) as { names: { name: string; lon: number; lat: number }[] }).names;
  const metres = (a: { lon: number; lat: number }, b: { lon: number; lat: number }) =>
    Math.hypot((b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180), b.lat - a.lat) * 111_320;
  const b = regionById('cederberg').bbox;

  it.each(ced.map((l) => [l.name, l] as const))('%s has a named kind, text, sources and a place in the region', (_, l) => {
    expect(kindLabel(l.kind)).not.toBe('Landmark');
    expect(l.text.length).toBeGreaterThan(20);
    expect(l.sources.length).toBeGreaterThan(0);
    for (const s of l.sources) expect(s.url).toMatch(/^https?:\/\//);
    expect(l.lon).toBeGreaterThanOrEqual(b.west);
    expect(l.lon).toBeLessThanOrEqual(b.east);
    expect(l.lat).toBeGreaterThanOrEqual(b.south);
    expect(l.lat).toBeLessThanOrEqual(b.north);
  });

  it.each(ced.map((l) => [l.name, l] as const))(
    "%s stands on a name the map tiles carry, or says which of its sources its position comes from",
    (_, l) => {
      if (l.position) {
        expect(l.sources.map((s) => s.url)).toContain(l.position);
        // A cited position is for a place the tiles have no point for: the flag never hides one they have.
        expect(names.some((n) => metres(l, n) <= 50)).toBe(false);
      } else {
        expect(names.some((n) => metres(l, n) <= 50)).toBe(true);
      }
    }
  );

  it("speaks of CapeNature's December 2026 update, not only May's flood notice", () => {
    for (const l of ced) expect(l.text, l.name).not.toMatch(/check (its |the )?current access notice/);
    expect(ced.find((l) => l.name === 'Maltese Cross')!.text).toContain('update of December 2026');
  });

  it('has the Maltese Cross, the Wolfberg Arch and Lot\'s Wife as rock formations at their cited OpenStreetMap positions', () => {
    for (const name of ['Maltese Cross', 'Wolfberg Arch', "Lot's Wife"]) {
      const l = ced.find((x) => x.name === name)!;
      expect(l.kind).toBe('rock');
      expect(l.position).toMatch(/^https:\/\/www\.openstreetmap\.org\/(node|way)\/\d+$/);
    }
  });
});

describe('kindLabel', () => {
  it('names a rock formation', () => expect(kindLabel('rock')).toBe('Rock formation'));
});

describe('landmarkFor', () => {
  const L = (name: string, lon: number, lat: number): Landmark => ({ name, kind: 'peak', lon, lat, text: 'x'.repeat(30), sources: [] });
  const list = [L('Waaihoek Peak', 19.3165, -33.4715), L('Pells Hut', 19.3196, -33.4883)];
  it("never gives a farm gate's tap a park gate's card: they are different kinds", () => {
    const park: Landmark = { name: 'Silvermine Gate 1', kind: 'park-gate', lon: 18.42047, lat: -34.08706, text: 'Fee.', sources: [] };
    expect(landmarkFor([park], { lon: 18.4206, lat: -34.0871, kind: 'gate' })).toBeNull();
    expect(landmarkFor([park], { name: 'Silvermine Gate 1', lon: 18.42047, lat: -34.08706, kind: 'park-gate' })?.name).toBe('Silvermine Gate 1');
    expect(kindLabel('park-gate')).toBe('Gate');
  });
  it('finds the landmark at the tapped feature even when OSM names it differently', () => {
    expect(landmarkFor(list, { name: 'Waaihoekpiek', lon: 19.3166, lat: -33.4716 })?.name).toBe('Waaihoek Peak');
  });
  it('finds nothing for a feature far from every landmark', () => {
    expect(landmarkFor(list, { name: 'Elsewhere', lon: 19.5, lat: -33.5 })).toBeNull();
  });
  it('prefers the same name over a nearer different one', () => {
    const two = [L('Hoare Hut', 19.3205, -33.4821), L('Mamacos Hut', 19.3179, -33.478)];
    expect(landmarkFor(two, { name: 'Mamacos Hut', lon: 19.3195, lat: -33.481 })?.name).toBe('Mamacos Hut');
  });
});

describe('landmarkFor, by kind', () => {
  const E = (name: string, kind: string, lon: number, lat: number): Landmark => ({ name, kind, lon, lat, text: 'x'.repeat(30), sources: [] });
  const list = [E('Pells Hut', 'hut', 19.3196, -33.4883), E('Waaihoek Nek', 'pass', 19.33, -33.47), E('Waaihoek Peak', 'peak', 19.3165, -33.4715)];
  it("never gives an unnamed toilet beside a hut the hut's description", () => {
    expect(landmarkFor(list, { lon: 19.3201, lat: -33.4883, kind: 'toilets' })).toBeNull();
  });
  it('matches a saddle to a pass entry: OSM uses both for the same nek', () => {
    expect(landmarkFor(list, { lon: 19.3301, lat: -33.4701, kind: 'pass' })?.name).toBe('Waaihoek Nek');
    expect(landmarkFor([E('Nek', 'saddle', 19.33, -33.47)], { lon: 19.3301, lat: -33.4701, kind: 'pass' })?.name).toBe('Nek');
  });
  it('gives a saddle its description when the tap lands on the peaks layer, which carries saddles too', () => {
    expect(landmarkFor([E('Pulpit Nek', 'saddle', 19.33, -33.47)], { lon: 19.3301, lat: -33.4701, kind: 'peak' })?.name).toBe('Pulpit Nek');
  });
  it('does not give a tapped pass a nearby peak description', () => {
    expect(landmarkFor([E('Knob', 'peak', 19.33, -33.47)], { lon: 19.3301, lat: -33.4701, kind: 'pass' })).toBeNull();
  });
  it("never gives a named hut a neighbour's description: the Back Table huts are 70 to 150 m apart", () => {
    const back = [E('Scouts hut', 'hut', 18.39949, -33.97314), E('MCSA Table Mountain Hut', 'hut', 18.39846, -33.97265)];
    expect(landmarkFor(back, { name: "The People's Trail Hut", lon: 18.39976, lat: -33.97373, kind: 'hut' })).toBeNull();
    expect(landmarkFor(back, { name: 'CPMC Hut', lon: 18.39763, lat: -33.97375, kind: 'hut' })).toBeNull();
    expect(landmarkFor(back, { name: 'Scouts hut', lon: 18.39949, lat: -33.97314, kind: 'hut' })?.name).toBe('Scouts hut');
  });
  it('still matches a differently spelt name at the same spot, and an unnamed feature within reach', () => {
    const one = [E('Thomas Hut', 'hut', 19.40529, -33.54942)];
    expect(landmarkFor(one, { name: 'Thomas Hut - MCSA', lon: 19.40529, lat: -33.54942, kind: 'hut' })?.name).toBe('Thomas Hut');
    expect(landmarkFor(one, { lon: 19.4062, lat: -33.5494, kind: 'hut' })?.name).toBe('Thomas Hut');
  });
  it("finds a place the tiles have no point for from Explore's own point, and gives no base-map feature of another kind its text", () => {
    const cross = [E('Maltese Cross', 'rock', 19.1771985, -32.51234), E('Sneeuberg', 'peak', 19.15321, -32.50751)];
    expect(landmarkFor(cross, { name: 'Maltese Cross', lon: 19.1771985, lat: -32.51234, kind: 'rock' })?.name).toBe('Maltese Cross');
    expect(landmarkFor(cross, { lon: 19.1772, lat: -32.5124, kind: 'peak' })).toBeNull();
  });
  it('still matches a peak to a peak', () => {
    expect(landmarkFor(list, { name: 'Waaihoekpiek', lon: 19.3166, lat: -33.4716, kind: 'peak' })?.name).toBe('Waaihoek Peak');
  });
  it('skips a nearer entry of another kind for a farther one of the same kind', () => {
    const near = [E('Knob', 'peak', 19.3196, -33.4870), E('Pells Hut', 'hut', 19.3196, -33.4883)];
    expect(landmarkFor(near, { lon: 19.3196, lat: -33.4875, kind: 'hut' })?.name).toBe('Pells Hut');
  });
});

describe('landmarkPopup', () => {
  it('carries the id of an entry that can be ticked, and none for a gate, a trailhead or a map name', () => {
    const entry = (patch: Partial<Landmark>): Landmark => ({ name: 'X', kind: 'hut', lon: 18.4, lat: -33.9, text: 'A hut.', sources: [], ...patch });
    expect(landmarkPopup(entry({ id: 'cape-town/kings-blockhouse', kind: 'history' }), {}).landmarkId).toBe('cape-town/kings-blockhouse');
    // The build's gates have no id; a trailhead has one in the data, but is not a place to tick.
    expect(landmarkPopup(entry({ kind: 'park-gate' }), {}).landmarkId).toBeNull();
    expect(landmarkPopup(entry({ id: 'cape-town/kloof-nek-parking', kind: 'trailhead' }), {}).landmarkId).toBeNull();
    expect(landmarkPopup(null, { name: 'Conical Peak', kind: 'peak' }).landmarkId).toBeNull();
  });
  it('names an unnamed new kind by what it is', () => {
    expect(landmarkPopup(null, { kind: 'trailhead' })).toMatchObject({ title: 'Trailhead', sub: 'Trailhead' });
    const beacon = landmarkPopup(null, { kind: 'beacon', ele: '1085' });
    expect(beacon.sub).toBe('Trig beacon');
    expect(beacon.chips).toEqual([{ label: 'Height', value: '1,085 m' }]);
    expect(landmarkPopup(null, { kind: 'shelter' }).title).toBe('Shelter');
  });
  it('says which kind of history a site is', () => {
    expect(landmarkPopup(null, { kind: 'history', subtype: 'cannon' })).toMatchObject({ title: 'Cannon', sub: 'Cannon' });
    expect(landmarkPopup(null, { name: 'Kings Blockhouse', kind: 'history', subtype: 'ruins' })).toMatchObject({ title: 'Kings Blockhouse', sub: 'Ruin' });
    expect(landmarkPopup(null, { kind: 'history', subtype: 'something_else' }).sub).toBe('Historic site');
    expect(landmarkPopup(null, { kind: 'history', subtype: 'bunker' }).title).toBe('Bunker');
    expect(landmarkPopup(null, { name: 'Battle of Muizenberg', kind: 'history', subtype: 'battlefield' }).sub).toBe('Battlefield');
    expect(landmarkPopup(null, { name: 'Old Cableway', kind: 'history', subtype: 'yes' }).sub).toBe('Historic site');
    expect(landmarkPopup(null, { name: 'Admiralty House', kind: 'history', subtype: 'building' }).sub).toBe('Historic building');
    expect(landmarkPopup(null, { kind: 'history', subtype: 'heritage' }).sub).toBe('Heritage site');
  });
  it('shows the description and where it comes from', () => {
    const l: Landmark = { name: 'Perry Refuge', kind: 'hut', lon: 0, lat: 0, text: 'A small emergency shelter.', sources: [{ title: 'Perry Refuge - MCSA', url: 'https://www.mcsacapetown.co.za/perry-refuge/' }] };
    expect(landmarkPopup(l, { name: 'Perry Refuge', ele: null })).toEqual({
      title: 'Perry Refuge', sub: 'Hut', summary: 'A small emergency shelter.', chips: [], sections: [],
      sources: [{ title: 'Perry Refuge - MCSA', host: 'mcsacapetown.co.za', url: 'https://www.mcsacapetown.co.za/perry-refuge/' }],
      landmarkId: null
    });
  });
  it('says so when nothing published was found, and still gives the height', () => {
    expect(landmarkPopup(null, { name: 'Conical Peak', ele: '2045', kind: 'peak' })).toEqual({
      title: 'Conical Peak', sub: 'Peak', summary: null, chips: [{ label: 'Height', value: '2,045 m' }], sections: [], sources: [], landmarkId: null
    });
  });

  const written = (text: string): Landmark => ({ name: 'K', kind: 'peak', lon: 0, lat: 0, text, sources: [] });
  it('gives a long write-up a short summary and folds the rest', () => {
    const rest = 'The third sentence says more about the old mine and the people who worked it. '.repeat(4).trim();
    const pop = landmarkPopup(written(`A peak above the city. It is popular at full moon. ${rest}`), {});
    expect(pop.summary).toBe('A peak above the city. It is popular at full moon.');
    expect(pop.summary!.length).toBeLessThanOrEqual(240);
    expect(pop.sections).toEqual([{ heading: 'More', body: { type: 'text', paragraphs: [rest] } }]);
  });
  it('never folds a warning out of sight: the first is said under the heading, the rest inside', () => {
    const pop = landmarkPopup(written('A peak. It is high. Views are wide. There have been muggings on the contour path: go in a group. The site has been closed to visitors since 2021.'), {});
    expect(pop.sections[0].firstLine).toBe('There have been muggings on the contour path: go in a group.');
    expect(pop.sections[0].body).toEqual({ type: 'text', paragraphs: ['Views are wide. There have been muggings on the contour path: go in a group. The site has been closed to visitors since 2021.'] });
  });
  it('does not cut a warning at an abbreviation', () => {
    const pop = landmarkPopup(written('A peak. It is high. There have been muggings near St. James Peak.'), {});
    expect(pop.sections[0].firstLine).toBe('There have been muggings near St. James Peak.');
  });
  it('does not take an old closing for a warning', () => {
    const pop = landmarkPopup(written('A zoo. It was free. It closed sometime between 1975 and 1985.'), {});
    expect(pop.sections[0].firstLine).toBeUndefined();
  });
});
