import { describe, expect, it } from 'vitest';
import { simplify } from './simplify';
import type { TrackPt } from './gpx';

// Near Cape Town, 0.00001 deg of latitude is 1.11 m.
const pt = (lon: number, lat: number): TrackPt => [lon, lat, null, null];

describe('simplify', () => {
  it('keeps a straight line as two points, keeps a 10 m kink, and fits 50,000 points under 2,000', () => {
    const straight = Array.from({ length: 101 }, (_, i) => pt(18.4 + i * 0.0001, -33.9));
    expect(simplify([straight])).toEqual([[[18.4, -33.9], [18.41, -33.9]]]);

    // A bend: out to 10 m off the straight line halfway along, then back. Over the 5 m
    // tolerance, so the corner stays; the straight legs either side of it go.
    const kinked = straight.map((p, i) => pt(p[0], -33.9 + 0.00009 * (1 - Math.abs(i - 50) / 50)));
    const k = simplify([kinked]);
    expect(k).toHaveLength(1);
    expect(k[0]).toHaveLength(3);
    expect(k[0][1]).toEqual([kinked[50][0], kinked[50][1]]);

    // A wiggly 50,000-point walk in two segments: every point a turn of a few metres.
    const walk = (from: number): TrackPt[] =>
      Array.from({ length: 25_000 }, (_, i) =>
        pt(18.4 + (from + i) * 0.00002, -33.9 + Math.sin((from + i) / 150) * 0.002 + (i % 2) * 0.00004));
    const big = simplify([walk(0), walk(30_000)]);
    const total = big.reduce((n, s) => n + s.length, 0);
    expect(total).toBeLessThanOrEqual(2000);
    expect(total).toBeGreaterThan(100);
    expect(big).toHaveLength(2);
    expect(big.every((s) => s.length >= 2)).toBe(true);
  });

  it('drops a segment of one point', () => {
    expect(simplify([[pt(18.4, -33.9)], [pt(18.4, -33.9), pt(18.41, -33.9)]])).toEqual([[[18.4, -33.9], [18.41, -33.9]]]);
  });

  it('stays within the budget even when there are more segments than it allows', () => {
    const many = Array.from({ length: 1500 }, (_, i) => [pt(18.4 + i * 0.001, -33.9), pt(18.4 + i * 0.001, -33.91)]);
    const out = simplify(many);
    expect(out.reduce((n, s) => n + s.length, 0)).toBeLessThanOrEqual(2000);
    expect(out.every((s) => s.length >= 2)).toBe(true);
  });
});
