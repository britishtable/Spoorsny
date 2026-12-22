import { describe, expect, it } from 'vitest';
import { BAND_ZOOM } from './bands';
import { zoomBand } from './tap-pick';

describe('BAND_ZOOM and zoomBand', () => {
  it('agree at each edge: a band begins at its own zoom, and just below it is the band before', () => {
    expect(zoomBand(BAND_ZOOM.mid)).toBe('mid');
    expect(zoomBand(BAND_ZOOM.close)).toBe('close');
    expect(zoomBand(BAND_ZOOM.mid - 0.01)).toBe('out');
    expect(zoomBand(BAND_ZOOM.close - 0.01)).toBe('mid');
  });
});
