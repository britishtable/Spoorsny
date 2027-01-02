import { describe, it, expect } from 'vitest';
import { buildSeo, HOME_DESCRIPTION, HOME_TITLE, inPlace, inSearch, type SeoRegion } from './seo';
import type { AreaDef } from '../data/area-map';
import type { RouteContent } from '../data/types';

const regions: SeoRegion[] = [
  { id: 'cape-town', label: 'Cape Town', bbox: { west: 18.27, south: -34.37, east: 18.51, north: -33.89 } },
  { id: 'cederberg', label: 'Cederberg', bbox: { west: 18.93, south: -32.72, east: 19.45, north: -32.1 } }
];
const area = (id: string, short: string, parent: string | null = null): AreaDef =>
  ({ id, name: short, short, parent, color: '#000', overview: `About ${short}.`, popular: [] });
const areas = [
  area('table-mountain', 'Table Mountain'),
  area('table-mountain--devils-peak', "Devil's Peak", 'table-mountain'),
  area('table-mountain--newlands-east', 'Newlands', 'table-mountain'),
  area('peninsula--silvermine', 'Silvermine')
];
const CAPE_TOWN = { lat: -34.05, lon: 18.4, zoom: 14 };
function route(id: string, title: string, areaPath: string[], over: Partial<RouteContent> = {}): RouteContent {
  return {
    id, title, area: areaPath, coords: CAPE_TOWN, coordsSource: 'line', coordsAccuracyM: null, coordsOsm: null,
    mentionedPaths: [], hasLine: true, grade: null, gradeSource: null, graded: false, time: null, heightGain: null,
    isFullEntry: false, source: 'openstreetmap', difficulty: null, sections: {}, description: '', related: [],
    attachments: [], photoCount: 0, sourceUrl: '', segments: [], lineStats: { distanceM: 2929, ascentM: 111 }, ...over
  };
}

