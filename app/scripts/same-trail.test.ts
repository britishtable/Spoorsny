import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import type { RouteContent } from '../src/lib/data/types';
import { sameTrails } from './same-trail';

type Args = Parameters<typeof sameTrails>;
// At this latitude 0.001 degrees north is 111 m.
const line = (routeId: string, fromM: number, toM: number, lon = 22) =>
  ({ properties: { routeId }, geometry: { coordinates: [[lon, -34 + fromM / 111_320], [lon, -34 + toM / 111_320]] } });
const route = (id: string, title: string, distanceM: number, over: Partial<RouteContent> = {}) =>
  ({ id, title, source: 'openstreetmap', lineStats: { distanceM, ascentM: null }, ...over }) as RouteContent;
const run = (routes: Args[0], lines: Args[1]) => Object.fromEntries(sameTrails(routes, lines));

describe('sameTrails', () => {
  it("points a trail's shorter parts at its longest, whatever the capitals, when they lie near each other", () => {
    expect(run(
      [route('osm-way-1', 'Oubaai heritage trail', 638), route('osm-way-2', 'Oubaai Heritage Trail', 6590)],
      [line('osm-way-1', 0, 638), line('osm-way-2', 1050, 7640)]
    )).toEqual({ 'osm-way-1': 'osm-way-2' });
  });

  it('follows a trail from part to part, so the first and the last may be far apart', () => {
    expect(run(
      [route('osm-way-1', 'Duiwelsgat trail', 2000), route('osm-way-2', 'Duiwelsgat trail', 3000), route('osm-way-3', 'Duiwelsgat trail', 1000)],
      [line('osm-way-1', 0, 2000), line('osm-way-2', 3000, 6000), line('osm-way-3', 7000, 8000)]
    )).toEqual({ 'osm-way-1': 'osm-way-2', 'osm-way-3': 'osm-way-2' });
  });

  it('leaves two trails in different places apart, though they share a name', () => {
    expect(run(
      [route('osm-way-1', 'Leopard Kloof', 2320), route('osm-way-2', 'Leopard Kloof', 950)],
      [line('osm-way-1', 0, 2320), line('osm-way-2', 0, 950, 30)]
    )).toEqual({});
  });

  it('takes a name used in two places as no one trail’s, even where two of its routes are neighbours', () => {
    expect(run(
      [route('osm-way-1', 'Leopard Kloof', 1000), route('osm-way-2', 'Leopard Kloof', 900), route('osm-way-3', 'Leopard Kloof', 800)],
      [line('osm-way-1', 0, 1000), line('osm-way-2', 1200, 2100), line('osm-way-3', 0, 800, 30)]
    )).toEqual({});
  });

  it('never takes a name that only says what kind of path it is for one trail', () => {
    for (const name of ['Contour Path', 'Waterfall Trail', 'Red Trail', 'Forest Walk', 'River Walk', 'Blue Route', 'Waterfall Day Trail', 'Route A']) {
      expect(run([route('osm-1', name, 1000), route('osm-2', name, 900)], [line('osm-1', 0, 1000), line('osm-2', 1010, 1900)]), name).toEqual({});
    }
  });

  it("leaves alone the guide's routes, a name the guide uses too, a multi-day hike and a route with no line", () => {
    const pair = [line('a', 0, 1000), line('b', 1010, 1900)];
    expect(run([route('a', 'Dark Gorge', 1000, { source: 'mountain-meanders' }), route('b', 'Dark Gorge', 900)], pair)).toEqual({});
    expect(run([route('a', 'Dark Gorge', 1000, { multiDay: {} as RouteContent['multiDay'] }), route('b', 'Dark Gorge', 900)], pair)).toEqual({});
    expect(run([route('a', 'Dark Gorge', 1000), route('b', 'Dark Gorge', 900)], [pair[0]])).toEqual({});
  });
});

// Like transform.test.ts's check against the built data: quiet on a clean checkout.
describe.runIf(existsSync('static/data/routes-index.json'))('the built route list', () => {
  it('has the trails Google listed in parts, each part pointing at one page, and no place’s waterfall at another’s', () => {
    const index = JSON.parse(readFileSync('static/data/routes-index.json', 'utf-8')) as { id: string; title: string; slug?: string; sameTrailAs?: string }[];
    const slugs = new Set(index.map((r) => r.slug ?? r.id));
    const parts = new Map(index.filter((r) => r.sameTrailAs).map((r) => [r.slug, r.sameTrailAs!]));
    expect(parts.get('oubaai-heritage-trail-1430830696')).toBe('oubaai-heritage-trail-1430830699');
    expect(parts.get('gxalingenwa-trail-450257141')).toBe('gxalingenwa-trail-447968138');
    expect(parts.get('terblans-nature-walk-1242347958')).toBe('terblans-nature-walk-17072055');
    expect(parts.get('molweni-trail-505126409')).toBe('molweni-trail-210645365');
    for (const to of parts.values()) expect(slugs.has(to) && !parts.has(to), to).toBe(true);
    expect(index.filter((r) => r.sameTrailAs && /^(contour|cliff|coastal|waterfall|red|forest)\b/i.test(r.title))).toEqual([]);
  });
});
