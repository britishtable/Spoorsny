/**
 * Making a photo ready to keep and upload, all on the device: read its time and place from the
 * original, then decode it upright and re-encode a smaller copy and a thumbnail. Re-encoding drops
 * every EXIF tag, GPS included, so the original's details never leave the phone or browser.
 */

export const FULL_LONG_SIDE = 1600;
export const THUMB_LONG_SIDE = 400;
export const JPEG_QUALITY = 0.8;

/** Its message is ready to show. */
export class PhotoError extends Error {}

export const CANT_OPEN = "This photo is in a format we can't open here. Choose a JPEG or PNG instead.";
export const NOT_A_PHOTO = "That file isn't a photo.";

export interface PreparedPhoto {
  /** image/jpeg, no EXIF */
  full: Blob;
  thumb: Blob;
  /** Of full, upright. */
  width: number;
  height: number;
  /** ISO instant */
  takenAt: string | null;
  /** From the original's GPS; for pinFor only, never stored or sent. */
  place: { lon: number; lat: number } | null;
}

/** A square of an image, from its top left corner. */
export interface Square { x: number; y: number; side: number }

export interface Codec {
  readExif(file: Blob): Promise<Record<string, unknown> | null>;
  /** Upright: EXIF orientation applied. */
  decode(file: Blob): Promise<{ width: number; height: number; close(): void }>;
  /** The whole image, or only the square of it that `cut` names. */
  encode(image: { width: number; height: number }, width: number, height: number, quality: number, cut?: Square): Promise<Blob>;
}

/** Never enlarges; rounds. */
export function fitWithin(width: number, height: number, longSide: number): { width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= longSide) return { width, height };
  const k = longSide / long;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

const EARLIEST = Date.UTC(1990, 0, 1);
const DAY_MS = 24 * 60 * 60_000;