describe('a route page for a search engine', () => {
  it('has the title and description the audit asked for', () => {
    const { routes } = buildSeo([route('osm-way-1', "Elephant's Eye Trail", ['peninsula', 'silvermine'])], areas, regions);
    expect(routes.get('osm-way-1')).toEqual({
      title: "Elephant's Eye Trail: 2.9 km hike in Silvermine, Cape Town | Spoorsny",
      description: "Elephant's Eye Trail is a 2.9 km hiking trail in Silvermine, Cape Town, with 111 m of climb. Map, elevation profile and trail reports on Spoorsny.",
      area: { id: 'peninsula--silvermine', name: 'Silvermine', side: null }
    });
  });

  it('claims no distance or climb for a route with no drawn line', () => {
    const { routes } = buildSeo([route('a', 'Cecilia Ravine', ['Table-Mountain', 'newlands-east'], { lineStats: null, hasLine: false })], areas, regions);
    expect(routes.get('a')!.title).toBe('Cecilia Ravine: hike in Table Mountain, Cape Town | Spoorsny');
    expect(routes.get('a')!.description).toBe('Cecilia Ravine is a hiking trail in Table Mountain, Cape Town. Route notes, map and trail reports on Spoorsny.');
  });

  it('leaves the climb out when the line has no heights or is flat, and writes "an 8.0 km"', () => {
    const { routes } = buildSeo([
      route('a', 'Flat Walk', ['peninsula', 'silvermine'], { lineStats: { distanceM: 8040, ascentM: 0 } }),
      route('b', 'Unmeasured', ['peninsula', 'silvermine'], { lineStats: { distanceM: 1500, ascentM: null } })
    ], areas, regions);
    expect(routes.get('a')!.description).toMatch(/^Flat Walk is an 8\.0 km hiking trail in Silvermine, Cape Town\. /);
    expect(routes.get('b')!.description).toMatch(/^Unmeasured is a 1\.5 km hiking trail in Silvermine, Cape Town\. /);
  });

  it('gives no whole distance for a line drawn in pieces, only what of it is mapped', () => {
    const { routes, areas: pages } = buildSeo([
      route('a', 'Bisley', ['peninsula', 'silvermine'], { lineStats: { distanceM: 3507, ascentM: 60, pieces: 'apart' } })
    ], areas, regions);
    expect(routes.get('a')!.title).toBe('Bisley: hike in Silvermine, Cape Town | Spoorsny');
    expect(routes.get('a')!.description).toMatch(/^Bisley is a hiking trail in Silvermine, Cape Town\. 3\.5 km of it is mapped, with 60 m of climb\./);
    expect(pages[0].groups[0].routes[0]).toMatchObject({ distanceKm: '3.5', of: 'mapped' });
  });

  it('says a main line and side paths, and a published length as the walk\'s', () => {
    const { routes, areas: pages } = buildSeo([
      route('a', 'Apostles', ['peninsula', 'silvermine'], { lineStats: { distanceM: 7590, ascentM: 60, pieces: 'joined', sideM: 5390 } }),
      route('b', 'Panorama', ['peninsula', 'silvermine'], { lineStats: { distanceM: 12700, ascentM: 60, pieces: 'apart' }, publishedLength: { distanceM: 17000, by: 'CapeNature', url: 'x' } })
    ], areas, regions);
    expect(routes.get('a')!.title).toBe('Apostles: hike in Silvermine, Cape Town | Spoorsny');
    expect(routes.get('a')!.description).toMatch(/^Apostles is a hiking trail in Silvermine, Cape Town\. Its main line is 7\.6 km with 60 m of climb, and there are side paths\./);
    expect(routes.get('b')!.title).toBe('Panorama: 17 km hike in Silvermine, Cape Town | Spoorsny');
    expect(routes.get('b')!.description).toMatch(/^Panorama is a 17\.0 km hiking trail in Silvermine/);
    expect(pages[0].groups[0].routes).toMatchObject([{ distanceKm: '7.6', of: 'main line' }, { distanceKm: '17.0' }]);
  });

  it('gives the whole of a walk there and back in its title, its description and its area list', () => {
    const { routes, areas: pages } = buildSeo([
      route('a', 'High Falls', ['peninsula', 'silvermine'], { shape: 'out-and-back', lineStats: { distanceM: 2700, ascentM: 300, descentM: 40 } })
    ], areas, regions);
    expect(routes.get('a')!.title).toBe('High Falls: 5.4 km hike in Silvermine, Cape Town | Spoorsny');
    expect(routes.get('a')!.description).toMatch(/^High Falls is a 5\.4 km hiking trail there and back in Silvermine, Cape Town, with 340 m of climb\./);
    expect(pages[0].groups[0].routes[0]).toMatchObject({ distanceKm: '5.4', of: 'there and back' });
  });

  it('says where the hike starts, when the data does', () => {
    const { routes } = buildSeo([route('a', 'Lady Slipper', ['peninsula', 'silvermine'], { start: 'at Falcon Rock' })], areas, regions);
    expect(routes.get('a')!.description).toBe('Lady Slipper is a 2.9 km hiking trail in Silvermine, Cape Town, with 111 m of climb. Starts at Falcon Rock. Map, elevation profile and trail reports on Spoorsny.');
  });

  it("calls a guide's route, and one graded as alpine ground, a hike and not a trail", () => {
    const { routes } = buildSeo([
      route('a', 'Kasteelspoort', ['peninsula', 'silvermine'], { source: 'mountain-meanders' }),
      route('osm-1', 'Left Face', ['peninsula', 'silvermine'], { difficulty: 'Alpine hiking (SAC T4)' })
    ], areas, regions);
    expect(routes.get('a')!.description).toMatch(/^Kasteelspoort is a 2\.9 km hike in /);
    expect(routes.get('osm-1')!.description).toMatch(/^Left Face is a 2\.9 km hike in /);
  });

  it("gives a multi-day hike's days, its measured length and climb, and never a sum of published ones", () => {
    const hike = { days: 2, distanceM: 20595, ascentM: 810, publishedDistancesM: null } as unknown as RouteContent['multiDay'];
    const { routes } = buildSeo([
      route('a', 'Coast', ['peninsula', 'silvermine'], { source: 'kaapspoor', multiDay: hike }),
      route('b', 'Published', ['peninsula', 'silvermine'], { source: 'kaapspoor', multiDay: { ...hike!, publishedDistancesM: [12000, 8000] } }),
      route('c', 'Partly', ['peninsula', 'silvermine'], { source: 'kaapspoor', multiDay: { ...hike!, partial: true } })
    ], areas, regions);
    expect(routes.get('a')).toMatchObject({
      title: 'Coast: 2-day, 20.6 km hike in Silvermine, Cape Town | Spoorsny',
      description: "Coast is a 2-day, 20.6 km hike in Silvermine, Cape Town, with 810 m of climb. Each day's map, elevation profile and trail reports on Spoorsny."
    });
    expect(routes.get('b')).toMatchObject({
      title: 'Published: 2-day hike in Silvermine, Cape Town | Spoorsny',
      description: "Published is a 2-day hike in Silvermine, Cape Town, with about 810 m of climb. Each day's map, elevation profile and trail reports on Spoorsny."
    });
    expect(routes.get('c')!.title).toBe('Partly: 2-day hike in Silvermine, Cape Town | Spoorsny');
    expect(routes.get('c')!.description).toMatch(/^Partly is a 2-day hike in Silvermine, Cape Town\. 20\.6 km of it is mapped, with 810 m of climb\./);
  });

  it('files a route under no area on its region, and does not say the region twice', () => {
    const { routes, areas: pages } = buildSeo([
      route('osm-1', 'Lone Path', ['cape-town']),
      route('mm-1', 'Wolfberg Arch', ['cape-country', 'cederberg'], { coords: { lat: -32.45, lon: 19.25, zoom: 13 } })
    ], areas, regions);
    expect(routes.get('osm-1')!.title).toBe('Lone Path: 2.9 km hike in Cape Town | Spoorsny');
    // The guide's Cederberg chapter and the Cederberg region are one page.
    expect(routes.get('mm-1')!.area).toEqual({ id: 'cederberg', name: 'Cederberg', side: null });
    expect(routes.get('mm-1')!.title).toBe('Wolfberg Arch: 2.9 km hike in the Cederberg | Spoorsny');
    expect(pages.map((p) => p.id)).toEqual(['cape-town', 'cederberg']);
  });

  it('never gives two routes the same title', () => {
    const same = { lineStats: null, hasLine: false };
    const { routes } = buildSeo([
      route('table-mountain--devils-peak--contour-path', 'Contour Path', ['Table-Mountain', 'devils-peak'], same),
      route('table-mountain--newlands-east--contour-path', 'Contour Path', ['Table-Mountain', 'newlands-east'], same),
      route('osm-way-7', 'Cliff Path', ['cape-town'], same),
      route('osm-way-8', 'Cliff Path', ['cape-town'], same)
    ], areas, regions);
    const titles = [...routes.values()].map((r) => r.title);
    expect(new Set(titles).size).toBe(4);
    // The side of the mountain where there is one, the route's own id where there is nothing else.
    expect(titles).toContain("Contour Path (Devil's Peak): hike in Table Mountain, Cape Town | Spoorsny");
    expect(titles).toContain('Cliff Path (osm-way-7): hike in Cape Town | Spoorsny');
  });
});

