import { describe, it, expect } from 'vitest';
import { inferShape, LOOP_CLOSE_M } from './shape';
import type { Point3 } from '../map/profile';

// A degree of latitude is about 111,195 m on the sphere haversineM uses.
const north = (m: number): Point3 => [18.4, -34 + m / 111_195];

describe('inferShape', () => {
  it('calls a line ending 150 m from its start a loop', () => {
    expect(inferShape([north(0), north(2000), north(150)])).toBe('loop');
  });

  it('calls a line ending 2 km away out-and-back', () => {
    expect(inferShape([north(0), north(2000)])).toBe('out-and-back');
  });

  it('draws the line at LOOP_CLOSE_M', () => {
    expect(LOOP_CLOSE_M).toBe(200);
    expect(inferShape([north(0), north(1000), north(199)])).toBe('loop');
    expect(inferShape([north(0), north(1000), north(201)])).toBe('out-and-back');
  });

  it('does not call a missing line a loop', () => {
    expect(inferShape([])).toBe('out-and-back');
    expect(inferShape([north(0)])).toBe('out-and-back');
  });
});
