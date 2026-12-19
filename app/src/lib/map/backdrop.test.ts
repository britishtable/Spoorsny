import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  BACKDROP_BOUNDS, REGION_FROM_ZOOM, backdropLayers, backdropLabels, regionFloor, regionOutlines, inBackdrop, noDetailHere, showThroughRegion
} from './backdrop';
import { BACKDROP_ARCHIVES, backdropArchiveUrl, backdropSources } from './backdrop-archives';
import { REGIONS, regionById } from './region';
import { buildStyle } from './style';

/** A zoom-interpolated paint value at one zoom: ['interpolate', ['linear'], ['zoom'], z0, v0, z1, v1, ...]. */
function at(value: unknown, zoom: number): number {
  if (typeof value === 'number') return value;
  const stops = (value as unknown[]).slice(3) as number[];
  if (zoom <= stops[0]) return stops[1];
  for (let i = 2; i < stops.length; i += 2) {
    if (zoom <= stops[i]) {
      const t = (zoom - stops[i - 2]) / (stops[i] - stops[i - 2]);
      return stops[i - 1] + t * (stops[i + 1] - stops[i - 1]);
    }
  }
  return stops[stops.length - 1];
}

describe('the country backdrop', () => {
  it('covers the box its archives are built for', () => {
    // tools/tiles/build-backdrop.sh builds exactly this box: the camera is held to it, so a
    // wider box here would show where the data ends.
    const script = readFileSync('../tools/tiles/build-backdrop.sh', 'utf-8');
    expect(script).toContain('W=14; S=-37; E=35.5; N=-20.5');
    expect(BACKDROP_BOUNDS).toEqual({ west: 14, south: -37, east: 35.5, north: -20.5 });
  });

  it("begins a region's own map at zoom 9, where the backdrop's detail ends", () => {
    expect(REGION_FROM_ZOOM).toBe(9);
    expect(backdropSources('').backdrop).toMatchObject({ type: 'vector', maxzoom: 9 });
  });

  it('reads its two archives from the same address on the website and in the app', () => {
    expect(BACKDROP_ARCHIVES).toEqual(['backdrop', 'backdrop-relief']);
    expect(backdropArchiveUrl('backdrop', '/base')).toBe('/base/tiles/backdrop-za.pmtiles');
    expect(backdropArchiveUrl('backdrop-relief', '')).toBe('/tiles/backdrop-relief-za.pmtiles');
    const s = backdropSources('/base');
    expect(s.backdrop).toMatchObject({ url: 'pmtiles:///base/tiles/backdrop-za.pmtiles' });
    expect(s['backdrop-relief']).toMatchObject({
      type: 'raster', url: 'pmtiles:///base/tiles/backdrop-relief-za.pmtiles', tileSize: 256, maxzoom: 8
    });
  });

  it('draws only what the backdrop archive carries', () => {
    // The layers tools/tiles/profile/backdrop-profile.yml writes.
    const built = ['ocean', 'countries', 'provinces', 'water', 'rivers', 'roads', 'places', 'parks'];
    const region = regionById('cape-town');
    for (const l of [...backdropLayers(), ...backdropLabels(region)] as { id: string; source?: string; 'source-layer'?: string }[]) {
      if (l.source === 'backdrop') expect(built, l.id).toContain(l['source-layer']);
      else expect(l.source, l.id).toBe('backdrop-relief');
    }
  });

  it('names its layers, in the order they are drawn', () => {
    expect(backdropLayers().map((l) => l.id)).toEqual([
      'backdrop-parks', 'backdrop-relief', 'backdrop-provinces', 'backdrop-countries',
      'backdrop-water', 'backdrop-rivers', 'backdrop-roads-primary', 'backdrop-roads-trunk',
      'backdrop-ocean'
    ]);
  });

  it('draws the sea over the border lines, which run out across territorial water', () => {
    const ids = backdropLayers().map((l) => l.id);
    expect(ids.indexOf('backdrop-ocean')).toBeGreaterThan(ids.indexOf('backdrop-provinces'));
    expect(ids.indexOf('backdrop-ocean')).toBeGreaterThan(ids.indexOf('backdrop-countries'));
  });

  it("shades at the region's own strength from zoom 9 on, so the ground is one tone across a region's edge", () => {
    // A relief raster is grey where the ground is flat, so its opacity is also how dark the
    // paper is. Faded out past zoom 11 (the first build), bare paper met the region's grey
    // along a hard slab at every edge. Kept on and matched, the blurred zoom-8 shading is
    // exactly the even tone wanted there.
    const relief = backdropLayers().find((l) => l.id === 'backdrop-relief') as { paint: Record<string, unknown> };
    const region = buildStyle('selfhosted', '').layers.find((l) => l.id === 'hillshade') as { paint: Record<string, unknown> };
    for (const zoom of [9, 10, 11, 12, 13, 13.5, 14, 15, 16]) {
      expect(at(relief.paint['raster-opacity'], zoom), `zoom ${zoom}`).toBeCloseTo(at(region.paint['raster-opacity'], zoom), 5);
    }
    // Below the regions it gives the country its shape.
    expect(at(relief.paint['raster-opacity'], 5)).toBeGreaterThan(0.2);
  });

  it('keeps every line visibly on where it starts, not a sub-pixel hairline', () => {
    for (const l of backdropLayers() as { id: string; type: string; minzoom?: number; paint: Record<string, unknown> }[]) {
      if (l.type === 'line') expect(at(l.paint['line-width'], l.minzoom ?? 0), l.id).toBeGreaterThanOrEqual(0.8);
    }
  });

  it("names towns and cities, but not inside the region on screen once its own names are drawn", () => {
    const region = regionById('hex-river');
    const { west, south, east, north } = region.bbox;
    const labels = backdropLabels(region) as { id: string; filter: unknown[] }[];
    expect(labels.map((l) => l.id)).toEqual(['backdrop-towns', 'backdrop-cities']);
    const outsideOrZoomedOut = [
      'any',
      ['<', ['zoom'], REGION_FROM_ZOOM],
      ['!', ['within', { type: 'Polygon', coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] }]]
    ];
    for (const l of labels) expect(JSON.stringify(l.filter), l.id).toContain(JSON.stringify(outsideOrZoomedOut));
  });
});