describe('a readable address', () => {
  const slugsOf = (routes: RouteContent[]) => Object.fromEntries(buildSeo(routes, areas, regions).slugs);

  it("is the route's name, for a route whose id is an OpenStreetMap number", () => {
    expect(slugsOf([
      route('osm-way-75481531', "Elephant's Eye Trail", ['cape-town']),
      route('osm-123', 'Lion’s Head Arête', ['Table-Mountain', 'devils-peak']),
      route('peninsula--silvermine--kalk-bay-peak', 'Kalk Bay Peak', ['peninsula', 'silvermine'])
    ])).toEqual({ 'osm-way-75481531': 'elephants-eye-trail', 'osm-123': 'lions-head-arete' });
  });

  it('never gives a shared name bare: each adds its area, or its number where the area is shared too', () => {
    expect(slugsOf([
      route('osm-1', 'Contour Path', ['Table-Mountain', 'devils-peak']),
      route('osm-way-2', 'Contour Path', ['peninsula', 'silvermine']),
      route('osm-way-3', 'Cliff Path', ['cape-town']),
      route('osm-way-4', 'Cliff Path', ['cape-town'])
    ])).toEqual({ 'osm-1': 'contour-path-devils-peak', 'osm-way-2': 'contour-path-silvermine', 'osm-way-3': 'cliff-path-3', 'osm-way-4': 'cliff-path-4' });
  });

  it("is never another route's id", () => {
    expect(slugsOf([
      route('skeleton-gorge', 'Skeleton Gorge', ['Table-Mountain', 'newlands-east']),
      route('osm-way-9', 'Skeleton Gorge', ['Table-Mountain', 'newlands-east'])
    ])).toEqual({ 'osm-way-9': 'skeleton-gorge-newlands' });
  });

  it('is what an area page links by', () => {
    const { areas: pages } = buildSeo([route('osm-way-75481531', "Elephant's Eye Trail", ['peninsula', 'silvermine'])], areas, regions);
    expect(pages[0].groups[0].routes[0]).toEqual({ id: 'osm-way-75481531', slug: 'elephants-eye-trail', title: "Elephant's Eye Trail", distanceKm: '2.9' });
  });
});

