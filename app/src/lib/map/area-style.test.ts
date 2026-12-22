import { describe, it, expect } from 'vitest';
// MapLibre's own expression engine and validator. Evaluating the expressions
// with the renderer's code proves what a wash draws at a zoom and state; a
// shape check would only prove what the array looks like.
import {
  createPropertyExpression,
  featureFilter,
  latest,
  validateStyleMin,
  type StyleSpecification,
  type StylePropertySpecification
} from '@maplibre/maplibre-gl-style-spec';
import {
  AREA_SOURCE,
  AREA_WASH_MAX_ZOOM,
  areaFillPaint,
  areaLinePaint,
  areaLabelLayout,
  areaLabelPaint,
  washFilter,
  areaBounds,
  trailFilter,
  TRAIL_LAYERS,
  APPROX_DASH,
  trailLabelFilter,
  areaTrailPaint,
  areaTrailLabelLayout,
  areaTrailLabelPaint,
  enteredFilter,
  areaEnteredFillPaint,
  areaEnteredLinePaint,
  SIDES_WASH_MAX_ZOOM,
  washMaxZoom,
  areaFitMaxZoom,
  washFade
} from './area-style';
import { PIN_COLOR_DONE } from './pins';

const COLORS = { 'table-mountain': '#9c5b3c', 'peninsula--hout-bay': '#2f7fa8' };

type Spec = Record<string, StylePropertySpecification>;
const paintSpec = (group: string, prop: string) =>
  (latest as unknown as Record<string, Spec>)[group][prop];

/** Evaluates one paint value the way MapLibre would, for one feature at one zoom and state. */
function evaluate(
  value: unknown,
  group: string,
  prop: string,
  zoom: number,
  areaId: string,
  state: Record<string, unknown> = {}
): unknown {
  const parsed = createPropertyExpression(value, `layers[0].paint.${prop}`, paintSpec(group, prop));
  if (parsed.result !== 'success') {
    throw new Error(parsed.value.map((e) => e.message).join('; '));
  }
  const feature = { type: 'Polygon', properties: { areaId }, geometry: [] } as never;
  return parsed.value.evaluate({ zoom }, feature, state);
}

const fill = areaFillPaint(COLORS);
const line = areaLinePaint(COLORS);
const label = areaLabelPaint();

describe('washFilter', () => {
  const matches = (ids: string[], areaId: string) =>
    featureFilter(washFilter(ids), 'layers[0].filter').filter({ zoom: 10 }, {
      type: 'Polygon',
      properties: { areaId }
    } as never);

  it('matches only the ids it is given', () => {
    expect(matches(['a', 'b'], 'a')).toBe(true);
    expect(matches(['a', 'b'], 'b')).toBe(true);
    expect(matches(['a', 'b'], 'c')).toBe(false);
  });

  it('matches nothing when there is nothing to wash', () => {
    expect(matches([], 'a')).toBe(false);
  });
});

describe('area fill', () => {
  const opacity = (zoom: number, hovered: boolean) =>
    evaluate(fill['fill-opacity'], 'paint_fill', 'fill-opacity', zoom, 'table-mountain', {
      hovered
    });

  it('is 0.45 when hovered and 0.22 otherwise, at z10', () => {
    expect(opacity(10, true)).toBeCloseTo(0.45, 6);
    expect(opacity(10, false)).toBeCloseTo(0.22, 6);
  });

  it('holds full strength until z11.5', () => {
    expect(opacity(11.5, false)).toBeCloseTo(0.22, 6);
  });

  it('is gone at AREA_WASH_MAX_ZOOM, hovered or not', () => {
    expect(AREA_WASH_MAX_ZOOM).toBe(12);
    expect(opacity(AREA_WASH_MAX_ZOOM, false)).toBe(0);
    expect(opacity(AREA_WASH_MAX_ZOOM, true)).toBe(0);
    expect(opacity(14, true)).toBe(0);
  });

  it("colours each area in its own colour", () => {
    const color = (id: string) =>
      String(evaluate(fill['fill-color'], 'paint_fill', 'fill-color', 10, id));
    // Color objects stringify as rgba(); compare against the hex's channels.
    expect(color('table-mountain')).toBe('rgba(156,91,60,1)');
    expect(color('peninsula--hout-bay')).toBe('rgba(47,127,168,1)');
  });

  it('still builds a valid colour with no colours known yet', () => {
    // The page passes {} until areas.json lands; ['match'] with no pairs is invalid.
    const empty = areaFillPaint({});
    expect(() =>
      evaluate(empty['fill-color'], 'paint_fill', 'fill-color', 10, 'x')
    ).not.toThrow();
  });
});

