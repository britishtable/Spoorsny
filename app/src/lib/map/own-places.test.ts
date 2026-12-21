import { describe, it, expect, vi } from 'vitest';
import { addOwnPlaces } from './own-places';
import { buildStyle, PLACE_LAYERS } from './style';

const style = buildStyle('selfhosted', '/app');

function fakeMap(ids: string[]) {
  const sources: Record<string, unknown> = {};
  const layers = new Map<string, Record<string, unknown>>();
  return {
    ids, sources, layers,
    getLayer: (id: string) => (ids.includes(id) ? {} : undefined),
    addSource: vi.fn((id: string, s: unknown) => { sources[id] = s; }),
    addLayer: vi.fn((l: { id: string }, before?: string) => {
      layers.set(l.id, l as never);
      ids.splice(before ? ids.indexOf(before) : ids.length, 0, l.id);
    })
  };
}

describe('addOwnPlaces', () => {
  const run = () => {
    const map = fakeMap(style.layers.map((l) => l.id));
    addOwnPlaces(map as never, '/app');
    return map;
  };

  it('reads the outlines and their label points from the built data', () => {
    expect(run().sources).toEqual({
      'own-places': { type: 'geojson', data: '/app/data/places.geojson' },
      'own-places-labels': { type: 'geojson', data: '/app/data/places-labels.geojson' }
    });
  });

  it('draws each layer as its parks twin does, from its own source', () => {
    const map = run();
    for (const [part, source] of [['fill', 'own-places'], ['outline', 'own-places'], ['label', 'own-places-labels']]) {
      const twin = style.layers.find((l) => l.id === `parks-${part}`) as unknown as Record<string, unknown>;
      const own = map.layers.get(`own-places-${part}`)!;
      const { id: _a, source: _b, 'source-layer': _c, ...want } = twin;
      const { id: _d, source: got, ...rest } = own;
      expect(got).toBe(source);
      expect(rest).toEqual(want);
    }
  });

  it('stacks each one directly over its twin', () => {
    const { ids } = run();
    for (const part of ['fill', 'outline', 'label']) {
      expect(ids[ids.indexOf(`parks-${part}`) + 1]).toBe(`own-places-${part}`);
    }
  });

  it('adds the layers the Layers sheet will own', () => {
    const map = run();
    for (const id of PLACE_LAYERS) expect(map.ids).toContain(id);
  });

  it('adds nothing to a basemap with no places', () => {
    const map = fakeMap(['basemap']);
    addOwnPlaces(map as never, '');
    expect(map.addSource).not.toHaveBeenCalled();
    expect(map.addLayer).not.toHaveBeenCalled();
  });
});
