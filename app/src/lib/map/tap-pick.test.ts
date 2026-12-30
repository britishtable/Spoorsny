import { describe, expect, it } from 'vitest';
import {
  BAND_KINDS, KIND_LABEL, decideTap, dedupe, rankHits, trailAnswers, yieldToOpenHike, zoomBand,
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
      h('place', 'place'), h('cliff', 'cliff'), h('waterway', 'waterway'), h('path', 'path'), h('own-hike', 'own-hike'), h('own-route', 'own-route'),
      h('trip-day', 'trip-day'), h('hike-all', 'hike-all'), h('water', 'water'), h('gate', 'gate'), h('landmark', 'lm'),
      h('cluster', 'cluster'), h('route', 'route'), h('hike-day', 'hike-day'), h('explore-place', 'explore'),
      h('hike-mark', 'mark'), h('waypoint', 'waypoint'), h('waypoint', 'near', false)
    ];
    // Out band emphasises only places, so everything else shows the tap order.
    expect(rankHits(hits, 'out').map((x) => x.key)).toEqual([
      'place', 'waypoint', 'mark', 'explore', 'hike-day', 'route', 'cluster', 'water', 'gate', 'lm', 'hike-all',
      'trip-day', 'own-hike', 'own-route', 'path', 'waterway', 'cliff', 'near'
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
      h('waterway', 'ww:1'), h('cliff', 'cliff:2'), h('path', 'path:contour')];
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

  it('in the out band a pin under the finger over a place\'s fill opens the pin (R16 supersedes R8)', () => {
    const fill = h('place', 'place:k', true, { fillOnly: true });
    expect(decideTap([fill, h('route', 'route:a', true, { layer: 'pins' })], 'out')).toMatchObject({ kind: 'open', hit: { key: 'route:a' } });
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

  it('several routes drawn on one shared path, and nothing else under, are one leg: the first opens', () => {
    const line = (id: string, layer = 'area-trails') => h('route', `route:${id}`, true, { layer, data: { routeId: id } });
    expect(decideTap([line('skeleton'), line('smuts', 'area-trails-faint'), h('landmark', 'lm:x', false)], 'mid'))
      .toMatchObject({ kind: 'open', hit: { key: 'route:skeleton' } });
    // A pin is not a line on the path: it is drawn over them, and opens (R16). A path under the
    // finger is something else under it.
    expect(decideTap([line('skeleton'), h('route', 'route:smuts', true, { layer: 'pins' })], 'mid')).toMatchObject({ kind: 'open', hit: { key: 'route:smuts' } });
    // Close in, a path under the finger is something else under it (R20 keeps the list there).
    expect(chosen([line('skeleton'), line('smuts'), h('path', 'path:contour')], 'close')).toEqual(['path:contour', 'route:skeleton', 'route:smuts']);
  });

  it('a shared leg on both trail layers opens on area-trails, whose click holds the others', () => {
    const line = (id: string, layer: string) => h('route', `route:${id}`, true, { layer, data: { routeId: id } });
    for (const band of ['out', 'mid', 'close'] as const) {
      expect(decideTap([line('smuts', 'area-trails-faint'), line('skeleton', 'area-trails'), line('nursery', 'area-trails')], band))
        .toMatchObject({ kind: 'open', hit: { key: 'route:skeleton', layer: 'area-trails' } });
    }
    expect(decideTap([line('smuts', 'area-trails-faint'), line('skeleton', 'area-trails')], 'mid'))
      .toMatchObject({ kind: 'open', hit: { layer: 'area-trails' } });
  });
});

describe('point targets before lines (R16)', () => {
  const path = h('path', 'path:contour', true, { layer: 'paths' });
  const stream = h('waterway', 'ww:x', true, { layer: 'waterways' });
  const line = (id: string) => h('route', `route:${id}`, true, { layer: 'area-trails', data: { routeId: id } });

  it.each([
    ['a pin', h('route', 'route:a', true, { layer: 'pins' })],
    ['a landmark', h('landmark', 'lm:x', true, { layer: 'peaks-dot' })],
    ['a gate', h('gate', 'lm:gate', true, { layer: 'landmark-gates' })],
    ['an Explore place', h('explore-place', 'lm:e', true, { layer: 'explore-places' })],
    ['a marked spot', h('waypoint', 'wp:1', true, { layer: 'waypoints-dot' })],
    ['a cluster', h('cluster', 'cluster:1', true, { layer: 'pins-cluster' })]
  ] as const)('%s on a path, a stream and another route\'s line opens, in every band', (_, target) => {
    for (const band of ['out', 'mid', 'close'] as const) {
      expect(decideTap([path, line('b'), stream, target], band)).toMatchObject({ kind: 'open', hit: { key: target.key } });
    }
  });

  it("an open hike's mark opens over its day lines meeting under it; a day line alone opens over lines", () => {
    const mark = h('hike-mark', 'mark:night', true, { layer: 'hike-night' });
    const day = (n: number) => h('hike-day', `day:${n}`, true, { layer: 'hike-day-line' });
    expect(decideTap([day(1), day(2), mark, path, line('b')], 'mid')).toMatchObject({ kind: 'open', hit: { key: 'mark:night' } });
    expect(decideTap([day(1), path, line('b'), stream], 'close')).toMatchObject({ kind: 'open', hit: { key: 'day:1' } });
    expect(chosen([day(1), day(2), path], 'mid')).toEqual(['day:1', 'day:2', 'path:contour']);
  });

  it('two point targets drawn over each other still give a list, led by them in the tap order', () => {
    expect(chosen([h('landmark', 'lm:x'), path, h('route', 'route:a', true, { layer: 'pins' })], 'close'))
      .toEqual(['route:a', 'lm:x', 'path:contour']);
    // An open hike's night mark at a hut where other routes' pins start: the mark leads, though the
    // mid band ranks day lines and routes first.
    const day = (n: number) => h('hike-day', `day:${n}`, true, { layer: 'hike-day-line' });
    const pin = (id: string) => h('route', `route:${id}`, true, { layer: 'pins' });
    expect(chosen([day(1), day(2), pin('a'), pin('b'), pin('c'), h('hike-mark', 'mark:night', true, { layer: 'hike-night' })], 'mid'))
      .toEqual(['mark:night', 'route:a', 'route:b', 'route:c', 'day:1']);
  });

  it('close in, lines alone still give a list: a route line across a path', () => {
    expect(chosen([line('a'), path], 'close')).toEqual(['path:contour', 'route:a']);
  });

  it('a point target only near does not take the tap from a line under the finger', () => {
    expect(decideTap([path, h('landmark', 'lm:x', false)], 'close')).toMatchObject({ kind: 'open', hit: { key: 'path:contour' } });
  });
});

describe('a route line over its own path (R20)', () => {
  const path = h('path', 'path:contour', true, { layer: 'paths' });
  const stream = h('waterway', 'ww:x', true, { layer: 'waterways' });
  const cliff = h('cliff', 'cliff:x', true, { layer: 'cliffs' });
  const line = (id: string, layer = 'area-trails') => h('route', `route:${id}`, true, { layer, data: { routeId: id } });

  it('out and mid, the route opens on its trail layer, so the leg card answers', () => {
    for (const band of ['out', 'mid'] as const) {
      const d = decideTap([line('a'), path], band);
      expect(d).toMatchObject({ kind: 'open', hit: { key: 'route:a', layer: 'area-trails' } });
      expect(trailAnswers(d, 'area-trails')).toBe(true);
      expect(decideTap([path, stream, cliff, line('a', 'area-trails-faint')], band)).toMatchObject({ kind: 'open', hit: { key: 'route:a' } });
    }
  });

  it('out and mid, several routes on one path are still one leg', () => {
    for (const band of ['out', 'mid'] as const) {
      expect(decideTap([line('a'), line('b'), path], band)).toMatchObject({ kind: 'open', hit: { key: 'route:a' } });
    }
  });

  it('close in, where paths are emphasised, the list stays', () => {
    expect(chosen([line('a'), path], 'close')).toEqual(['path:contour', 'route:a']);
  });

  it('a route line only near the finger leaves the path under it', () => {
    expect(decideTap([h('route', 'route:a', false, { layer: 'area-trails' }), path], 'mid')).toMatchObject({ kind: 'open', hit: { key: 'path:contour' } });
  });

  it("a photo's pin under the finger opens over its hike's line", () => {
    expect(decideTap([h('photo', 'photo:1', true, { layer: 'photo-pins' }), h('own-hike', 'line:1')], 'close'))
      .toMatchObject({ kind: 'open', hit: { key: 'photo:1' } });
  });

  it('a photo pin and a marked spot on one point make a list', () => {
    expect(chosen([h('photo', 'photo:1'), h('waypoint', 'wp:1'), h('own-hike', 'line:1')], 'close')).toEqual(['wp:1', 'photo:1', 'line:1']);
  });

  it('other lines under the finger still make a list with it', () => {
    expect(chosen([line('a'), h('own-hike', 'line:1'), path], 'mid')).toEqual(['route:a', 'line:1', 'path:contour']);
  });
});

describe('yieldToOpenHike', () => {
  const pin = h('route', 'route:otter', true, { layer: 'pins', data: { routeId: 'otter' } });
  const other = h('route', 'route:smuts', true, { layer: 'pins', data: { routeId: 'smuts' } });

  it("drops the open hike's own route where its day line or a mark is under the finger", () => {
    const day = h('hike-day', 'day:2', true, { layer: 'hike-day-line' });
    expect(yieldToOpenHike([pin, day, other], 'otter').map((x) => x.key)).toEqual(['day:2', 'route:smuts']);
    const mark = h('hike-mark', 'mark:night', true, { layer: 'hike-night' });
    expect(decideTap(yieldToOpenHike([pin, mark], 'otter'), 'mid')).toMatchObject({ kind: 'open', hit: { key: 'mark:night' } });
  });

  it('keeps the pin where the day line is only near, or no hike is open', () => {
    const near = h('hike-day', 'day:2', false, { layer: 'hike-day-line' });
    expect(yieldToOpenHike([pin, near], 'otter')).toHaveLength(2);
    expect(yieldToOpenHike([pin, h('hike-day', 'day:2')], null)).toHaveLength(2);
  });
});

describe('trailAnswers', () => {
  const route = (layer: string, under = true) => ({ kind: 'open' as const, hit: h('route', 'route:a', under, { layer }) });

  it("is a route opened from under the finger on that trail layer: the trail's own handler opens its leg", () => {
    expect(trailAnswers(route('area-trails'), 'area-trails')).toBe(true);
    expect(trailAnswers(route('area-trails'))).toBe(true);
    expect(trailAnswers(route('area-trails'), 'area-trails-faint')).toBe(false);
  });

  it('is not a pin, a line only near the finger (its handler never fires), a list or nothing', () => {
    expect(trailAnswers(route('pins'))).toBe(false);
    expect(trailAnswers(route('area-trails', false))).toBe(false);
    expect(trailAnswers({ kind: 'choose', hits: [] })).toBe(false);
    expect(trailAnswers({ kind: 'none' })).toBe(false);
  });
});

describe('KIND_LABEL', () => {
  it('has a short word for every kind', () => {
    for (const word of Object.values(KIND_LABEL)) expect(word).toMatch(/^[A-Z][a-z]+( [a-z]+){0,2}$/);
    expect(KIND_LABEL).toMatchObject({ route: 'Route', place: 'Place', cluster: 'Routes' });
  });
});