describe('area line', () => {
  const width = (hovered: boolean) =>
    evaluate(line['line-width'], 'paint_line', 'line-width', 10, 'table-mountain', {
      hovered
    });
  const opacity = (zoom: number) =>
    evaluate(line['line-opacity'], 'paint_line', 'line-opacity', zoom, 'table-mountain');

  it('is 0.8 px, rising to 1.8 px when hovered', () => {
    expect(width(false)).toBeCloseTo(0.8, 6);
    expect(width(true)).toBeCloseTo(1.8, 6);
  });

  it('fades out between z11.5 and AREA_WASH_MAX_ZOOM', () => {
    expect(opacity(11.5)).toBeGreaterThan(0);
    expect(opacity(AREA_WASH_MAX_ZOOM)).toBe(0);
  });
});

describe('area label', () => {
  const opacity = (zoom: number) =>
    evaluate(label['text-opacity'], 'paint_symbol', 'text-opacity', zoom, 'table-mountain');

  it('has a 2.6 px #fffdf8 halo', () => {
    expect(label['text-halo-width']).toBe(2.6);
    expect(label['text-halo-color']).toBe('#fffdf8');
  });

  it('fades out between z11.5 and AREA_WASH_MAX_ZOOM', () => {
    expect(opacity(11.5)).toBe(1);
    expect(opacity(AREA_WASH_MAX_ZOOM)).toBe(0);
  });

  it('only asks for a font the app ships, or no label would draw', () => {
    // Glyphs are self-hosted (style.ts) and only Open Sans Regular is in
    // static/fonts; a stack that is not there 404s and the layer draws nothing.
    expect(areaLabelLayout()['text-font']).toEqual(['Open Sans Regular']);
  });
});