describe("the floor under a region's own map", () => {
  it.each(REGIONS.map((r) => [r.id, r] as const))('is exactly the box of %s, in the paper colour', (_, region) => {
    const { source, layer } = regionFloor(region);
    const { west, south, east, north } = region.bbox;
    expect(source).toEqual({
      type: 'geojson',
      data: {
        type: 'Feature', properties: {},
        geometry: { type: 'Polygon', coordinates: [[[west, south], [east, south], [east, north], [west, north], [west, south]]] }
      }
    });
    expect(layer).toMatchObject({ id: 'region-floor', type: 'fill', source: 'region-floor' });
    expect((layer as { paint: Record<string, unknown> }).paint['fill-color']).toBe('#f4f1ea');
  });

  it('is clear at zoom 8.5 and solid by zoom 9, so the backdrop gives way as the region begins', () => {
    const { layer } = regionFloor(regionById('cape-town'));
    const opacity = (layer as { paint: Record<string, unknown> }).paint['fill-opacity'];
    expect(at(opacity, 8.5)).toBe(0);
    expect(at(opacity, 8.75)).toBeGreaterThan(0);
    expect(at(opacity, REGION_FROM_ZOOM)).toBe(1);
    expect(at(opacity, 14)).toBe(1);
  });
});

describe('the regions, drawn on the country', () => {
  const { source, layers } = regionOutlines();

  it('has one box for each region, carrying its id and its name', () => {
    const features = (source.data as unknown as { features: { properties: { id: string; label: string }; geometry: { coordinates: number[][][] } }[] }).features;
    expect(features.map((f) => f.properties.id)).toEqual(REGIONS.map((r) => r.id));
    expect(features.map((f) => f.properties.label)).toEqual(REGIONS.map((r) => r.label));
    const hex = regionById('hex-river').bbox;
    expect(features[1].geometry.coordinates[0][0]).toEqual([hex.west, hex.south]);
    expect(features[1].geometry.coordinates[0][2]).toEqual([hex.east, hex.north]);
  });

  it('is a tint, an outline and a name', () => {
    expect(layers.map((l) => [l.id, l.type])).toEqual([
      ['region-outline-fill', 'fill'], ['region-outline-line', 'line'], ['region-outline-name', 'symbol']
    ]);
    for (const l of layers) expect((l as { source: string }).source).toBe('region-outlines');
  });

  it('shows on the country view and is gone by zoom 11, inside a region', () => {
    const paint = (id: string) => (layers.find((l) => l.id === id) as { paint: Record<string, unknown> }).paint;
    expect(at(paint('region-outline-fill')['fill-opacity'], 7)).toBeGreaterThan(0);
    expect(at(paint('region-outline-line')['line-opacity'], 7)).toBeGreaterThan(0);
    expect(at(paint('region-outline-fill')['fill-opacity'], 11)).toBe(0);
    expect(at(paint('region-outline-line')['line-opacity'], 11)).toBe(0);
    expect(at(paint('region-outline-name')['text-opacity'], 7)).toBe(1);
    expect(at(paint('region-outline-name')['text-opacity'], 11)).toBe(0);
  });
});

