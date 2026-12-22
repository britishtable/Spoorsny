import { describe, expect, it } from 'vitest';
import { onDot, oncePerTap, POINTER_OWNERS, TAP_ORDER, wireAreaEvents } from './area-layers';

/** A map whose style has `layers`, and whose drawn features at any point are on `hit`. */
const fakeMap = (layers: string[], hit: string[]) =>
  ({
    getLayer: (id: string) => (layers.includes(id) ? {} : undefined),
    queryRenderedFeatures: (_p: unknown, o: { layers: string[] }) => {
      for (const id of o.layers) if (!layers.includes(id)) throw new Error(`no layer ${id}`);
      return o.layers.filter((id) => hit.includes(id)).map((id) => ({ layer: { id } }));
    }
  }) as never;

describe('what owns the pointer over a trail', () => {
  it('is a pin or cluster, as before', () => {
    expect(onDot(fakeMap(['pins', 'pins-cluster'], ['pins']), { x: 0, y: 0 })).toBe(true);
    expect(onDot(fakeMap(['pins', 'pins-cluster'], []), { x: 0, y: 0 })).toBe(false);
  });

  it.each(['hike-day-line', 'hike-warning', 'hike-night', 'hike-waypoint'])('is an open hike’s %s too', (id) => {
    expect(POINTER_OWNERS).toContain(id);
    expect(onDot(fakeMap(['pins', 'pins-cluster', ...POINTER_OWNERS], [id]), { x: 0, y: 0 })).toBe(true);
  });

  it('asks only about layers the style has', () => {
    expect(onDot(fakeMap(['pins'], []), { x: 0, y: 0 })).toBe(false);
  });
});

describe('the tap order (tap-pick ranks kinds by it)', () => {
  const at = (id: string) => TAP_ORDER.indexOf(id);

  it('follows the draw order: Explore place, day line, pin, cluster, base-map landmark, whole hike line', () => {
    const order = ['explore-place', 'hike-day-line', 'pins', 'pins-cluster', 'landmark', 'hike-all-line'];
    for (const id of order) expect(at(id), id).toBeGreaterThanOrEqual(0);
    expect(order.map(at)).toEqual([...order.map(at)].sort((a, b) => a - b));
  });

  it("puts a trip's marked spot first, then an open hike's marks (night over warning over waypoint), all over its day line", () => {
    expect([at('trip-waypoint'), at('hike-night'), at('hike-warning'), at('hike-waypoint')]).toEqual([0, 1, 2, 3]);
    expect(at('hike-waypoint')).toBeLessThan(at('hike-day-line'));
  });

  it('ranks every pointer owner, a marked spot, an Explore place and a landmark, and nothing else', () => {
    expect([...TAP_ORDER].sort()).toEqual([...POINTER_OWNERS, 'trip-waypoint', 'explore-place', 'landmark'].sort());
  });
});

describe('one decision per tap', () => {
  it('is reached once however many handlers ask about the same tap', () => {
    let asked = 0;
    const decide = oncePerTap((p: { x: number; y: number }) => {
      asked++;
      return p.x > 0 ? 'pins' : null;
    });
    const tap = { point: { x: 5, y: 5 }, originalEvent: {} };
    // A layer-scoped handler gets its own event object, round the same DOM event.
    for (let i = 0; i < 25; i++) expect(decide({ point: { ...tap.point }, originalEvent: tap.originalEvent })).toBe('pins');
    expect(asked).toBe(1);
    expect(decide({ point: { x: -1, y: 0 }, originalEvent: {} })).toBeNull();
    expect(asked).toBe(2);
  });

  it('is asked afresh for a call with no DOM event behind it', () => {
    let asked = 0;
    const decide = oncePerTap(() => ++asked);
    decide({ point: { x: 0, y: 0 } });
    decide({ point: { x: 0, y: 0 } });
    expect(asked).toBe(2);
  });
});

