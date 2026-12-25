import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  exifPlace,
  exifTime,
  fitWithin,
  JPEG_QUALITY,
  PhotoError,
  preparePhoto,
  prepareSquare,
  type Codec,
} from './prepare';

interface Asked {
  width: number;
  height: number;
  quality: number;
}

function fakeCodec(opts: {
  size?: { width: number; height: number };
  exif?: Record<string, unknown> | null;
  decodeFails?: boolean;
  encodeFails?: boolean;
} = {}) {
  const asked: Asked[] = [];
  const close = vi.fn();
  const codec: Codec = {
    readExif: async () => (opts.exif === undefined ? null : opts.exif),
    decode: async () => {
      if (opts.decodeFails) throw new Error('cannot decode');
      return { ...(opts.size ?? { width: 4000, height: 3000 }), close };
    },
    encode: async (_image, width, height, quality) => {
      if (opts.encodeFails) throw new Error('out of memory');
      asked.push({ width, height, quality });
      return new Blob([new Uint8Array(width % 7)], { type: 'image/jpeg' });
    },
  };
  return { codec, asked, close };
}

const jpeg = () => new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });

describe('fitWithin', () => {
  it('shrinks the long side and never enlarges', () => {
    expect(fitWithin(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3000, 4000, 400)).toEqual({ width: 300, height: 400 });
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });
});

describe('preparePhoto', () => {
  it('encodesFullAndThumbAsJpeg', async () => {
    const { codec, asked } = fakeCodec();
    const p = await preparePhoto(jpeg(), codec);
    expect(asked).toEqual([
      { width: 1600, height: 1200, quality: JPEG_QUALITY },
      { width: 400, height: 300, quality: JPEG_QUALITY },
    ]);
    expect(JPEG_QUALITY).toBe(0.8);
    expect(p.full.type).toBe('image/jpeg');
    expect(p.thumb.type).toBe('image/jpeg');
    expect(p).toMatchObject({ width: 1600, height: 1200 });
  });

  it('orientationIsApplied', async () => {
    // decode hands back the upright image: a portrait phone photo is 3000 wide, 4000 tall.
    const { codec } = fakeCodec({ size: { width: 3000, height: 4000 } });
    const p = await preparePhoto(jpeg(), codec);
    expect(p.width).toBe(1200);
    expect(p.height).toBe(1600);
  });

  it('noExifStillPrepares', async () => {
    const { codec } = fakeCodec({ exif: null });
    const p = await preparePhoto(jpeg(), codec);
    expect(p.takenAt).toBeNull();
    expect(p.place).toBeNull();
    expect(p.full).toBeInstanceOf(Blob);
    expect(p.thumb).toBeInstanceOf(Blob);
  });

  it('reads the time and place from the original', async () => {
    const { codec } = fakeCodec({
      exif: { DateTimeOriginal: '2026:12:21 09:14:03', latitude: -33.95, longitude: 18.42 },
    });
    const p = await preparePhoto(jpeg(), codec);
    expect(p.takenAt).toBe('2026-12-21T07:14:03.000Z');
    expect(p.place).toEqual({ lon: 18.42, lat: -33.95 });
  });

  it('undecodableGetsTheJpegMessage', async () => {
    const { codec } = fakeCodec({ decodeFails: true });
    const heic = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/heic' });
    const err = await preparePhoto(heic, codec).catch((e) => e);
    expect(err).toBeInstanceOf(PhotoError);
    expect(err.message).toBe("This photo is in a format we can't open here. Choose a JPEG or PNG instead.");
  });

  it('nonImageGetsItsMessage', async () => {
    const { codec } = fakeCodec();
    const decode = vi.spyOn(codec, 'decode');
    const err = await preparePhoto(new Blob(['hello'], { type: 'text/plain' }), codec).catch((e) => e);
    expect(err).toBeInstanceOf(PhotoError);
    expect(err.message).toBe("That file isn't a photo.");
    expect(decode).not.toHaveBeenCalled();
  });

  it('bitmapIsClosed', async () => {
    const ok = fakeCodec();
    await preparePhoto(jpeg(), ok.codec);
    expect(ok.close).toHaveBeenCalledOnce();
    const bad = fakeCodec({ encodeFails: true });
    await expect(preparePhoto(jpeg(), bad.codec)).rejects.toThrow();
    expect(bad.close).toHaveBeenCalledOnce();
  });
});

