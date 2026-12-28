import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** MapLibre stood in for: jsdom has no WebGL. The real drawing is proven in e2e/map-picture.spec.ts. */
const gl = vi.hoisted(() => ({
  maps: [] as { options: Record<string, unknown>; removed: boolean; sources: Record<string, unknown> }[],
  protocols: [] as string[], behaviour: 'loads' as 'loads' | 'fails a tile' | 'never settles' | 'half loaded'
}));
vi.mock('maplibre-gl', () => ({
  setWorkerUrl() {},
  addProtocol: (name: string) => gl.protocols.push(`+${name}`),
  removeProtocol: (name: string) => gl.protocols.push(`-${name}`),
  Map: class {
    state = { options: {} as Record<string, unknown>, removed: false, sources: {} as Record<string, unknown> };
    constructor(options: Record<string, unknown>) { this.state.options = options; gl.maps.push(this.state); }
    on(event: string, fn: () => void) { if (event === 'error' && gl.behaviour === 'fails a tile') queueMicrotask(fn); }
    once(_event: string, fn: () => void) { if (gl.behaviour !== 'never settles') setTimeout(fn); }
    areTilesLoaded() { return gl.behaviour !== 'half loaded'; }
    getCanvas() { return document.createElement('canvas'); }
    addSource(id: string, s: unknown) { this.state.sources[id] = s; }
    addLayer() {}
    remove() { this.state.removed = true; }
  }
}));

import { boundsOf, drawMapPicture, isBlank, pictureStyle, regionOf, TIME_LIMIT_MS } from './snapshot';
import { buildStyle } from './style';

const LINE: [number, number][][] = [[[18.40, -33.97], [18.42, -33.95]], [[18.43, -33.96], [18.41, -33.94]]];
const texts: string[] = [];
let blank = false;

beforeEach(() => {
  gl.maps.length = gl.protocols.length = texts.length = 0;
  gl.behaviour = 'loads';
  blank = false;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ({
    drawImage() {}, beginPath() {}, roundRect() {}, fill() {}, measureText: () => ({ width: 100 }),
    fillText: (t: string) => texts.push(t),
    getImageData: () => ({ data: Uint8ClampedArray.from({ length: 28_000 }, (_, i) => (blank ? 200 : (i * 7) % 256)) })
  })) as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, type) => done(new Blob(['x'], { type })));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('the picture', () => {
  it('shows the line it is given, framed on that line, with the credit in it, and cleans up after itself', async () => {
    const drawn = drawMapPicture(LINE);
    const { width, height } = document.querySelector<HTMLElement>('[aria-hidden="true"]')!.style;
    const size = [width, height];
    const got = await drawn;
    expect(got?.type).toBe('image/jpeg');
    const [map] = gl.maps;
    expect(map.options.bounds).toEqual([[18.40, -33.97], [18.43, -33.94]]);
    // Names and lines twice the size: a map half as wide, drawn at twice the detail, is still 960 by 720.
    expect(map.options).toMatchObject({ pixelRatio: 2, fitBoundsOptions: { padding: 36, maxZoom: 15 } });
    expect(size).toEqual(['480px', '360px']);
    expect(map.sources).toMatchObject({ walk: { data: { geometry: { coordinates: LINE } } } });
    expect(texts).toEqual(['© OpenStreetMap']);
    expect(map.removed).toBe(true);
    // Never the map on screen's own protocol.
    expect(gl.protocols).toEqual(['+pmtiles-picture', '-pmtiles-picture']);
    expect(document.querySelector('[aria-hidden="true"]')).toBeNull();
  });

  it.each(['fails a tile', 'half loaded'] as const)('is not made when the map %s', async (how) => {
    gl.behaviour = how;
    expect(await drawMapPicture(LINE)).toBeNull();
    expect(gl.maps[0].removed).toBe(true);
  });

  it('is squeezed harder when it is too large to send, and is never a PNG', async () => {
    const tried: number[] = [];
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, type, q) => {
      tried.push(q!);
      done(new Blob([new Uint8Array(q! > 0.8 ? 1_000_001 : 10)], { type }));
    });
    expect((await drawMapPicture(LINE))?.size).toBe(10);
    expect(tried).toEqual([0.88, 0.75]);
    toBlob.mockImplementation((done) => done(new Blob(['x'], { type: 'image/png' })));
    expect(await drawMapPicture(LINE)).toBeNull();
  });

  it('is not made of a blank map', async () => {
    blank = true;
    expect(await drawMapPicture(LINE)).toBeNull();
  });

  it('is given up after the time limit, and when it is stopped', async () => {
    gl.behaviour = 'never settles';
    vi.useFakeTimers();
    const slow = drawMapPicture(LINE);
    await vi.advanceTimersByTimeAsync(TIME_LIMIT_MS);
    expect(await slow).toBeNull();
    const stop = new AbortController();
    const stopped = drawMapPicture(LINE, { signal: stop.signal });
    stop.abort();
    expect(await stopped).toBeNull();
    expect(gl.maps.every((m) => m.removed)).toBe(true);
  });

  it('is not begun out of sight, for no line, or while another is being drawn', async () => {
    expect(await drawMapPicture([])).toBeNull();
    expect(await drawMapPicture([[[18.4, -33.9]]])).toBeNull();
    const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    expect(await drawMapPicture(LINE)).toBeNull();
    seen.mockRestore();
    expect(gl.maps).toHaveLength(0);
    const one = drawMapPicture(LINE);
    expect(await drawMapPicture(LINE)).toBeNull();
    expect(await one).not.toBeNull();
  });
});

it("takes the hiker's own trip and the routes off the style, and keeps the map's sources", () => {
  const style = pictureStyle(buildStyle('selfhosted', ''));
  expect(Object.keys(style.sources)).toEqual(expect.arrayContaining(['trails', 'contours', 'hillshade']));
  expect(JSON.stringify(style)).not.toContain('trip');
  for (const id of ['trip', 'route-lines', 'landmarks']) expect(style.sources[id]).toBeUndefined();
  const urls = Object.values(style.sources).flatMap((s) => ('url' in s && typeof s.url === 'string' ? [s.url] : []));
  expect(urls.length).toBeGreaterThan(3);
  expect(urls.every((u) => u.startsWith('pmtiles-picture://'))).toBe(true);
});

it('finds the region of a line from its middle, else from a point in one', () => {
  expect(regionOf(LINE, boundsOf(LINE)!).id).toBe('cape-town');
  const out: [number, number][][] = [[[19.4, -32.3], [21.0, -32.3]]];
  expect(regionOf(out, boundsOf(out)!).id).toBe('cederberg');
});

it('calls a picture of one colour blank, even with a little on it', () => {
  const plain = new Uint8ClampedArray(280_000).fill(244);
  expect(isBlank(plain)).toBe(true);
  plain.fill(20, 0, 1000);
  expect(isBlank(plain)).toBe(true);
  plain.fill(20, 0, 60_000);
  expect(isBlank(plain)).toBe(false);
  expect(isBlank(new Uint8ClampedArray(2800))).toBe(true);
});
