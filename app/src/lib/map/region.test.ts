import { describe, it, expect } from 'vitest';
import { SHIPPED_REGION, REGIONS, regionById, groupOf, isInRegion, readStoredRegion, entriesInRegion, regionForView, viewMayChangeRegion, lookingAtRegion, regionTapped, regionOfArea } from './region';
import type { RouteIndexEntry } from '$lib/data/types';
import regions from '../../../../tools/tiles/regions.json';

describe('SHIPPED_REGION', () => {
  it('is the Cape Town region', () => {
    expect(SHIPPED_REGION.id).toBe('cape-town');
  });

  it('matches the bbox tools/tiles/regions.json builds', () => {
    // Reads the actual regions.json entry rather than a hard-coded literal,
    // so the two cannot silently drift apart: the map would then frame
    // terrain that was never built.
    const capeTown = regions.regions.find((r) => r.id === 'cape-town');
    expect(capeTown).toBeDefined();
    expect(SHIPPED_REGION.bbox).toEqual({
      west: capeTown!.bbox.west,
      south: capeTown!.bbox.south,
      east: capeTown!.bbox.east,
      north: capeTown!.bbox.north
    });
  });

  it('contains Table Mountain and excludes the West Coast', () => {
    const { west, south, east, north } = SHIPPED_REGION.bbox;
    const inside = (lon: number, lat: number) =>
      lon >= west && lon <= east && lat >= south && lat <= north;
    expect(inside(18.4028, -33.9575)).toBe(true); // Maclear's Beacon
    expect(inside(18.4302, -33.4915)).toBe(false); // Koeberg, 26 km north
  });
});

describe('entriesInRegion', () => {
  const entry = (
    id: string,
    area: string[],
    coords: { lat: number; lon: number } | null
  ): RouteIndexEntry => ({
    id, title: id, area,
    coords: coords ? { ...coords, zoom: 15 } : null,
    coordsSource: coords ? 'crawl' : null, coordsAccuracyM: null, coordsOsm: null,
    mentionedPaths: [],
    hasLine: false,
    grade: null, gradeSource: null, graded: false, time: null, heightGain: null, isFullEntry: true, source: 'mountain-meanders', difficulty: null
  });

  const tableMountain = entry('kasteelspoort', ['Table-Mountain', 'atlantic-west'], {
    lat: -33.97, lon: 18.39
  });
  const peninsula = entry('cape-point', ['peninsula', 'south'], { lat: -34.3, lon: 18.47 });
  // Anysberg, ~230 km east and outside every region's box (Ladismith is in the Little Karoo now).
  const capeCountry = entry('anysberg', ['cape-country', 'cape-karoo'], {
    lat: -33.47, lon: 20.7
  });

  it('keeps the routes the shipped region actually covers', () => {
    const kept = entriesInRegion([tableMountain, peninsula, capeCountry]).map((e) => e.id);
    expect(kept).toEqual(['kasteelspoort', 'cape-point']);
  });

  it('drops an area whose routes all lie outside the region', () => {
    const kept = entriesInRegion([tableMountain, capeCountry]);
    expect(kept.map((e) => e.area[0])).not.toContain('cape-country');
  });

  it('keeps an unlocated route whose area is in the region', () => {
    // The panel is the only place an unlocated route can be found at all -- the
    // map cannot show it -- so a bbox test alone would quietly lose it. Its
    // area's membership is what decides, not its own missing coordinate.
    const unlocated = entry('corridor-rib', ['Table-Mountain', 'atlantic-west'], null);
    const kept = entriesInRegion([tableMountain, unlocated, capeCountry]).map((e) => e.id);
    expect(kept).toContain('corridor-rib');
  });

  it('drops an unlocated route whose area is outside the region', () => {
    const unlocated = entry('swartberg', ['cape-country', 'cape-karoo'], null);
    const kept = entriesInRegion([tableMountain, capeCountry, unlocated]).map((e) => e.id);
    expect(kept).not.toContain('swartberg');
  });

  describe('regionOfArea', () => {
    // A shared ?area= link names an area, not a region: the area's own routes say where it is.
    const cederberg = entry('wolfberg', ['cape-country', 'cederberg'], { lat: -32.45, lon: 19.25 });
    it("finds the region an area's routes are in", () => {
      expect(regionOfArea([cederberg, tableMountain], 'table-mountain--atlantic-west')?.id).toBe('cape-town');
      expect(regionOfArea([tableMountain, cederberg], 'cape-country--cederberg')?.id).toBe('cederberg');
    });
    it('keeps the preferred region when it has some of an area that spans two', () => {
      // Du Toit's Kloof has routes in both the Hex River and the Cape Winelands maps.
      const hex = entry('dtk-hex', ['cape-country', 'Winelands', 'du-toits-kloof'], { lat: -33.7, lon: 19.2 });
      const winelands = entry('dtk-wl', ['cape-country', 'Winelands', 'du-toits-kloof'], { lat: -33.72, lon: 19.05 });
      const id = 'cape-country--winelands--du-toits-kloof';
      expect(regionOfArea([hex, winelands], id, regionById('cape-winelands'))?.id).toBe('cape-winelands');
      expect(regionOfArea([hex, winelands], id, regionById('hex-river'))?.id).toBe('hex-river');
    });
    it('is null for an area with no route in any region', () => {
      expect(regionOfArea([tableMountain, capeCountry], 'cape-country--cape-karoo')).toBeNull();
      expect(regionOfArea([tableMountain], 'nowhere')).toBeNull();
    });
  });

  it('is derived from the region, not from a hard-coded list of area names', () => {
    // A route in a brand-new area inside the bbox must come through without
    // anyone editing this file -- that is the difference between deriving the
    // set and pinning it.
    const invented = entry('new-thing', ['somewhere-new'], { lat: -34.0, lon: 18.4 });
    expect(entriesInRegion([invented]).map((e) => e.id)).toEqual(['new-thing']);
  });
});