/** A map that records its handlers, and fires a click on a layer with that layer's features. */
function wiredMap(layers: string[], hit: string[]) {
  const handlers: { type: string; layer?: string; fn: (e: unknown) => void }[] = [];
  const map = {
    getLayer: (id: string) => (layers.includes(id) ? {} : undefined),
    queryRenderedFeatures: (_p: unknown, o: { layers: string[] }) => o.layers.filter((id) => hit.includes(id)).map((id) => ({ layer: { id } })),
    on: (type: string, a: unknown, b?: unknown) =>
      typeof a === 'function' ? handlers.push({ type, fn: a as never }) : handlers.push({ type, layer: a as string, fn: b as never }),
    getCanvas: () => ({ style: {} }),
    getZoom: () => 14
  };
  const click = (layer: string, properties: Record<string, unknown>) => {
    const e = { point: { x: 1, y: 1 }, lngLat: { lng: 18.4, lat: -33.9 }, originalEvent: {}, features: [{ properties }] };
    for (const h of handlers) if (h.type === 'click' && h.layer === layer) h.fn(e);
  };
  return { map: map as never, click };
}

/** `trail`: the one trail layer the tap's decision leaves to its own handler, if any. `taken`: something answers the tap. */
const callbacks = ({ trail = null as string | null, taken = false } = {}) => {
  const got = { trail: [] as string[], area: [] as string[] };
  const cb = {
    onAreaMove: () => {}, onAreaLeave: () => {}, onTrailMove: () => {}, onTrailLeave: () => {},
    onAreaClick: (id: string) => got.area.push(id),
    onTrailClick: (id: string) => got.trail.push(id),
    onBlankClick: () => {}, onZoom: () => {}, washMaxZoom: () => 12,
    trailTakes: (_e: unknown, layer: string) => layer === trail,
    taken: () => taken
  };
  return { cb, got };
};

describe('a trail or wash tapped, as the tap decision says', () => {
  const layers = ['area-fill', 'area-trails', 'area-trails-approx', 'area-trails-faint', 'area-trails-faint-approx'];

  it('a trail tapped where the decision is something else (a landmark, a list) is not selected', () => {
    const { map, click } = wiredMap(layers, ['area-trails']);
    const { cb, got } = callbacks({ taken: true });
    wireAreaEvents(map, cb);
    click('area-trails', { routeId: 'r1' });
    expect(got.trail).toEqual([]);
  });

  it('a trail whose route the decision opens selects it', () => {
    const { map, click } = wiredMap(layers, ['area-trails']);
    const { cb, got } = callbacks({ trail: 'area-trails', taken: true });
    wireAreaEvents(map, cb);
    click('area-trails', { routeId: 'r1' });
    expect(got.trail).toEqual(['r1']);
  });

  it('only the trail layer the decision names answers, so one tap opens one leg', () => {
    const { map, click } = wiredMap(layers, ['area-trails', 'area-trails-faint']);
    const { cb, got } = callbacks({ trail: 'area-trails-faint', taken: true });
    wireAreaEvents(map, cb);
    click('area-trails', { routeId: 'r1' });
    click('area-trails-faint', { routeId: 'r2' });
    expect(got.trail).toEqual(['r2']);
  });

  it("a shared leg's card names every route under the finger, on the faint layers too, this layer's first", () => {
    const { map, click } = wiredMap(layers, ['area-trails']);
    const lines: Record<string, string[]> = { 'area-trails': ['r1'], 'area-trails-faint': ['r2', 'r3'] };
    (map as { queryRenderedFeatures: unknown }).queryRenderedFeatures = (_p: unknown, o: { layers: string[] }) =>
      o.layers.flatMap((id) => (lines[id] ?? []).map((routeId) => ({ layer: { id }, properties: { routeId } })));
    const under: string[][] = [];
    const { cb } = callbacks({ trail: 'area-trails', taken: true });
    wireAreaEvents(map, { ...cb, onTrailClick: (_id: string, _at: [number, number], all: string[]) => under.push(all) });
    click('area-trails', { routeId: 'r1' });
    expect(under).toEqual([['r1', 'r2', 'r3']]);
  });

  it('a wash is entered only where nothing else answers the tap', () => {
    const plain = wiredMap(layers, ['area-fill']);
    const a = callbacks();
    wireAreaEvents(plain.map, a.cb);
    plain.click('area-fill', { areaId: 'a1' });
    expect(a.got.area).toEqual(['a1']);

    const onTrail = wiredMap(layers, ['area-fill', 'area-trails']);
    const b = callbacks({ trail: 'area-trails', taken: true });
    wireAreaEvents(onTrail.map, b.cb);
    onTrail.click('area-fill', { areaId: 'a1' });
    expect(b.got.area).toEqual([]);
  });
});
