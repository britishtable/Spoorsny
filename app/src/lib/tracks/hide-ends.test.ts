import { describe, expect, it } from 'vitest';
import { hideEndsDefault } from './hide-ends';
import type { TrackPt } from './gpx';

// 0.001 degrees of latitude is about 111 m.
const pt = (lat: number): TrackPt => [19.32, lat, null, null];
const trailhead: [number, number] = [19.32, -33.48];
const summit: [number, number] = [19.32, -33.5];

describe('hideEndsDefault', () => {
  it('is false when both ends are within 300 m of a known point', () => {
    const walk = [[pt(-33.4815), pt(-33.49), pt(-33.502)]];
    expect(hideEndsDefault(walk, [trailhead, summit])).toBe(false);
  });

  it('is true when one end is 400 m from everything known', () => {
    const walk = [[pt(-33.4815), pt(-33.49), pt(-33.4964)]];
    expect(hideEndsDefault(walk, [trailhead, summit])).toBe(true);
  });

  it('reads the start from the first segment and the end from the last', () => {
    const walk = [[pt(-33.4815), pt(-33.485)], [pt(-33.495), pt(-33.502)]];
    expect(hideEndsDefault(walk, [trailhead, summit])).toBe(false);
    expect(hideEndsDefault(walk, [trailhead])).toBe(true);
  });

  it('hides the ends when nothing is known to measure them against', () => {
    expect(hideEndsDefault([[pt(-33.48), pt(-33.49)]], [])).toBe(true);
  });

  it('takes another radius', () => {
    const walk = [[pt(-33.4815), pt(-33.4964)]];
    expect(hideEndsDefault(walk, [trailhead, summit], 500)).toBe(false);
  });
});
