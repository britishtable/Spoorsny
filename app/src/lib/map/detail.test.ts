import { describe, expect, it } from 'vitest';
import { MAX_LEAD, SOONER_LAYERS, applyDetail, minzoomsOf, readStoredDetail } from './detail';
import { buildStyle, POI_KINDS } from './style';
import { REGIONS } from './region';
import { REGION_FROM_ZOOM } from './backdrop';

/** A map stand-in that records zoom ranges the way MapLibre keeps them. */
function fakeMap(layers: { id: string; minzoom?: number; maxzoom?: number }[]) {
  const byId = new Map(layers.map((l) => [l.id, { ...l }]));
  return {
    getLayer: (id: string) => byId.get(id),
    setLayerZoomRange: (id: string, min: number, max: number) => Object.assign(byId.get(id)!, { minzoom: min, maxzoom: max }),
    byId
  };
}

describe('show details sooner', () => {
  it('lets the hiker bring details in up to three zoom levels earlier', () => {
    expect(MAX_LEAD).toBe(3);
  });

  it('names only layers that exist in every region style, and covers landmarks, trails and peaks', () => {
    for (const region of REGIONS) {
      const ids = new Set(buildStyle('selfhosted', '', region).layers.map((l) => l.id));
      for (const id of SOONER_LAYERS) expect(ids.has(id), `${region.id}: ${id}`).toBe(true);
    }
    for (const [kind] of POI_KINDS) {
      expect(SOONER_LAYERS).toContain(`pois-${kind}-dot`);
      expect(SOONER_LAYERS).toContain(`pois-${kind}`);
    }
    expect(SOONER_LAYERS).toEqual(expect.arrayContaining(['paths', 'paths-named', 'peaks-major', 'peaks-minor', 'peaks-dot']));
    // The bike lines and every trail's name come in with the paths they belong to.
    expect(SOONER_LAYERS).toEqual(expect.arrayContaining(['paths-bike-only', 'paths-bike-shared', 'paths-named-all']));
    // The headline peaks already show from z8; contours and shading are not "details".
    expect(SOONER_LAYERS).not.toContain('peaks-headline');
    expect(SOONER_LAYERS).not.toContain('contours-index');
  });

  it('lowers each layer from its own starting zoom, and puts it back', () => {
    const map = fakeMap([{ id: 'paths', minzoom: 12 }, { id: 'pois-hut-dot', minzoom: 10 }, { id: 'contours-index', minzoom: 10 }]);
    const base = minzoomsOf(map);
    applyDetail(map, base, 2);
    expect(map.byId.get('paths')!.minzoom).toBe(10);
    expect(map.byId.get('pois-hut-dot')!.minzoom).toBe(9);
    expect(map.byId.get('contours-index')!.minzoom).toBe(10);
    // Applying twice does not keep lowering: it works from the style's own values.
    applyDetail(map, base, 3);
    expect(map.byId.get('paths')!.minzoom).toBe(9);
    applyDetail(map, base, 0);
    expect(map.byId.get('paths')!.minzoom).toBe(12);
    expect(map.byId.get('pois-hut-dot')!.minzoom).toBe(10);
  });

  it('keeps a layer with no minzoom, and its maxzoom, as they are', () => {
    const map = fakeMap([{ id: 'peaks-dot', maxzoom: 18 }]);
    applyDetail(map, minzoomsOf(map), 3);
    expect(map.byId.get('peaks-dot')).toEqual({ id: 'peaks-dot', maxzoom: 18 });
  });

  it('remembers the choice, and starts on standard', () => {
    expect(readStoredDetail(null)).toBe(0);
    expect(readStoredDetail('1')).toBe(1);
    expect(readStoredDetail('3')).toBe(3);
    expect(readStoredDetail('9')).toBe(3);
    expect(readStoredDetail('nonsense')).toBe(0);
  });

  it("keeps the earlier two-way choice: 'sooner' was two levels", () => {
    expect(readStoredDetail('sooner')).toBe(2);
    expect(readStoredDetail('standard')).toBe(0);
  });
});

describe("show details sooner, on the country map", () => {
  // Found in review: sooner brought a region's huts and peaks in at zoom 7 and 8, over the
  // country view, where nothing else of the region is drawn.
  it.each(REGIONS.map((r) => [r.id, r] as const))("%s: nothing of the region comes in before the region's own map does", (_id, region) => {
    const layers = buildStyle('selfhosted', '', region).layers as { id: string; minzoom?: number; maxzoom?: number }[];
    const map = fakeMap(layers);
    applyDetail(map, minzoomsOf(map), MAX_LEAD);
    for (const id of SOONER_LAYERS) {
      const l = map.byId.get(id);
      if (l) expect(l.minzoom ?? 0, id).toBeGreaterThanOrEqual(REGION_FROM_ZOOM);
    }
  });

  it('still brings in sooner whatever starts above that zoom', () => {
    const map = fakeMap([{ id: 'paths', minzoom: 12 }, { id: 'pois-hut-dot', minzoom: 10 }]);
    applyDetail(map, minzoomsOf(map), 2);
    expect(map.byId.get('paths')!.minzoom).toBe(10);
    expect(map.byId.get('pois-hut-dot')!.minzoom).toBe(REGION_FROM_ZOOM);
  });
});