describe('prepareSquare', () => {
  function sized(width: number, height: number, sizes: number[] = [10]) {
    const asked: unknown[][] = [];
    const { codec, close } = fakeCodec({ size: { width, height } });
    codec.encode = async (_image, ...how) => {
      asked.push(how);
      return new Blob([new Uint8Array(sizes[asked.length - 1] ?? 10)]);
    };
    return { codec, asked, close };
  }

  it('squareIsCutFromTheMiddle', async () => {
    const wide = sized(4000, 3000);
    const blob = await prepareSquare(jpeg(), 400, wide.codec);
    expect(blob.type).toBe('image/jpeg');
    expect(wide.asked).toEqual([[400, 400, JPEG_QUALITY, { x: 500, y: 0, side: 3000 }]]);
    expect(wide.close).toHaveBeenCalledOnce();
    const tall = sized(3000, 4000);
    await prepareSquare(jpeg(), 400, tall.codec);
    expect(tall.asked).toEqual([[400, 400, JPEG_QUALITY, { x: 0, y: 500, side: 3000 }]]);
  });

  it('the square chosen is what is cut, in whole pixels and never outside the photo', async () => {
    const { codec, asked } = sized(2048, 1536);
    await prepareSquare(jpeg(), 400, codec, { x: 100.4, y: 20.6, side: 800.2 });
    await prepareSquare(jpeg(), 400, codec, { x: 1807.7, y: -3, side: 240.4 });
    expect(asked.map((a) => [a[0], a[3]])).toEqual([[400, { x: 100, y: 21, side: 800 }], [240, { x: 1808, y: 0, side: 240 }]]);
  });

  it('is never enlarged', async () => {
    const { codec, asked } = sized(300, 200);
    await prepareSquare(jpeg(), 400, codec);
    expect(asked).toEqual([[200, 200, JPEG_QUALITY, { x: 50, y: 0, side: 200 }]]);
  });

  it('over 300 KB, it is made again at a lower quality', async () => {
    const { codec, asked } = sized(4000, 4000, [300_001, 200_000]);
    expect((await prepareSquare(jpeg(), 400, codec)).size).toBe(200_000);
    expect(asked.map((a) => a[2])).toEqual([JPEG_QUALITY, 0.6]);
  });

  it('says what is wrong with a file it cannot use', async () => {
    const { codec } = fakeCodec({ decodeFails: true });
    await expect(prepareSquare(new Blob([new Uint8Array([1])], { type: 'image/heic' }), 400, codec))
      .rejects.toThrow("This photo is in a format we can't open here. Choose a JPEG or PNG instead.");
    await expect(prepareSquare(new Blob(['x'], { type: 'text/plain' }), 400, codec)).rejects.toThrow("That file isn't a photo.");
  });
});

describe('exifTime', () => {
  afterEach(() => vi.useRealTimers());

  it('reads South African time when no offset is given', () => {
    expect(exifTime({ DateTimeOriginal: '2026:12:21 09:14:03' })).toBe('2026-12-21T07:14:03.000Z');
  });

  it('applies the offset when given', () => {
    expect(exifTime({ DateTimeOriginal: '2026:12:21 09:14:03', OffsetTimeOriginal: '+01:00' })).toBe(
      '2026-12-21T08:14:03.000Z',
    );
  });

  it('is null for nonsense, before 1990, or more than a day ahead', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-21T12:00:00Z'));
    expect(exifTime({ DateTimeOriginal: '0000:00:00 00:00:00' })).toBeNull();
    expect(exifTime({ DateTimeOriginal: '1989:12:31 23:00:00' })).toBeNull();
    expect(exifTime({ DateTimeOriginal: '2026:12:23 12:00:00' })).toBeNull();
    expect(exifTime({ DateTimeOriginal: 'yesterday' })).toBeNull();
    expect(exifTime({ DateTimeOriginal: 42 })).toBeNull();
    expect(exifTime(null)).toBeNull();
    expect(exifTime({})).toBeNull();
  });
});

describe('exifPlace', () => {
  it('reads latitude and longitude', () => {
    expect(exifPlace({ latitude: -33.95, longitude: 18.42 })).toEqual({ lon: 18.42, lat: -33.95 });
  });

  it('is null for 0/0, out of range, missing or not numbers', () => {
    expect(exifPlace({ latitude: 0, longitude: 0 })).toBeNull();
    expect(exifPlace({ latitude: -91, longitude: 18 })).toBeNull();
    expect(exifPlace({ latitude: -33, longitude: 181 })).toBeNull();
    expect(exifPlace({ latitude: '-33', longitude: 18 })).toBeNull();
    expect(exifPlace({ latitude: NaN, longitude: 18 })).toBeNull();
    expect(exifPlace(null)).toBeNull();
  });
});
