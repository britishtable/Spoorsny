import { describe, expect, it } from 'vitest';
import {
  BAND_KINDS, KIND_LABEL, decideTap, dedupe, rankHits, zoomBand,
  type TapHit, type TapKind
} from './tap-pick';

const h = (kind: TapKind, key: string, under = true, extra: Partial<TapHit> = {}): TapHit =>
  ({ kind, key, name: key, layer: kind, under, data: null, ...extra });

const chosen = (hits: TapHit[], band: 'out' | 'mid' | 'close') => {
  const d = decideTap(hits, band);
  return d.kind === 'choose' ? d.hits.map((x) => x.key) : d;
};

describe('zoomBand', () => {
  it('bands by zoom', () => {
    expect([zoomBand(10.9), zoomBand(11), zoomBand(13.9), zoomBand(14)]).toEqual(['out', 'mid', 'mid', 'close']);
  });

  it('emphasises different kinds in each band', () => {
    expect(BAND_KINDS).toEqual({
      out: ['place'],
      mid: ['route', 'cluster', 'hike-all', 'hike-day', 'trip-day'],
      close: ['path', 'landmark', 'explore-place', 'gate', 'water', 'waterway', 'trailhead']
    });
  });
});

describe('dedupe', () => {
  it('a route pin and its line are one route', () => {
    expect(dedupe([h('route', 'route:skeleton', true, { layer: 'pins' }), h('route', 'route:skeleton', false, { layer: 'area-trails' })]))
      .toEqual([expect.objectContaining({ key: 'route:skeleton', under: true, layer: 'pins' })]);
  });

  it('takes layer, data and fact from the best member: under first, then non-fill', () => {
    const [near] = dedupe([
      h('route', 'route:a', false, { layer: 'area-trails', data: 1, fact: 'line' }),
      h('route', 'route:a', true, { layer: 'pins', data: 2, fact: 'pin' })
    ]);
    expect(near).toMatchObject({ layer: 'pins', data: 2, fact: 'pin', under: true });
    const [label] = dedupe([
      h('place', 'place:k', true, { layer: 'fill', fillOnly: true }),
      h('place', 'place:k', true, { layer: 'label' })
    ]);
    expect(label.layer).toBe('label');
  });

  it('a fill does not put a near outline of its place under the finger, in either order', () => {
    const fill = h('place', 'place:k', true, { fillOnly: true });
    const outline = h('place', 'place:k', false);
    for (const hits of [[fill, outline], [outline, fill]]) {
      const [p] = dedupe(hits);
      expect(p).toMatchObject({ under: false, fillOnly: false });
    }
  });

  it('a place name under the finger stays under with its fill, in either order', () => {
    const fill = h('place', 'place:k', true, { fillOnly: true });
    const label = h('place', 'place:k', true);
    for (const hits of [[fill, label], [label, fill]]) {
      const [p] = dedupe(hits);
      expect(p).toMatchObject({ under: true, fillOnly: false });
    }
  });

  it('takes a name from another member when the best one has none', () => {
    const [p] = dedupe([
      h('route', 'route:a', true, { name: '', layer: 'area-trails' }),
      h('route', 'route:a', false, { name: 'Skeleton Gorge', layer: 'pins' })
    ]);
    expect(p).toMatchObject({ layer: 'area-trails', name: 'Skeleton Gorge', under: true });
  });

  it('two fill-only hits of one place stay fill-only', () => {
    const fill = h('place', 'place:k', true, { fillOnly: true });
    expect(dedupe([fill, { ...fill, layer: 'other' }])).toEqual([expect.objectContaining({ under: true, fillOnly: true })]);
  });
});

describe('rankHits', () => {
  it('puts under before near, then in-band, then the tap order, then input order', () => {
    const hits = [
      h('place', 'place'), h('cliff', 'cliff'), h('waterway', 'waterway'), h('path', 'path'), h('track', 'track'),
      h('trip-day', 'trip-day'), h('hike-all', 'hike-all'), h('water', 'water'), h('gate', 'gate'), h('landmark', 'lm'),
      h('cluster', 'cluster'), h('route', 'route'), h('hike-day', 'hike-day'), h('explore-place', 'explore'),
      h('hike-mark', 'mark'), h('waypoint', 'waypoint'), h('waypoint', 'near', false)
    ];
    // Out band emphasises only places, so everything else shows the tap order.
    expect(rankHits(hits, 'out').map((x) => x.key)).toEqual([
      'place', 'waypoint', 'mark', 'explore', 'hike-day', 'route', 'cluster', 'water', 'gate', 'lm', 'hike-all',
      'trip-day', 'track', 'path', 'waterway', 'cliff', 'near'
    ]);
    expect(rankHits([h('waypoint', 'w'), h('path', 'p')], 'close').map((x) => x.key)).toEqual(['p', 'w']);
  });

  it('leaves its argument alone', () => {
    const hits = [h('place', 'a'), h('route', 'b')];
    rankHits(hits, 'mid');
    expect(hits.map((x) => x.key)).toEqual(['a', 'b']);
  });
});

