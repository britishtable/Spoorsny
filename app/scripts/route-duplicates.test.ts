import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { overlaps } from './route-duplicates';
import { sameRouteName } from '../src/lib/map/network';

const data = resolve(__dirname, '../../data');
const read = (name: string) => JSON.parse(readFileSync(resolve(data, name), 'utf-8'));
const line = (props: Record<string, unknown>, coordinates: number[][]) =>
  ({ properties: props, geometry: { type: 'LineString', coordinates } });

describe('overlaps', () => {
  const written = [line({ routeId: 'guide--a' }, [[18.4, -33.96], [18.41, -33.96]])];
  it('finds a map route that lies along a written route, whatever its name', () => {
    const got = overlaps([line({ route: 'osm-way-1', name: 'Other Name' }, [[18.402, -33.9601], [18.406, -33.9601]])], written);
    expect(got.map((o) => [o.osm, o.guide, Math.round(o.share * 100)])).toEqual([['osm-way-1', 'guide--a', 100]]);
  });
  it('says nothing of a map route that only crosses one', () => {
    expect(overlaps([line({ route: 'osm-way-2', name: 'Crossing' }, [[18.405, -33.97], [18.405, -33.95]])], written)).toEqual([]);
  });
});

describe('the route list', () => {
  it('has no map route lying on a written route without a word on whether they are one route', () => {
    const file = read('route-same-as.json');
    // A map route with a guide route's title is already one entry with it (scripts/trails.ts); a split page's parts have titles too.
    const titles: string[] = [
      ...read('routes.json').routes.map((r: { title: string }) => r.title),
      ...read('route-splits.json').splits.flatMap((s: { into: { title: string }[] }) => s.into.map((part) => part.title))
    ];
    const same = new Set([
      ...Object.values(file.sameAs as Record<string, number>).map((rel) => `osm-${rel}`),
      ...Object.values((file.samePath ?? {}) as Record<string, number>).map((way) => `osm-way-${way}`)
    ]);
    // A map route said to be its own route is so against every written route it shares ground with.
    const different = new Set([...file.different, ...(file.unconfirmed ?? [])].map((d: { osm: string }) => d.osm));
    const written = read('route-lines.geojson').features;
    const unanswered = readdirSync(data)
      .filter((f) => /^network-.*\.geojson$/.test(f))
      .flatMap((f) => overlaps(read(f).features, written))
      .filter((o) => !same.has(o.osm) && !different.has(o.osm) && !titles.some((t) => sameRouteName(t, o.name)))
      .map((o) => `${o.name} (${o.osm}) lies ${Math.round(o.share * 100)}% on ${o.guide}`);
    // Each line here is a walk listed twice, or two walks on shared ground: say which in data/route-same-as.json.
    expect(unanswered).toEqual([]);
  });
});