/** DateTimeOriginal as an instant: its own offset when given, South African time (+02:00) when not. */
export function exifTime(tags: Record<string, unknown> | null): string | null {
  const raw = tags?.DateTimeOriginal;
  if (typeof raw !== 'string') return null;
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(raw.trim());
  if (!m) return null;
  const offsetRaw = tags?.OffsetTimeOriginal;
  const offset = typeof offsetRaw === 'string' && /^[+-]\d{2}:\d{2}$/.test(offsetRaw.trim())
    ? offsetRaw.trim()
    : '+02:00';
  const ms = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${offset}`);
  if (!Number.isFinite(ms) || ms < EARLIEST || ms > Date.now() + DAY_MS) return null;
  return new Date(ms).toISOString();
}

export function exifPlace(tags: Record<string, unknown> | null): { lon: number; lat: number } | null {
  const lat = tags?.latitude;
  const lon = tags?.longitude;
  if (typeof lat !== 'number' || typeof lon !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  if (lat === 0 && lon === 0) return null;
  return { lon, lat };
}

const asJpeg = (b: Blob) => (b.type === 'image/jpeg' ? b : new Blob([b], { type: 'image/jpeg' }));

export async function preparePhoto(file: Blob, codec: Codec = browserCodec): Promise<PreparedPhoto> {
  if (file.type && !file.type.startsWith('image/')) throw new PhotoError(NOT_A_PHOTO);
  const tags = await codec.readExif(file).catch(() => null);
  let image: { width: number; height: number; close(): void };
  try {
    image = await codec.decode(file);
  } catch {
    throw new PhotoError(CANT_OPEN);
  }
  try {
    const full = fitWithin(image.width, image.height, FULL_LONG_SIDE);
    const thumb = fitWithin(image.width, image.height, THUMB_LONG_SIDE);
    const fullBlob = await codec.encode(image, full.width, full.height, JPEG_QUALITY);
    const thumbBlob = await codec.encode(image, thumb.width, thumb.height, JPEG_QUALITY);
    return {
      full: asJpeg(fullBlob),
      thumb: asJpeg(thumbBlob),
      width: full.width,
      height: full.height,
      takenAt: exifTime(tags),
      place: exifPlace(tags),
    };
  } finally {
    image.close();
  }
}

/** What the server takes for a profile picture. */
export const PICTURE_MAX_BYTES = 300_000;
const SMALLER_QUALITY = 0.6;

/** A copy of a photo to choose a part of: upright, without the original's details, and held in memory only. */
export interface PhotoCopy { blob: Blob; width: number; height: number }

/** Large enough that a picture cut from a corner of it is still sharp, small enough for any phone to hold and move about. */
const COPY_LONG_SIDE = 2048;
const COPY_QUALITY = 0.92;

/**
 * Makes that copy. The photo is read through an image element, which the browser can read at a fraction of its size:
 * a 200-megapixel photo opened whole would take 800 MB of a phone's memory. It is also shown the right way up.
 */
export async function copyToCrop(file: Blob): Promise<PhotoCopy> {
  if (file.type && !file.type.startsWith('image/')) throw new PhotoError(NOT_A_PHOTO);
  const url = URL.createObjectURL(file);
  const image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new PhotoError(CANT_OPEN));
      image.src = url;
    });
    if (!image.naturalWidth || !image.naturalHeight) throw new PhotoError(CANT_OPEN);
    const { width, height } = fitWithin(image.naturalWidth, image.naturalHeight, COPY_LONG_SIDE);
    const blob = await browserCodec.encode(image, width, height, COPY_QUALITY).catch(() => null);
    if (!blob) throw new PhotoError(CANT_OPEN);
    return { blob: asJpeg(blob), width, height };
  } finally {
    image.onload = image.onerror = null;
    image.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

/** `square` in whole pixels, inside the image. */
function wholeSquare(square: Square, image: { width: number; height: number }): Square {
  const side = Math.max(1, Math.min(Math.round(square.side), image.width, image.height));
  const at = (n: number, most: number) => Math.max(0, Math.min(Math.round(n), most));
  return { x: at(square.x, image.width - side), y: at(square.y, image.height - side), side };
}

/** A small square copy for a profile picture, at most `side` across: the square chosen, or the largest at the middle. */
export async function prepareSquare(file: Blob, side = 400, codec: Codec = browserCodec, chosen?: Square): Promise<Blob> {
  if (file.type && !file.type.startsWith('image/')) throw new PhotoError(NOT_A_PHOTO);
  let image: { width: number; height: number; close(): void };
  try {
    image = await codec.decode(file);
  } catch {
    throw new PhotoError(CANT_OPEN);
  }
  try {
    const whole = Math.min(image.width, image.height);
    const cut = chosen ? wholeSquare(chosen, image)
      : { x: Math.floor((image.width - whole) / 2), y: Math.floor((image.height - whole) / 2), side: whole };
    const out = Math.min(side, cut.side);
    const first = await codec.encode(image, out, out, JPEG_QUALITY, cut);
    return asJpeg(first.size > PICTURE_MAX_BYTES ? await codec.encode(image, out, out, SMALLER_QUALITY, cut) : first);
  } finally {
    image.close();
  }
}

export const browserCodec: Codec = {
  async readExif(file) {
    try {
      const { default: exifr } = await import('exifr');
      const tags = await exifr.parse(file, {
        pick: ['DateTimeOriginal', 'OffsetTimeOriginal', 'latitude', 'longitude'],
        reviveValues: false,
        gps: true,
      });
      return (tags as Record<string, unknown> | undefined) ?? null;
    } catch {
      return null;
    }
  },
  async decode(file) {
    return createImageBitmap(file, { imageOrientation: 'from-image' });
  },
  async encode(image, width, height, quality, cut) {
    const source = image as unknown as CanvasImageSource;
    const draw = (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) => (cut
      ? ctx.drawImage(source, cut.x, cut.y, cut.side, cut.side, 0, 0, width, height)
      : ctx.drawImage(source, 0, 0, width, height));
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new PhotoError(CANT_OPEN);
      draw(ctx);
      return canvas.convertToBlob({ type: 'image/jpeg', quality });
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new PhotoError(CANT_OPEN);
    draw(ctx);
    return new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new PhotoError(CANT_OPEN))), 'image/jpeg', quality),
    );
  },
};
