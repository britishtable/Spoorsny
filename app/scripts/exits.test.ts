import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAP_ONLY, readExits, validateExits, type ExitPlace } from './exits';

const dataDir = resolve(__dirname, '../../data');
const regions = JSON.parse(readFileSync(resolve(__dirname, '../../tools/tiles/regions.json'), 'utf-8')).regions as
  { id: string; bbox: { west: number; south: number; east: number; north: number } }[];
const landmarks = (id: string) => JSON.parse(readFileSync(resolve(dataDir, `landmarks-${id}.json`), 'utf-8')).landmarks as
  { id: string; name: string; lon: number; lat: number; text: string }[];

const box = { west: 18, south: -35, east: 20, north: -33 };
const sources = [{ title: 'A page', url: 'https://example.org/' }];
const place = (over: Partial<ExitPlace> = {}): ExitPlace =>
  ({ name: 'A gate', lon: 19, lat: -34, note: 'The gate', basis: 'page', sources, checked: '2026-12-24', ...over });

describe('validateExits', () => {
  const check = (exits: ExitPlace[], shelters: ExitPlace[] = []) => validateExits('x', { exits, shelters }, box, [{ id: 'x/hut', lon: 19, lat: -34 }]);
  it('passes a sourced place', () => expect(check([place()])).toEqual([]));
  it('wants a source and a date', () => {
    expect(check([place({ sources: [] })])[0]).toContain('no source');
    expect(check([place({ checked: undefined })])[0]).toContain('no checked date');
  });
  it('a place known from the map alone must say so to the hiker', () => {
    expect(check([place({ basis: 'map' })])[0]).toContain('says so in its note');
    expect(check([place({ basis: 'map', note: `${MAP_ONLY}a car park` })])).toEqual([]);
  });
  it('the map alone is not enough for a shelter', () =>
    expect(check([], [place({ basis: 'map', note: `${MAP_ONLY}a hut` })])[0]).toContain('a shelter needs a source'));
  it('a place from a landmark stays where the landmark is', () => {
    expect(check([place({ basis: 'landmark', landmark: 'x/hut' })])).toEqual([]);
    expect(check([place({ basis: 'landmark', landmark: 'x/hut', lon: 19.1 })])[0]).toContain('not where its landmark is');
    expect(check([place({ basis: 'landmark', landmark: 'x/gone' })])[0]).toContain('no landmark');
  });
  it('refuses a walk to the network shorter than its straight line', () => {
    expect(check([place({ joins: [[19.01, -34, 1100]] })])).toEqual([]);
    expect(check([place({ joins: [[19.01, -34, 1100], [19.01, -34, 500]] })])[0]).toContain('cannot be right');
  });
  it('refuses a place outside the region and a name used twice', () => {
    expect(check([place({ lon: 28 })])[0]).toContain('outside the region');
    expect(check([place(), place()])[0]).toContain('named twice');
  });
});

describe('the committed ways out and shelters', () => {
  it.each(regions.map((r) => [r.id, r] as const))('%s is consistent', (id, r) =>
    expect(validateExits(id, readExits(dataDir, id), r.bbox, landmarks(id))).toEqual([]));

  it('never offers as shelter a place whose own landmark says it is closed, locked or booked behind a key', () => {
    for (const { id } of regions) {
      const texts = new Map(landmarks(id).map((l) => [l.id, l.text]));
      for (const s of readExits(dataDir, id).shelters) {
        if (s.landmark) expect(texts.get(s.landmark), s.name).not.toMatch(/closed|locked|lockable|keys?\b|no access|members only|abandoned|barely intact/i);
      }
    }
  });

  it('keeps the shelters the Hex had and adds its two emergency shelters, but not its other club or booked huts', () => {
    const names = readExits(dataDir, 'hex-river').shelters.map((s) => s.name);
    expect(names).toEqual(['Conradie Hut', 'Groothoek Hut', 'Ski Club Hut', 'Perry Refuge', 'Middle Hut']);
  });

  it('gives the Otter Trail its escape routes, in SANParks\' words', () => {
    const otter = readExits(dataDir, 'garden-route').exits.filter((e) => e.name.startsWith('Otter Trail escape route'));
    expect(otter.map((e) => e.name.slice(-2))).toEqual(['E1', 'E2', 'E3', 'E4', 'E5', 'E6']);
    for (const e of otter) expect(e.note).toContain('072 917 5079');
  });
});