describe('REGIONS', () => {
  it('lists exactly the regions tools/tiles/regions.json builds, with equal bboxes', () => {
    expect(REGIONS.map((r) => r.id)).toEqual(regions.regions.map((r) => r.id));
    for (const r of regions.regions) expect(regionById(r.id).bbox).toEqual(r.bbox);
  });

  it('includes Hex River with Matroosberg inside it', () => {
    const hex = regionById('hex-river');
    expect(hex.label).toBe('Hex River');
    expect(isInRegion({ lon: 19.66, lat: -33.38 }, hex)).toBe(true);
  });

  it('remembers the chosen region and falls back to Cape Town', () => {
    expect(readStoredRegion(null).id).toBe('cape-town');
    expect(readStoredRegion('nowhere').id).toBe('cape-town');
    expect(readStoredRegion('hex-river').id).toBe('hex-river');
  });
});

describe('declination', () => {
  it('every region carries one, so the facing cone points to true north', async () => {
    const { REGIONS } = await import('./region');
    for (const r of REGIONS) expect(Number.isFinite(r.declination)).toBe(true);
  });
  it('Nelson Mandela Bay is 31 degrees west (WMM-2025 at the middle of its focus gives 30.58)', async () => {
    const { REGIONS } = await import('./region');
    expect(REGIONS.find((r) => r.id === 'nelson-mandela-bay')?.declination).toBe(-31);
  });
  it('Magoebaskloof is 18 degrees west (WMM-2025 at the middle of its focus gives 17.99)', async () => {
    const { REGIONS } = await import('./region');
    expect(REGIONS.find((r) => r.id === 'magoebaskloof')?.declination).toBe(-18);
  });
  it('the KZN Midlands are 27 degrees west (WMM-2025 at the middle of its focus gives 26.99)', async () => {
    const { REGIONS } = await import('./region');
    expect(REGIONS.find((r) => r.id === 'kzn-midlands')?.declination).toBe(-27);
  });
  it('the KZN South Coast is 29 degrees west (WMM-2025 at the middle of its focus gives 29.00)', async () => {
    const { REGIONS } = await import('./region');
    expect(REGIONS.find((r) => r.id === 'kzn-south-coast')?.declination).toBe(-29);
  });
  it('the Wild Coast and Pondoland are 30 degrees west (WMM-2025 at the middle of each focus gives 30.07 and 29.56)', async () => {
    const { REGIONS } = await import('./region');
    for (const id of ['wild-coast', 'pondoland']) expect(REGIONS.find((r) => r.id === id)?.declination, id).toBe(-30);
  });
  it('Baviaanskloof is 29 degrees west (WMM-2025 at the middle of its focus gives 29.30)', async () => {
    const { REGIONS } = await import('./region');
    expect(REGIONS.find((r) => r.id === 'baviaanskloof')?.declination).toBe(-29);
  });
  it('the Soutpansberg is 16 degrees west (WMM-2025 at the middle of its focus gives 16.44)', async () => {
    const { REGIONS } = await import('./region');
    expect(REGIONS.find((r) => r.id === 'soutpansberg')?.declination).toBe(-16);
  });
});

