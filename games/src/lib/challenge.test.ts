import { describe, it, expect } from 'vitest';
import { packPins, unpackPins, roundPin, challengeHash } from './challenge';
import type { Hole } from '../content/types';

const hole = { id: 'h', pins: 2, beacons: [{ at: [5, 5], name: 'B' }], grid: { w: 100, h: 80, cell: 32, ox: 0, oy: 0 } } as unknown as Hole;

describe('a challenge address', () => {
  it('carries the pins there and back to a hundredth of a cell', () => {
    const pins: [number, number][] = [[12.345, 40], [55.5, 61.019]];
    expect(unpackPins(hole, packPins(pins))).toEqual(pins.map(roundPin));
  });
  it('carries a straight line with no pins', () => {
    expect(packPins([])).toBe('0');
    expect(unpackPins(hole, '0')).toEqual([]);
  });
  it('is short and has nothing an address must escape', () => {
    const hash = challengeHash(hole, [[12.34, 40], [55.5, 61.01]]);
    expect(hash).toMatch(/^#\/challenge\/h\/[0-9a-z.-]+$/);
    expect(hash.length).toBeLessThan(40);
  });
  it('turns away more pins than the hole allows, counting its beacons', () => {
    expect(unpackPins(hole, packPins([[10, 10], [20, 20], [30, 30]]))).toHaveLength(3);
    expect(unpackPins(hole, packPins([[10, 10], [20, 20], [30, 30], [40, 40]]))).toBeNull();
  });
  it('turns away pins off the ground and text that is not pins', () => {
    expect(unpackPins(hole, packPins([[99.5, 10]]))).toBeNull();
    expect(unpackPins(hole, packPins([[10, 0.5]]))).toBeNull();
    for (const bad of ['', 'x', '1.', '1.2.3', '1.2-', 'A.B', '1.2-<script>', 'zzzzz.1']) expect(unpackPins(hole, bad)).toBeNull();
  });
});
