import { describe, expect, it, vi } from 'vitest';
import { DEM_ZOOM, heightsFor, mapHeightsFor, soundHeights, withMapHeights, type DemTile } from './heights';
import type { ParsedTrack } from './gpx';

// A 4x4 tile whose height is 100 m at the west edge and rises 10 m a pixel eastwards.
function tile(base = 100): DemTile {
  const size = 4;
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const v = Math.round((base + x * 10 + 10000) * 10);
    data.set([(v >> 16) & 255, (v >> 8) & 255, v & 255, 255], (y * size + x) * 4);
  }
  return { size, data };
}
const n = 2 ** DEM_ZOOM;
// The tile holding 18.4 E, 33.95 S, and a longitude a given fraction of the way across it.
const tx = Math.floor(((18.4 + 180) / 360) * n);
const lonAt = (f: number) => ((tx + f) / n) * 360 - 180;

describe('heights read from the map', () => {
  it('reads each point’s height from the terrain tile under it, between the pixels', async () => {
    const read = vi.fn(async () => tile());
    // Pixel centres sit at 1/8, 3/8, 5/8, 7/8 of the tile: 100, 110, 120, 130 m.
    const got = await heightsFor([[lonAt(1 / 8), -33.95], [lonAt(3 / 8), -33.95], [lonAt(0.5), -33.95]], read);
    expect(got).toEqual([100, 110, 115]);
    expect(read).toHaveBeenCalledTimes(1); // one tile, read once however many points lie in it
    expect(read.mock.calls[0].slice(0, 2)).toEqual([DEM_ZOOM, tx]);
  });

  it('has no height where the map has no terrain, or the tile cannot be read', async () => {
    expect(await heightsFor([[18.4, -33.95]], async () => null)).toEqual([null]);
    // Not read is not the same as not there.
    await expect(heightsFor([[18.4, -33.95]], async () => { throw new Error('no signal'); })).rejects.toThrow('no signal');
  });

  it('gives a track without heights the map’s, keeping its times and its segments', async () => {
    const t: ParsedTrack = { name: 'Plan', marks: [], segments: [[[lonAt(1 / 8), -33.95, null, 5], [lonAt(7 / 8), -33.95, null, null]], [[lonAt(3 / 8), -33.95, null, null], [lonAt(5 / 8), -33.95, null, null]]] };
    const out = await withMapHeights(t, async () => tile());
    expect(out!.segments.map((s) => s.map((p) => [p[2], p[3]]))).toEqual([[[100, 5], [130, null]], [[110, null], [120, null]]]);
    expect(out!.name).toBe('Plan');
  });

  it('leaves alone a track that has heights of its own, and one the map knows nothing about', async () => {
    const own: ParsedTrack = { name: 'Watch', marks: [], segments: [[[18.4, -33.95, 500, null], [18.41, -33.95, null, null]]] };
    expect(await withMapHeights(own, async () => tile())).toBeNull();
    const far: ParsedTrack = { name: 'Far', marks: [], segments: [[[28, -26, null, null], [28.01, -26, null, null]]] };
    expect(await withMapHeights(far, async () => null)).toBeNull();
  });
});

