import { describe, it, expect } from 'vitest';
import { createPropertyExpression, latest, type StylePropertySpecification } from '@maplibre/maplibre-gl-style-spec';
import { pinBandPaint } from './pin-layers';

const spec = (latest as unknown as Record<string, Record<string, StylePropertySpecification>>).paint_circle;

describe('pins by zoom band', () => {
  const paint = pinBandPaint(null);
  const at = (prop: 'circle-opacity' | 'circle-stroke-opacity', zoom: number, coordsSource = 'osm', state = {}) => {
    const parsed = createPropertyExpression(paint[prop], prop, spec[prop]);
    if (parsed.result !== 'success') throw new Error(parsed.value.map((e) => e.message).join('; '));
    return parsed.value.evaluate({ zoom }, { type: 'Point', properties: { coordsSource } } as never, state);
  };

  it('is faint out, strong mid and readable close', () => {
    for (const prop of ['circle-opacity', 'circle-stroke-opacity'] as const) {
      expect(at(prop, 10)).toBeCloseTo(0.35, 6);
      expect(at(prop, 12)).toBeCloseTo(1, 6);
      expect(at(prop, 15)).toBeCloseTo(0.7, 6);
    }
  });

  it('keeps an approximate pin hollow in every band', () => {
    for (const z of [10, 12, 15]) expect(at('circle-opacity', z, 'area-approx')).toBe(0);
  });

  it('keeps the pointed-at pin full', () => {
    expect(at('circle-opacity', 10, 'osm', { active: true })).toBe(1);
  });
});