describe('decideTap', () => {
  it('one thing in reach opens directly', () => {
    expect(decideTap([h('landmark', 'lm:breakfast-rock', false)], 'close')).toEqual({ kind: 'open', hit: expect.objectContaining({ key: 'lm:breakfast-rock' }) });
  });

  it('an emphasised thing alone under the finger opens, with others only near', () => {
    const d = decideTap([h('route', 'route:a'), h('landmark', 'lm:x', false)], 'mid');
    expect(d).toMatchObject({ kind: 'open', hit: { key: 'route:a' } });
  });

  it('several under the finger give a list of at most five, emphasised first', () => {
    const hits = [h('place', 'place:kirstenbosch'), h('path', 'path:smuts'), h('route', 'route:skeleton'),
      h('landmark', 'lm:1'), h('landmark', 'lm:2'), h('path', 'path:contour')];
    const d = decideTap(hits, 'mid');
    expect(d.kind).toBe('choose');
    if (d.kind === 'choose') { expect(d.hits).toHaveLength(5); expect(d.hits[0].key).toBe('route:skeleton'); }
  });

  it('several only near give a list', () => {
    expect(chosen([h('landmark', 'lm:1', false), h('route', 'route:a', false)], 'mid')).toEqual(['route:a', 'lm:1']);
  });

  it('a place name under the finger opens over a path that is only near, though not emphasised', () => {
    const d = decideTap([h('path', 'path:smuts', false), h('place', 'place:kirstenbosch')], 'mid');
    expect(d).toMatchObject({ kind: 'open', hit: { key: 'place:kirstenbosch' } });
  });

  it('open ground inside a place closes the card except in the out band', () => {
    const fill = h('place', 'place:kirstenbosch', true, { fillOnly: true });
    expect(decideTap([fill], 'mid')).toEqual({ kind: 'none' });
    expect(decideTap([fill], 'close')).toEqual({ kind: 'none' });
    expect(decideTap([fill], 'out')).toMatchObject({ kind: 'open', hit: { key: 'place:kirstenbosch' } });
  });

  it('a fill never joins a list or blocks what is under the finger', () => {
    const fill = h('place', 'place:k', true, { fillOnly: true });
    expect(decideTap([fill, h('path', 'path:a')], 'mid')).toMatchObject({ kind: 'open', hit: { key: 'path:a' } });
    expect(chosen([fill, h('path', 'path:a', false), h('landmark', 'lm:x', false)], 'mid')).toEqual(['lm:x', 'path:a']);
  });

  it('in the out band a fill with something under the finger leads a list', () => {
    const fill = h('place', 'place:k', true, { fillOnly: true });
    expect(chosen([fill, h('route', 'route:a')], 'out')).toEqual(['place:k', 'route:a']);
  });

  it('a fill and a name of one place count as the name', () => {
    const fill = h('place', 'place:k', true, { fillOnly: true });
    expect(decideTap([fill, h('place', 'place:k')], 'mid')).toMatchObject({ kind: 'open', hit: { key: 'place:k', fillOnly: false } });
  });

  it('a cluster under the finger with a landmark beside it zooms, no list', () => {
    expect(decideTap([h('cluster', 'cluster:1'), h('landmark', 'lm:x', false)], 'mid')).toMatchObject({ kind: 'open', hit: { kind: 'cluster' } });
  });

  it('nothing is nothing', () => {
    expect(decideTap([], 'close')).toEqual({ kind: 'none' });
  });
});

describe('KIND_LABEL', () => {
  it('has a short word for every kind', () => {
    for (const word of Object.values(KIND_LABEL)) expect(word).toMatch(/^[A-Z][a-z]+( [a-z]+)?$/);
    expect(KIND_LABEL).toMatchObject({ route: 'Route', place: 'Place', cluster: 'Routes' });
  });
});