describe('heights no ground here has', () => {
  // Points every 10 m eastwards.
  const line = (count: number, stepM = 10) => Array.from({ length: count }, (_, i): [number, number] => [29 + (i * stepM) / 97_300, -29]);

  it('leaves real ground as it is: a cliff path, the highest summit about, the beach', () => {
    const cliff = [2900, 2925, 2955, 2990, 3020, 3050];
    expect(soundHeights(line(6), cliff)).toEqual(cliff);
    expect(soundHeights(line(3), [3478, 3482, 3480])).toEqual([3478, 3482, 3480]); // Thabana Ntlenyana
    expect(soundHeights(line(3), [2, 0, -3])).toEqual([2, 0, -3]);
  });

  it('fills one too high or too low for the country from the heights either side', () => {
    expect(soundHeights(line(5), [3100, 3104, 6358, 3112, 3116])).toEqual([3100, 3104, 3108, 3112, 3116]);
    expect(soundHeights(line(5), [3100, 3104, -195, 3112, 3116])).toEqual([3100, 3104, 3108, 3112, 3116]);
  });

  it('fills a jump no slope makes, though the height itself could be real', () => {
    expect(soundHeights(line(7), [3100, 3102, 2723, 2740, 3108, 3110, 3112])).toEqual([3100, 3102, 3104, 3106, 3108, 3110, 3112]);
  });

  it('believes the longer stretch where the wrong heights come first or last, and holds its height to the end', () => {
    expect(soundHeights(line(6), [2700, 2702, 3104, 3106, 3108, 3110])).toEqual([3104, 3104, 3104, 3106, 3108, 3110]);
    expect(soundHeights(line(6), [3104, 3106, 3108, 3110, 2700, 6000])).toEqual([3104, 3106, 3108, 3110, 3110, 3110]);
  });

  it('keeps two that disagree where nothing says which is wrong, unless one cannot be', () => {
    expect(soundHeights(line(2), [3104, 2700])).toEqual([3104, 2700]);
    expect(soundHeights(line(2), [2700, 3104])).toEqual([2700, 3104]);
    expect(soundHeights(line(2), [6358, 3104])).toEqual([3104, 3104]);
  });

  it('believes neither of two that disagree by where it comes: the points about them say', () => {
    // The first stands alone; the last two are a step from it.
    expect(soundHeights(line(3), [2700, 3104, 3106])).toEqual([3104, 3104, 3106]);
    // One against one, and a third far enough along to go with either: neither is believed.
    const at = (m: number): [number, number] => [29 + m / 97_300, -29];
    expect(soundHeights([at(0), at(10), at(300)], [2700, 3104, 2900])).toEqual([2900, 2900, 2900]);
    expect(soundHeights([at(0), at(10), at(300)], [3104, 2700, 2900])).toEqual([2900, 2900, 2900]);
  });

  it('allows a big step over a long gap between points', () => {
    expect(soundHeights(line(3, 500), [1000, 1600, 1000])).toEqual([1000, 1600, 1000]);
  });

  it('gives none where the map has none, and none where not one can be believed', () => {
    expect(soundHeights(line(3), [100, null, 104])).toEqual([100, null, 104]);
    expect(soundHeights(line(2), [6000, -9000])).toEqual([null, null]);
  });

  /** The tile with some of its columns painted with other colours. */
  const painted = (columns: Record<number, [number, number, number, number]>, base = 3080): DemTile => {
    const t = tile(base);
    for (const [x, rgba] of Object.entries(columns)) for (let y = 0; y < t.size; y++) t.data.set(rgba, (y * t.size + +x) * 4);
    return t;
  };

  it('reads a point beside a spoilt cell from the good ones about it', async () => {
    // 2, 127, 0: what the maps before 2027 hold where the ground crosses 3,107.2 m.
    const got = await heightsFor([[lonAt(0.5), -33.95]], async () => painted({ 2: [2, 127, 0, 255] }));
    expect(got).toEqual([3090]);
  });

  it('knows a spoilt cell on that contour though its height could be real, and leaves a true one', async () => {
    // 3,090, 3,100, 3,110 and 3,120 m; the third holds 3,363 m (2, 10, 0).
    expect(await heightsFor([[lonAt(0.5), -33.95]], async () => painted({ 2: [2, 10, 0, 255] }, 3090))).toEqual([3100]);
    expect(await heightsFor([[lonAt(0.5), -33.95]], async () => tile(3090))).toEqual([3105]);
  });

  it("has no height past the region's edge, where its last tiles are empty", async () => {
    const got = await mapHeightsFor(
      { name: '', marks: [], segments: [[[lonAt(1 / 8), -33.95, null, 1], [lonAt(7 / 8), -33.95, null, 2]]] },
      async () => painted({ 2: [0, 0, 0, 0], 3: [0, 0, 0, 0] })
    );
    expect(got).toEqual([[3080, null]]);
  });
});
