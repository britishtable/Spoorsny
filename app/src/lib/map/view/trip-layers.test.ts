import { describe, expect, it } from 'vitest';
import { trackLine } from './trip-layers';

describe('the line of the track being recorded', () => {
  const p = (lat: number, resumed?: true) => ({ lon: 19.32, lat, ...(resumed ? { resumed } : {}) });
  it('is drawn stretch by stretch, never across a pause', () => {
    expect(trackLine([p(1), p(2), p(5, true), p(6), p(9, true)]).geometry).toEqual({
      type: 'MultiLineString', coordinates: [[[19.32, 1], [19.32, 2]], [[19.32, 5], [19.32, 6]]]
    });
  });
  it('is nothing before there are two points', () => {
    expect(trackLine([p(1)]).geometry.coordinates).toEqual([]);
  });
});
