import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ native: false, writeFile: vi.fn(), share: vi.fn() }));
vi.mock('$lib/native/flag', () => ({ get NATIVE() { return h.native; } }));
vi.mock('@capacitor/filesystem', () => ({ Filesystem: { writeFile: h.writeFile }, Directory: { Cache: 'CACHE' } }));
vi.mock('@capacitor/share', () => ({ Share: { share: h.share } }));

import { renderShareCard, shareHike, shareLayout, type ShareCardInput } from './share-image';

const input = (over: Partial<ShareCardInput> = {}): ShareCardInput => ({
  title: 'Table Mountain',
  date: '21 Dec 2026',
  distance: '5.2 km',
  climb: '320 m',
  time: '1 h 40 moving',
  note: '',
  shape: [[[18.4, -33.96], [18.4, -33.95]], [[18.41, -33.94], [18.42, -33.92]]],
  colours: { page: 'page', ink: 'ink', accent: 'accent', mark: 'mark' },
  ...over
});
const size = { w: 1080, h: 1350 };

describe('shareLayout', () => {
  it('fits every run together inside the margins, keeping the aspect and the runs apart', () => {
    const { track } = shareLayout(input(), size);
    expect(track.map((r) => r.length)).toEqual([2, 2]);
    for (const [x, y] of track.flat()) {
      expect(x).toBeGreaterThanOrEqual(80);
      expect(x).toBeLessThanOrEqual(1000);
      expect(y).toBeGreaterThanOrEqual(80);
      expect(y).toBeLessThanOrEqual(1270);
    }
    const [[a, b], [, d]] = track;
    // 0.02° of longitude at this latitude against 0.04° of latitude; north is up.
    const k = Math.cos((-33.94 * Math.PI) / 180);
    expect((d[0] - a[0]) / (a[1] - d[1])).toBeCloseTo((0.02 * k) / 0.04, 3);
    expect(b[1]).toBeLessThan(a[1]);
  });

  it('a track with no width is centred', () => {
    const { track } = shareLayout(input({ shape: [[[18.4, -33.96], [18.4, -33.95]]] }), size);
    expect(track[0].map((p) => p[0])).toEqual([540, 540]);
  });

  it('has the title, date, figures and wordmark as texts', () => {
    const texts = shareLayout(input(), size).texts.map((t) => t.text);
    expect(texts).toEqual(expect.arrayContaining([
      'Table Mountain', '21 Dec 2026', 'Distance', '5.2 km', 'Climb', '320 m', 'Time', '1 h 40 moving', 'Spoorsny'
    ]));
  });

  it('with no recording: no track, and a figure or date there is nothing to say of is left out', () => {
    const { track, texts } = shareLayout(input({ shape: [], climb: '', date: '' }), size);
    expect(track).toEqual([]);
    expect(texts.map((t) => t.text)).toEqual(['Table Mountain', 'Distance', '5.2 km', 'Time', '1 h 40 moving', 'Spoorsny']);
  });

  it('a note goes under the figures, small', () => {
    const { texts } = shareLayout(input({ note: 'Start and end not shown' }), size);
    const note = texts.find((t) => t.text === 'Start and end not shown')!;
    expect(note.y).toBeGreaterThan(texts.find((t) => t.text === 'Time')!.y);
    expect(note.y).toBeLessThan(texts.find((t) => t.text === 'Spoorsny')!.y - 40);
  });

  it('has no colour of its own', () => {
    const source = readFileSync('src/lib/hike/share-image.ts', 'utf8');
    expect(source).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  });
});

describe('renderShareCard', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('draws a 1080×1350 PNG with only the runs of the shape as lines', async () => {
    const ops: string[] = [];
    let made: number[] = [];
    const ctx = {
      fillRect() {}, fillText() {}, beginPath() {}, stroke() { ops.push('stroke'); },
      moveTo() { ops.push('move'); }, lineTo() { ops.push('line'); },
      measureText: () => ({ width: 10 })
    };
    vi.stubGlobal('OffscreenCanvas', class {
      constructor(w: number, h: number) { made = [w, h]; }
      getContext() { return ctx; }
      async convertToBlob(o: { type: string }) { return new Blob(['x'], o); }
    });
    const blob = await renderShareCard(input());
    expect(made).toEqual([1080, 1350]);
    expect(blob.type).toBe('image/png');
    expect(ops).toEqual(['move', 'line', 'move', 'line', 'stroke']);
  });
});

describe('shareHike', () => {
  const blob = new Blob(['png'], { type: 'image/png' });
  let clicked: { download: string; href: string }[];

  beforeEach(() => {
    h.native = false;
    h.writeFile.mockReset().mockResolvedValue({ uri: 'file:///cache/spoorsny-hike.png' });
    h.share.mockReset().mockResolvedValue({});
    clicked = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push({ download: this.download, href: this.href });
    });
    URL.createObjectURL = vi.fn(() => 'blob:card');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('uses navigator.share with the PNG on the web', async () => {
    const share = vi.fn(async () => {});
    vi.stubGlobal('navigator', { share, canShare: () => true });
    await shareHike(blob, 'Table Mountain');
    const data = (share.mock.calls[0] as unknown as [{ files: File[]; title: string }])[0];
    expect(data.title).toBe('Table Mountain');
    expect([data.files[0].name, data.files[0].type]).toEqual(['spoorsny-hike.png', 'image/png']);
    expect(clicked).toEqual([]);
  });

  it('downloads where files cannot be shared', async () => {
    vi.stubGlobal('navigator', { share: vi.fn(), canShare: () => false });
    await shareHike(blob, 'Table Mountain');
    expect(clicked).toEqual([{ download: 'spoorsny-hike.png', href: 'blob:card' }]);
  });

  it('a closed share sheet is not a failure; anything else is', async () => {
    const share = vi.fn().mockRejectedValueOnce(new DOMException('no', 'AbortError')).mockRejectedValueOnce(new Error('broke'));
    vi.stubGlobal('navigator', { share, canShare: () => true });
    await expect(shareHike(blob, 'T')).resolves.toBeUndefined();
    await expect(shareHike(blob, 'T')).rejects.toThrow('broke');
  });

  it('downloads when the browser refuses the share (the tap was used up drawing the image)', async () => {
    const share = vi.fn().mockRejectedValue(new DOMException('no gesture', 'NotAllowedError'));
    vi.stubGlobal('navigator', { share, canShare: () => true });
    await shareHike(blob, 'T');
    expect(clicked).toEqual([{ download: 'spoorsny-hike.png', href: 'blob:card' }]);
  });

  it('on the web only an AbortError is a cancel, whatever another error says', async () => {
    vi.stubGlobal('navigator', { share: vi.fn().mockRejectedValue(new Error('canceled by policy')), canShare: () => true });
    await expect(shareHike(blob, 'T')).rejects.toThrow('canceled by policy');
  });

  it('on the phone writes the PNG to the cache and shares that file', async () => {
    h.native = true;
    await shareHike(blob, 'Table Mountain');
    expect(h.writeFile).toHaveBeenCalledWith({ path: 'spoorsny-hike.png', data: btoa('png'), directory: 'CACHE' });
    expect(h.share).toHaveBeenCalledWith({ title: 'Table Mountain', files: ['file:///cache/spoorsny-hike.png'] });
  });

  it('on the phone a cancelled share resolves', async () => {
    h.native = true;
    h.share.mockRejectedValue(new Error('Share canceled'));
    await expect(shareHike(blob, 'T')).resolves.toBeUndefined();
  });
});