describe('forecastHeightM', () => {
  it('every region forecasts at a height of its own, within the country', async () => {
    const { REGIONS } = await import('./region');
    for (const r of REGIONS) {
      expect(r.forecastHeightM, r.id).toBeGreaterThan(0);
      expect(r.forecastHeightM, r.id).toBeLessThanOrEqual(3500);
    }
  });
  it("is the owner's height for the live five and the plan's for the new nine", () => {
    const want: Record<string, number> = {
      'cape-town': 1000, 'hex-river': 1700, 'cape-winelands': 1500, cederberg: 1700, overberg: 900,
      'garden-route': 1000, 'little-karoo': 1500, magaliesberg: 1500, 'drakensberg-north': 3000,
      'drakensberg-south': 3000, 'mpumalanga-escarpment': 1700, amathole: 1600, 'west-coast': 300,
      'groot-winterhoek': 1500, 'golden-gate': 2200, durban: 500, 'nelson-mandela-bay': 200,
      magoebaskloof: 1600,
      'kzn-midlands': 1200, 'kzn-south-coast': 400, 'wild-coast': 100, pondoland: 100, baviaanskloof: 800, soutpansberg: 1300
    };
    for (const [id, m] of Object.entries(want)) expect(regionById(id).forecastHeightM, id).toBe(m);
  });
});

describe('regionAt', () => {
  it('finds the region a point lies in, so a Hex route page loads the Hex map', async () => {
    const { regionAt } = await import('./region');
    expect(regionAt({ lat: -33.5, lon: 19.35 }).id).toBe('hex-river');
    expect(regionAt({ lat: -33.96, lon: 18.39 }).id).toBe('cape-town');
  });
  it('falls back to the shipped region for a point outside every region', async () => {
    const { regionAt, SHIPPED_REGION } = await import('./region');
    expect(regionAt({ lat: 0, lon: 0 }).id).toBe(SHIPPED_REGION.id);
  });
});

describe('entriesInRegion, where one guide chapter spans several regions', () => {
  const wl = regionById('cape-winelands');
  const at = (id: string, area: string[], coords: { lat: number; lon: number } | null) =>
    ({ id, area, coords }) as unknown as Parameters<typeof entriesInRegion>[0][number];
  it('keeps the Cederberg out of the Winelands though both are filed under Cape Country', () => {
    const jonkershoek = at('j', ['cape-country', 'Winelands', 'jonkershoek'], { lat: -33.99, lon: 18.97 });
    const cederberg = at('c', ['cape-country', 'cederberg'], { lat: -32.4, lon: 19.1 });
    expect(entriesInRegion([jonkershoek, cederberg], wl).map((e) => e.id)).toEqual(['j']);
  });
  it('still brings an unlocated route along with the located routes of its own area', () => {
    const located = at('j', ['cape-country', 'Winelands', 'jonkershoek'], { lat: -33.99, lon: 18.97 });
    const unlocated = at('u', ['cape-country', 'Winelands', 'jonkershoek'], null);
    const elsewhere = at('x', ['cape-country', 'cederberg'], null);
    expect(entriesInRegion([located, unlocated, elsewhere], wl).map((e) => e.id)).toEqual(['j', 'u']);
  });
});

describe('regionForView: the region whose map should be up for where the camera rests', () => {
  const capeTown = regionById('cape-town');
  const hex = regionById('hex-river');
  const winelands = regionById('cape-winelands');
  // In both the Winelands and the Hex River boxes, which overlap between 19.15 and 19.3 E.
  const overlap = { lon: 19.2, lat: -33.6 };
  const inHexOnly = { lon: 19.6, lat: -33.4 };
  const karoo = { lon: 22.0, lat: -32.0 };

  it('keeps the current region below the zoom a region begins at, wherever the centre is', () => {
    expect(regionForView(inHexOnly, 8.9, capeTown)).toBe(capeTown);
    expect(regionForView(karoo, 5, capeTown)).toBe(capeTown);
  });

  it('keeps the current region when the centre is in none, so the list beside the map never empties', () => {
    expect(regionForView(karoo, 12, capeTown)).toBe(capeTown);
  });

  it('changes to the one other region the centre is in, from zoom 9', () => {
    expect(regionForView(inHexOnly, 9, capeTown)).toBe(hex);
    expect(regionForView(inHexOnly, 14, winelands)).toBe(hex);
  });

  it('stays with the current region where two overlap, so a nudge there never flips it', () => {
    expect(regionForView(overlap, 12, winelands)).toBe(winelands);
    expect(regionForView(overlap, 12, hex)).toBe(hex);
  });

  it('takes the first region listed when the centre is in two and the current is neither', () => {
    // Deterministic, not clever: REGIONS order. Hex River is listed before the Winelands.
    expect(regionForView(overlap, 12, capeTown)).toBe(hex);
  });
});