describe('accepted by the real MapLibre style validator', () => {
  it('validates all three layers', () => {
    const style = {
      version: 8,
      glyphs: 'https://example.invalid/{fontstack}/{range}.pbf',
      sources: { [AREA_SOURCE]: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
      layers: [
        { id: 'f', type: 'fill', source: AREA_SOURCE, filter: washFilter(['a']), paint: fill },
        { id: 'l', type: 'line', source: AREA_SOURCE, filter: washFilter(['a']), paint: line },
        {
          id: 's',
          type: 'symbol',
          source: AREA_SOURCE,
          filter: washFilter(['a']),
          layout: areaLabelLayout(),
          paint: label
        }
      ]
    } as unknown as StyleSpecification;
    expect(validateStyleMin(style).map((e) => e.message)).toEqual([]);
  });
});

describe('areaBounds', () => {
  it("frames the shape's outer ring", () => {
    const ring = [
      [18.4, -33.9],
      [18.5, -33.95],
      [18.45, -34.0],
      [18.4, -33.9]
    ];
    expect(areaBounds({ type: 'Polygon', coordinates: [ring] })).toEqual([
      [18.4, -34.0],
      [18.5, -33.9]
    ]);
  });

  it('returns null for a shape with no points', () => {
    expect(areaBounds({ type: 'Polygon', coordinates: [] })).toBeNull();
  });
});

describe('area label placement', () => {
  it('draws every name even where a higher symbol layer would collide', () => {
    // Placed after peak and place labels (layer order), so without this the
    // basemap's names hide the area's. Measured: two of five top-level names
    // vanished at the opening zoom.
    expect(areaLabelLayout()['text-allow-overlap']).toBe(true);
  });

  it("steps a name off a cluster's disc, trying its middle first", () => {
    // Measured: Table Mountain, Chapman's Peak, Silvermine and Simon's Town
    // printed over cluster counts at /?for=scrambles. Variable anchors are
    // tried without overlap before the overlap fallback, so the name moves
    // where there is room and still always draws where there is none.
    const anchors = areaLabelLayout()['text-variable-anchor-offset'] as unknown as unknown[];
    expect(anchors.slice(0, 2)).toEqual(['center', [0, 0]]);
    const names = anchors.filter((_, i) => i % 2 === 0);
    // Every direction, in more than one ring (a crowded area needs the far one).
    expect(new Set(names).size).toBe(9);
    expect(names.filter((n) => n === 'top').length).toBeGreaterThan(1);
    // Each offset points away from the anchor point, never back across it.
    for (let i = 0; i < anchors.length; i += 2) {
      const [x, y] = anchors[i + 1] as [number, number];
      const a = anchors[i] as string;
      if (a.includes('top')) expect(y).toBeGreaterThan(0);
      if (a.includes('bottom')) expect(y).toBeLessThan(0);
      if (a.includes('left')) expect(x).toBeGreaterThan(0);
      if (a.includes('right')) expect(x).toBeLessThan(0);
    }
  });
});

describe('area label names', () => {
  const NAMES = { 'table-mountain': 'Table Mountain', 'peninsula--hout-bay': 'Hout Bay' };
  const layoutSpec = (prop: string) => (latest as unknown as Record<string, Spec>).layout_symbol[prop];
  const name = (names: Record<string, string>, areaId: string) => {
    const parsed = createPropertyExpression(
      areaLabelLayout(names)['text-field'],
      'layers[0].layout.text-field',
      layoutSpec('text-field')
    );
    if (parsed.result !== 'success') throw new Error(parsed.value.map((e) => e.message).join('; '));
    const feature = { type: 'Polygon', properties: { areaId }, geometry: [] } as never;
    return String(parsed.value.evaluate({ zoom: 10 }, feature, {}));
  };

  it("labels each area with the name it is given", () => {
    expect(name(NAMES, 'table-mountain')).toBe('Table Mountain');
    expect(name(NAMES, 'peninsula--hout-bay')).toBe('Hout Bay');
  });

  it('labels an area with no name as nothing, not its id', () => {
    expect(name(NAMES, 'peninsula--silvermine')).toBe('');
  });

  it('is valid and draws nothing before any names are known', () => {
    expect(name({}, 'table-mountain')).toBe('');
  });
});

describe('area trails', () => {
  const routeLine = (routeId: string, role = 'main') =>
    ({ type: 'LineString', properties: { routeId, role } }) as never;
  const matches = (ids: string[], routeId: string) =>
    featureFilter(trailFilter(ids), 'layers[0].filter').filter({ zoom: 13 }, routeLine(routeId));

  /** One trail paint value, evaluated by MapLibre for a route-line feature. */
  const trail = (prop: 'line-opacity' | 'line-width' | 'line-color', lifted: boolean) => {
    const value = areaTrailPaint({ r: '#d9822b' }, 'quiet')[prop];
    const parsed = createPropertyExpression(value, `layers[0].paint.${prop}`, paintSpec('paint_line', prop));
    if (parsed.result !== 'success') throw new Error(parsed.value.map((e) => e.message).join('; '));
    return parsed.value.evaluate({ zoom: 13 }, routeLine('r'), { lifted });
  };

  it('matches only the route ids it is given, every segment of each', () => {
    expect(matches(['a', 'b'], 'a')).toBe(true);
    expect(matches(['a', 'b'], 'c')).toBe(false);
  });

  const basisLine = (routeId: string, basis?: string) =>
    ({ type: 'LineString', properties: basis ? { routeId, basis } : { routeId } }) as never;
  const takes = (which: 'mapped' | 'approximate', basis?: string) =>
    featureFilter(trailFilter(['a'], which), 'layers[0].filter').filter({ zoom: 13 }, basisLine('a', basis));

  it('with no basis asked for, takes a route whatever its basis', () => {
    expect(trailFilter(['a'])).toEqual(['in', ['get', 'routeId'], ['literal', ['a']]]);
  });

  it('mapped leaves out approximate lines, and counts a guide line with no basis as mapped', () => {
    expect(takes('mapped', 'mapped')).toBe(true);
    expect(takes('mapped')).toBe(true);
    expect(takes('mapped', 'approximate')).toBe(false);
  });

  it('approximate takes only approximate lines', () => {
    expect(takes('approximate', 'approximate')).toBe(true);
    expect(takes('approximate', 'mapped')).toBe(false);
    expect(takes('approximate')).toBe(false);
  });

  it('a basis never lets in a route that was not asked for', () => {
    const f = featureFilter(trailFilter(['a'], 'approximate'), 'layers[0].filter');
    expect(f.filter({ zoom: 13 }, basisLine('b', 'approximate'))).toBe(false);
  });

  const paintOf = (colors: Record<string, string>, strength: 'quiet' | 'faint', prop: 'line-opacity' | 'line-width' | 'line-color', routeId: string, state: Record<string, boolean> = {}) => {
    const parsed = createPropertyExpression(areaTrailPaint(colors, strength)[prop], `layers[0].paint.${prop}`, paintSpec('paint_line', prop));
    if (parsed.result !== 'success') throw new Error(parsed.value.map((e) => e.message).join('; '));
    return parsed.value.evaluate({ zoom: 13 }, routeLine(routeId), state);
  };

  it("colours each route by its own area, and a route in no area a neutral brown", () => {
    const colors = { a: '#111111', b: '#222222' };
    expect(String(paintOf(colors, 'quiet', 'line-color', 'a'))).toBe('rgba(17,17,17,1)');
    expect(String(paintOf(colors, 'quiet', 'line-color', 'b'))).toBe('rgba(34,34,34,1)');
    expect(String(paintOf(colors, 'quiet', 'line-color', 'elsewhere'))).toBe('rgba(122,110,98,1)');
  });

  it('faint is thinner and paler than quiet', () => {
    expect(paintOf({}, 'faint', 'line-opacity', 'a')).toBeCloseTo(0.22, 6);
    expect(paintOf({}, 'faint', 'line-width', 'a')).toBeCloseTo(2.5, 6);
  });

  it('a faint line still lifts to full strength under the pointer', () => {
    expect(paintOf({}, 'faint', 'line-opacity', 'a', { lifted: true })).toBeCloseTo(1, 6);
    expect(paintOf({}, 'faint', 'line-width', 'a', { lifted: true })).toBeCloseTo(7, 6);
  });

  it('a done route drawn faint is still done-green', () => {
    expect(String(paintOf({ a: '#111111' }, 'faint', 'line-color', 'a', { done: true }))).toBe('rgba(74,103,65,1)');
  });

  it('names the four line layers, faint ones first so quiet lines draw over them', () => {
    expect([...TRAIL_LAYERS]).toEqual(['area-trails-faint', 'area-trails-faint-approx', 'area-trails', 'area-trails-approx']);
    expect(APPROX_DASH).toEqual([2, 2]);
  });

  it('matches nothing for an empty area', () => {
    expect(matches([], 'a')).toBe(false);
  });

  it('is faint out, strong mid and still readable close; a lifted one is always full', () => {
    const paint = areaTrailPaint({}, 'quiet')['line-opacity'];
    const at = (z: number, lifted: boolean) =>
      evaluate(paint, 'paint_line', 'line-opacity', z, '', { lifted });
    expect(at(10, false)).toBeCloseTo(0.35, 6);
    expect(at(12, false)).toBeCloseTo(1, 6);
    expect(at(15, false)).toBeCloseTo(0.7, 6);
    expect(at(15, false) as number).toBeGreaterThanOrEqual(0.6);
    for (const z of [10, 12, 15]) expect(at(z, true)).toBeCloseTo(1, 6);
  });

  it('draws at full strength and 4 px in the mid band', () => {
    expect(trail('line-opacity', false)).toBeCloseTo(1, 6);
    expect(trail('line-width', false)).toBeCloseTo(4, 6);
  });

  it('lifts to full strength and 7 px when the feature-state says so', () => {
    expect(trail('line-opacity', true)).toBeCloseTo(1, 6);
    expect(trail('line-width', true)).toBeCloseTo(7, 6);
  });

  it("is drawn in the area's colour, lifted or not", () => {
    expect(String(trail('line-color', false))).toBe('rgba(217,130,43,1)');
    expect(String(trail('line-color', true))).toBe('rgba(217,130,43,1)');
  });

  it('draws a done route in the done green, as its pin and selected line are', () => {
    const value = areaTrailPaint({ r: '#d9822b' }, 'quiet');
    const at = (prop: 'line-opacity' | 'line-width' | 'line-color', state: Record<string, boolean>) => {
      const parsed = createPropertyExpression(value[prop], `layers[0].paint.${prop}`, paintSpec('paint_line', prop));
      if (parsed.result !== 'success') throw new Error(parsed.value.map((e) => e.message).join('; '));
      return parsed.value.evaluate({ zoom: 13 }, routeLine('r'), state);
    };
    const green = String(at('line-color', { done: true, lifted: false }));
    expect(green).toBe('rgba(74,103,65,1)');
    expect(PIN_COLOR_DONE).toBe('#4a6741');
    // Done, and as strong as any other trail at this zoom.
    expect(at('line-opacity', { done: true, lifted: false })).toBeCloseTo(1, 6);
    expect(at('line-width', { done: true, lifted: false })).toBeCloseTo(4, 6);
    // Lifting still wins the strength: full and wide, and still done-green.
    expect(String(at('line-color', { done: true, lifted: true }))).toBe(green);
    expect(at('line-opacity', { done: true, lifted: true })).toBeCloseTo(1, 6);
    expect(at('line-width', { done: true, lifted: true })).toBeCloseTo(7, 6);
    // Not done: the area colour, lifted or not.
    expect(String(at('line-color', { done: false, lifted: true }))).toBe('rgba(217,130,43,1)');
  });

  it('keeps the colour a feature-state expression, or the renderer garbles it', () => {
    // Measured in Chromium: a constant line-color beside feature-state
    // line-opacity and line-width drew the trails pale yellow and the lifted
    // one near-white. With the colour data-driven too it draws true.
    expect(JSON.stringify(areaTrailPaint({ r: '#d9822b' }, 'quiet')['line-color'])).toContain('feature-state');
  });

  it('still draws a valid colour before the area colour is known', () => {
    const style = {
      version: 8,
      sources: { s: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
      layers: [{ id: 't', type: 'line', source: 's', paint: areaTrailPaint({}, 'quiet') }]
    } as unknown as StyleSpecification;
    expect(validateStyleMin(style).map((e) => e.message)).toEqual([]);
  });

  describe('label', () => {
    const layoutSpec = (prop: string) =>
      (latest as unknown as Record<string, Spec>).layout_symbol[prop];
    const name = (names: Record<string, string>, routeId: string) => {
      const parsed = createPropertyExpression(
        areaTrailLabelLayout(names)['text-field'],
        'layers[0].layout.text-field',
        layoutSpec('text-field')
      );
      if (parsed.result !== 'success') throw new Error(parsed.value.map((e) => e.message).join('; '));
      return String(parsed.value.evaluate({ zoom: 13 }, routeLine(routeId), {}));
    };

    it("names the trail by its route id, and never shows the raw id", () => {
      expect(name({ a: 'Kasteelspoort' }, 'a')).toBe('Kasteelspoort');
      expect(name({ a: 'Kasteelspoort' }, 'b')).toBe('');
      expect(name({}, 'a')).toBe('');
    });

    const labels = (id: string | null, routeId: string, role: string) =>
      featureFilter(trailLabelFilter(id), 'layers[0].filter').filter({ zoom: 13 }, routeLine(routeId, role));

    it("labels the lifted route once, at its main segment, not each segment", () => {
      expect(labels('a', 'a', 'main')).toBe(true);
      expect(labels('a', 'a', 'approach')).toBe(false);
      expect(labels('a', 'a', 'exit')).toBe(false);
      expect(labels('a', 'b', 'main')).toBe(false);
    });

    it('labels nothing when nothing is lifted', () => {
      expect(labels(null, 'a', 'main')).toBe(false);
    });

    it('is a point label that always draws, in the one shipped font', () => {
      // Measured: along-line placement drew 0 of Atlantic (West)'s 20 names at
      // the area's fit zoom; the drawn lines turn more than text-max-angle
      // allows within a name's length.
      const layout = areaTrailLabelLayout({});
      expect(layout['symbol-placement']).toBe('point');
      expect(layout['text-allow-overlap']).toBe(true);
      expect(layout['text-font']).toEqual(['Open Sans Regular']);
    });
  });

  it('validates both layers', () => {
    const style = {
      version: 8,
      glyphs: 'https://example.invalid/{fontstack}/{range}.pbf',
      sources: { 'route-lines': { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
      layers: [
        { id: 't', type: 'line', source: 'route-lines', filter: trailFilter(['a']), paint: areaTrailPaint({ r: '#d9822b' }, 'quiet') },
        {
          id: 'tl',
          type: 'symbol',
          source: 'route-lines',
          filter: trailLabelFilter('a'),
          layout: areaTrailLabelLayout({ a: 'A' }),
          paint: areaTrailLabelPaint()
        }
      ]
    } as unknown as StyleSpecification;
    expect(validateStyleMin(style).map((e) => e.message)).toEqual([]);
  });
});

describe('the entered area', () => {
  const polygon = (areaId: string) => ({ type: 'Polygon', properties: { areaId } }) as never;
  const matches = (id: string | null, areaId: string) =>
    featureFilter(enteredFilter(id), 'layers[0].filter').filter({ zoom: 13 }, polygon(areaId));

  it('matches the entered area alone, and nothing when none is entered', () => {
    expect(matches('table-mountain--atlantic-west', 'table-mountain--atlantic-west')).toBe(true);
    expect(matches('table-mountain--atlantic-west', 'table-mountain')).toBe(false);
    expect(matches(null, 'table-mountain--atlantic-west')).toBe(false);
  });

  it('is a faint tint, fainter than a resting wash, and never fades out with zoom', () => {
    const fillPaint = areaEnteredFillPaint(COLORS);
    for (const z of [10, 12, 15]) {
      expect(evaluate(fillPaint['fill-opacity'], 'paint_fill', 'fill-opacity', z, 'table-mountain')).toBeCloseTo(0.07, 6);
    }
    expect(String(evaluate(fillPaint['fill-color'], 'paint_fill', 'fill-color', 13, 'table-mountain'))).toBe(
      'rgba(156,91,60,1)'
    );
    // A resting wash is 0.22: the entered one must not read as raised or resting.
    expect(evaluate(fill['fill-opacity'], 'paint_fill', 'fill-opacity', 10, 'table-mountain')).toBeGreaterThan(0.07);
  });

  it("is outlined with a dashed line in the area's colour", () => {
    const linePaint = areaEnteredLinePaint(COLORS);
    expect(linePaint['line-dasharray']).toEqual([3, 2]);
    expect(String(evaluate(linePaint['line-color'], 'paint_line', 'line-color', 13, 'peninsula--hout-bay'))).toBe(
      'rgba(47,127,168,1)'
    );
    expect(evaluate(linePaint['line-opacity'], 'paint_line', 'line-opacity', 15, 'peninsula--hout-bay')).toBeGreaterThan(0.5);
  });

  it('makes valid layers', () => {
    const style = {
      version: 8,
      sources: { s: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } },
      layers: [
        { id: 'f', type: 'fill', source: 's', filter: enteredFilter('a'), paint: areaEnteredFillPaint(COLORS) },
        { id: 'l', type: 'line', source: 's', filter: enteredFilter(null), paint: areaEnteredLinePaint({}) }
      ]
    } as unknown as StyleSpecification;
    expect(validateStyleMin(style).map((e) => e.message)).toEqual([]);
  });
});

describe('the wash threshold depends on the level', () => {
  // Fitting Table Mountain lands at z11.9-12.6 on common desktop screens
  // (1280x720 to 1920x1080), past the top level's z12. Its six sides must
  // stay at full strength there, so the sides level has its own threshold.
  it('is z12 at the top level and above it at the sides level', () => {
    expect(washMaxZoom({ kind: 'top' })).toBe(AREA_WASH_MAX_ZOOM);
    expect(washMaxZoom({ kind: 'sides' })).toBe(SIDES_WASH_MAX_ZOOM);
    expect(SIDES_WASH_MAX_ZOOM).toBeGreaterThan(AREA_WASH_MAX_ZOOM);
  });

  it('caps a fit so the level it shows keeps its washes at full strength', () => {
    expect(areaFitMaxZoom({ kind: 'top' })).toBe(AREA_WASH_MAX_ZOOM - 0.5);
    expect(areaFitMaxZoom({ kind: 'sides' })).toBe(SIDES_WASH_MAX_ZOOM - 0.5);
    // Inside an area no wash draws, so nothing caps its fit.
    expect(areaFitMaxZoom({ kind: 'inside', areaId: 'x' })).toBeUndefined();
  });

  it('keeps every sides wash at full strength up to the capped fit zoom (z12.55 measured at 1920x1080)', () => {
    const maxZoom = washMaxZoom({ kind: 'sides' });
    const sidesFill = areaFillPaint(COLORS, maxZoom);
    const at = (z: number) =>
      evaluate(sidesFill['fill-opacity'], 'paint_fill', 'fill-opacity', z, 'table-mountain', { hovered: false });
    expect(at(12.55)).toBeCloseTo(0.22, 6);
    expect(at(areaFitMaxZoom({ kind: 'sides' })!)).toBeCloseTo(0.22, 6);
    expect(at(maxZoom)).toBe(0);
  });

  it('fades line and label over the same band as the fill', () => {
    const maxZoom = SIDES_WASH_MAX_ZOOM;
    const lineOp = (z: number) =>
      evaluate(areaLinePaint(COLORS, maxZoom)['line-opacity'], 'paint_line', 'line-opacity', z, 'table-mountain');
    const labelOp = (z: number) =>
      evaluate(areaLabelPaint(maxZoom)['text-opacity'], 'paint_symbol', 'text-opacity', z, 'table-mountain');
    expect(lineOp(maxZoom - 0.5)).toBeCloseTo(0.9, 6);
    expect(lineOp(maxZoom)).toBe(0);
    expect(labelOp(maxZoom - 0.5)).toBe(1);
    expect(labelOp(maxZoom)).toBe(0);
  });

  it('builds the three fades from one threshold', () => {
    const f = washFade(SIDES_WASH_MAX_ZOOM);
    expect(f['fill-opacity']).toEqual(areaFillPaint(COLORS, SIDES_WASH_MAX_ZOOM)['fill-opacity']);
    expect(f['line-opacity']).toEqual(areaLinePaint(COLORS, SIDES_WASH_MAX_ZOOM)['line-opacity']);
    expect(f['text-opacity']).toEqual(areaLabelPaint(SIDES_WASH_MAX_ZOOM)['text-opacity']);
  });
});