describe('outside the regions', () => {
  const karoo = { lon: 22.0, lat: -32.0 };

  it('knows what is inside the country box', () => {
    expect(inBackdrop(29.3, -29.0)).toBe(true);
    expect(inBackdrop(18.4, -34.0)).toBe(true);
    expect(inBackdrop(17.0, -19.0)).toBe(false);
    expect(inBackdrop(40.0, -30.0)).toBe(false);
  });

  it('never says a region has no detail', () => {
    for (const r of REGIONS) {
      const mid = { lon: (r.bbox.west + r.bbox.east) / 2, lat: (r.bbox.south + r.bbox.north) / 2 };
      for (const zoom of [4, 9, 10.5, 14, 17]) expect(noDetailHere(mid, zoom), `${r.id} ${zoom}`).toBe(false);
    }
  });

  it('says so outside every region only once close in, where the backdrop has run out', () => {
    // The backdrop is built to zoom 9; a little past it, it still reads as a map.
    expect(noDetailHere(karoo, 6)).toBe(false);
    expect(noDetailHere(karoo, 10)).toBe(false);
    expect(noDetailHere(karoo, 10.5)).toBe(true);
    expect(noDetailHere(karoo, 14)).toBe(true);
  });
});

describe("a region whose own map cannot be had (the app, no signal, no download)", () => {
  // Seen on the emulator: the country map drew, but the region's paper floor covered it
  // inside the region's box, exactly where the hiker is: paper and a coastline.
  const region = regionById('cape-town');
  const fake = () => {
    const calls: unknown[][] = [];
    const map = {
      getLayer: (id: string) => (id === 'not-there' ? undefined : { id }),
      setLayoutProperty: (...a: unknown[]) => { calls.push(['layout', ...a]); },
      setFilter: (...a: unknown[]) => { calls.push(['filter', ...a]); }
    };
    return { map, calls };
  };
  const within = (filter: unknown) => JSON.stringify(filter).includes('"within"');

  it('names towns everywhere when there is no region to give way to', () => {
    for (const l of backdropLabels(null)) expect(within((l as { filter: unknown }).filter), l.id).toBe(false);
    for (const l of backdropLabels(region)) expect(within((l as { filter: unknown }).filter), l.id).toBe(true);
  });

  it("takes the region's floor off and names its towns, so the country map is the map there too", () => {
    const { map, calls } = fake();
    showThroughRegion(map, region, true);
    expect(calls).toContainEqual(['layout', 'region-floor', 'visibility', 'none']);
    const filters = calls.filter((c) => c[0] === 'filter');
    expect(filters.map((c) => c[1])).toEqual(['backdrop-towns', 'backdrop-cities']);
    for (const c of filters) expect(within(c[2])).toBe(false);
  });

  it("puts both back once the region's map is there", () => {
    const { map, calls } = fake();
    showThroughRegion(map, region, false);
    expect(calls).toContainEqual(['layout', 'region-floor', 'visibility', 'visible']);
    for (const c of calls.filter((x) => x[0] === 'filter')) expect(within(c[2])).toBe(true);
  });
});