describe('viewMayChangeRegion: when moving the map is allowed to change the region', () => {
  const free = { enteredArea: false, routeOpen: false, guiding: false, emergency: false, switching: false };

  it('is allowed when nothing depends on the region', () => {
    expect(viewMayChangeRegion(free)).toBe(true);
  });

  it.each(['enteredArea', 'routeOpen', 'switching'] as const)('is not while %s', (k) => {
    expect(viewMayChangeRegion({ ...free, [k]: true })).toBe(false);
  });

  it.each(['guiding', 'emergency'] as const)('is not while %s: the way out and the line followed are read from the region', (k) => {
    // Found in review: a glance at the next valley swapped the exits and shelters the
    // emergency sheet reads, and dropped the line being followed.
    expect(viewMayChangeRegion({ ...free, [k]: true })).toBe(false);
  });
});

describe('lookingAtRegion: whether the view is on a region\'s own map', () => {
  const capeTown = regionById('cape-town');
  it('is, close in with the centre in its box', () => {
    expect(lookingAtRegion({ lon: 18.41, lat: -33.96 }, 9, capeTown)).toBe(true);
    expect(lookingAtRegion({ lon: 18.41, lat: -33.96 }, 14, capeTown)).toBe(true);
  });
  it('is not from the country view, nor anywhere else', () => {
    // Found in review: the "needs signal" card for Cape Town sat over a track in the Drakensberg.
    expect(lookingAtRegion({ lon: 18.41, lat: -33.96 }, 8.9, capeTown)).toBe(false);
    expect(lookingAtRegion({ lon: 28.9, lat: -28.75 }, 12, capeTown)).toBe(false);
  });
});

describe('regionTapped: which region a tap on the country view goes to', () => {
  const capeTown = regionById('cape-town');
  const hex = regionById('hex-river');
  const winelands = regionById('cape-winelands');
  const free = { enteredArea: false, taken: false };
  const inHexOnly = { lon: 19.8, lat: -33.3 };
  // Inside both the Winelands and the Hex River boxes.
  const inBoth = { lon: 19.2, lat: -33.6 };

  it('is the region whose box was tapped', () => {
    expect(regionTapped(inHexOnly, 7, capeTown, free)?.id).toBe('hex-river');
  });

  it('is none outside every box, close in, or inside an entered area', () => {
    expect(regionTapped({ lon: 25, lat: -29 }, 7, capeTown, free)).toBeNull();
    expect(regionTapped(inHexOnly, 9, capeTown, free)).toBeNull();
    expect(regionTapped(inHexOnly, 7, capeTown, { ...free, enteredArea: true })).toBeNull();
  });

  it('is none when something on the map took the tap: a pin is opened, the region is not also framed', () => {
    // Found in review: a tap on a pin below zoom 9 did both.
    expect(regionTapped(inHexOnly, 7, capeTown, { ...free, taken: true })).toBeNull();
  });

  it('where two boxes overlap, stays with the one already up', () => {
    // Found in review: the tap went to whichever box happened to be drawn last.
    expect(regionTapped(inBoth, 7, hex, free)?.id).toBe('hex-river');
    expect(regionTapped(inBoth, 7, winelands, free)?.id).toBe('cape-winelands');
  });

  it('where two boxes overlap and neither is up, goes to the one whose middle is nearer', () => {
    // (19.2, -33.6) is 0.46 degrees from the middle of the Hex River and 0.33 from the Winelands'.
    expect(regionTapped(inBoth, 7, capeTown, free)?.id).toBe('cape-winelands');
    // Still inside both, up in the Winelands' north-east corner: the Hex River's middle is nearer.
    expect(regionTapped({ lon: 19.28, lat: -33.52 }, 7, capeTown, free)?.id).toBe('hex-river');
  });
});

describe('groupOf', () => {
  it("the Drakensberg's two halves are one group", () => {
    expect(groupOf(regionById('drakensberg-north'))).toBe('drakensberg');
    expect(groupOf(regionById('drakensberg-south'))).toBe('drakensberg');
  });
  it('the Wild Coast and Pondoland are one group, and share an edge without overlapping', () => {
    const [wild, pondo] = [regionById('wild-coast'), regionById('pondoland')];
    expect([groupOf(wild), groupOf(pondo)]).toEqual(['wild-coast', 'wild-coast']);
    expect(wild.bbox.north).toBe(pondo.bbox.south);
    // The KZN South Coast's box is west 30.10, south -31.10: they meet along 31.10 S.
    expect(pondo.bbox.north).toBe(-31.1);
    expect(pondo.bbox.east).toBeGreaterThanOrEqual(30.1);
  });
  it('a region with no group is its own', () => {
    expect(groupOf(regionById('cape-town'))).toBe('cape-town');
  });
  it('carries the groups tools/tiles/regions.json builds', () => {
    for (const r of regions.regions as { id: string; group?: string }[]) expect(regionById(r.id).group, r.id).toBe(r.group);
  });
});