describe('an area page', () => {
  it('lists every route once, under the sides of Table Mountain, areas in the order of areas.json', () => {
    const { areas: pages } = buildSeo([
      route('s', 'Silvermine Walk', ['peninsula', 'silvermine']),
      route('n', 'Skeleton Gorge', ['Table-Mountain', 'newlands-east']),
      route('d2', 'Mowbray Ridge', ['Table-Mountain', 'devils-peak']),
      route('d1', 'Knife Edge', ['Table-Mountain', 'devils-peak'], { lineStats: null })
    ], areas, regions);
    expect(pages.map((p) => [p.id, p.count])).toEqual([['table-mountain', 3], ['peninsula--silvermine', 1]]);
    expect(pages[0].groups).toEqual([
      { name: "Devil's Peak", routes: [{ id: 'd1', title: 'Knife Edge', distanceKm: null }, { id: 'd2', title: 'Mowbray Ridge', distanceKm: '2.9' }] },
      { name: 'Newlands', routes: [{ id: 'n', title: 'Skeleton Gorge', distanceKm: '2.9' }] }
    ]);
    expect(pages[0].title).toBe('Hiking routes in Table Mountain, Cape Town: 3 routes with maps | Spoorsny');
    expect(pages[0].overview).toBe('About Table Mountain.');
  });
});

describe('inPlace', () => {
  it('reads as a sentence would', () => {
    expect(inPlace('Silvermine, Cape Town')).toBe('in Silvermine, Cape Town');
    expect(inPlace('Cederberg')).toBe('in the Cederberg');
    expect(inPlace('Hex River')).toBe('in the Hex River mountains');
  });
});

describe('inSearch', () => {
  it('is the map, the routes, the areas, the privacy page and the terms of use, and nothing else', () => {
    for (const id of ['/', '/route/[id]', '/area/[id]', '/privacy', '/terms']) expect(inSearch(id)).toBe(true);
    for (const id of ['/account', '/admin', '/been', '/f', '/friends', '/friends/hike', '/hike', '/hikes', '/profile', '/reset-password', '/routes', '/settings', '/t', '/tracks', '/verify-email', '/premium', '/draw', '/a-page-not-made-yet', null])
      expect(inSearch(id)).toBe(false);
  });
});

describe('the map page', () => {
  it('says what Spoorsny is: the bare name is another site\'s too', () => {
    for (const text of [HOME_TITLE, HOME_DESCRIPTION]) {
      expect(text).toContain('Spoorsny');
      expect(text).toMatch(/hiking app for South Africa/i);
    }
  });
});
