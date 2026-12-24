/**
 * A picture of a hike to share: the route's shape and the figures, drawn on this device, so it is
 * made offline. What it may show of a hike that hides its ends is decided in share-picture.ts. The runs of
 * the shape are each drawn apart, and no other line or map is drawn. Colours are the app's tokens, passed in by the page.
 */
import { NATIVE } from '../native/flag';

export interface ShareCardInput {
  title: string;
  date: string;
  /** The figures as the summary's chips say them; '' for one there is nothing to say of. */
  distance: string;
  climb: string;
  time: string;
  /** A few words under the figures; '' for none. */
  note: string;
  shape: [number, number][][];
  colours: { page: string; ink: string; accent: string; mark: string };
}

interface CardText { text: string; x: number; y: number; size: number }

const CARD = { w: 1080, h: 1350 };
const MARGIN = 80;
const FILE = 'spoorsny-hike.png';

/** Where everything goes on a card of `size`, designed at 1080×1350 and scaled by its width. */
export function shareLayout(input: ShareCardInput, size: { w: number; h: number }): {
  track: [number, number][][];
  texts: CardText[];
} {
  const k = size.w / CARD.w;
  const margin = MARGIN * k;
  const runs = input.shape.filter((r) => r.length > 0);
  const texts: CardText[] = [];
  const put = (text: string, x: number, y: number, s: number) => {
    if (text) texts.push({ text, x, y: y * k, size: s * k });
  };

  put(input.title, margin, 150, 64);
  put(input.date, margin, 215, 36);
  // With no track the figures move up under the title.
  let y = runs.length ? 1000 : 380;
  for (const [label, value] of [['Distance', input.distance], ['Climb', input.climb], ['Time', input.time]]) {
    if (!value) continue;
    put(label, margin, y, 32);
    put(value, margin + 220 * k, y, 44);
    y += 80;
  }
  put(input.note, margin, y - 20, 28);
  texts.push({ text: 'Spoorsny', x: margin, y: size.h - margin, size: 40 * k });

  return { track: fit(runs, { x: margin, y: 270 * k, w: size.w - 2 * margin, h: 650 * k }), texts };
}

/** The runs, together, as large as the box takes them and centred in it, north up. */
function fit(
  runs: [number, number][][],
  box: { x: number; y: number; w: number; h: number }
): [number, number][][] {
  const points = runs.flat();
  if (points.length === 0) return [];
  // A degree of longitude is shorter than one of latitude by the cosine of the latitude.
  const midLat = points.reduce((n, p) => n + p[1], 0) / points.length;
  const squeeze = Math.cos((midLat * Math.PI) / 180);
  let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const [lon, lat] of points) {
    minX = Math.min(minX, lon * squeeze);
    maxX = Math.max(maxX, lon * squeeze);
    minY = Math.min(minY, -lat);
    maxY = Math.max(maxY, -lat);
  }
  const fits = Math.min(box.w / (maxX - minX), box.h / (maxY - minY));
  const scale = Number.isFinite(fits) ? fits : 0;
  const left = box.x + (box.w - (maxX - minX) * scale) / 2;
  const top = box.y + (box.h - (maxY - minY) * scale) / 2;
  return runs.map((r) =>
    r.map(([lon, lat]): [number, number] => [left + (lon * squeeze - minX) * scale, top + (-lat - minY) * scale])
  );
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function paint(ctx: Ctx, input: ShareCardInput): void {
  const { w, h } = CARD;
  const { colours } = input;
  const { track, texts } = shareLayout(input, CARD);
  ctx.fillStyle = colours.page;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = colours.accent;
  ctx.lineWidth = 10;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (const run of track) {
    run.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  }
  ctx.stroke();

  ctx.fillStyle = colours.ink;
  for (const t of texts) {
    const weight = t.size >= 40 ? 700 : 400;
    const font = (size: number) => `${weight} ${size}px system-ui, sans-serif`;
    ctx.font = font(t.size);
    // A long title or figure is set smaller rather than run off the card.
    const room = w - MARGIN - t.x;
    const width = ctx.measureText(t.text).width;
    if (width > room) ctx.font = font((t.size * room) / width);
    ctx.fillText(t.text, t.x, t.y);
  }
  // The waymark under the wordmark.
  ctx.fillStyle = colours.mark;
  ctx.fillRect(MARGIN, h - MARGIN + 16, 64, 10);
}

/** The card as a 1080×1350 PNG. */
export async function renderShareCard(input: ShareCardInput): Promise<Blob> {
  const offscreen = typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(CARD.w, CARD.h);
  const canvas = offscreen ?? Object.assign(document.createElement('canvas'), { width: CARD.w, height: CARD.h });
  const ctx = canvas.getContext('2d') as Ctx | null;
  if (!ctx) throw new Error('No canvas to draw on');
  paint(ctx, input);
  if (offscreen) return offscreen.convertToBlob({ type: 'image/png' });
  return new Promise((resolve, reject) =>
    (canvas as HTMLCanvasElement).toBlob((b) => (b ? resolve(b) : reject(new Error('No image'))), 'image/png')
  );
}

function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// The phone's share sheet, loaded in the app only. Kept out of any try block: the bundler
// leaves code inside one alone, and the website's bundle would then carry the phone's code.
async function shareOnPhone(blob: Blob, title: string): Promise<boolean> {
  if (NATIVE) {
    const { shareImage } = await import('$lib/native/export');
    await shareImage(FILE, await base64(blob), title);
    return true;
  }
  return false;
}

/**
 * Hands the image on: the phone's share sheet in the app, the browser's where it takes files, a
 * download otherwise. Closing a share sheet is not a failure.
 */
export async function shareHike(blob: Blob, title: string): Promise<void> {
  if (await shareOnPhone(blob, title)) return;
  try {
    const files = [new File([blob], FILE, { type: 'image/png' })];
    if (navigator.canShare?.({ files })) {
      await navigator.share({ files, title });
      return;
    }
  } catch (e) {
    const { name } = e as { name?: string };
    if (name === 'AbortError') return;
    // Drawing the image can use up the tap the share sheet needs: download it instead.
    if (name !== 'NotAllowedError') throw e;
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: FILE });
  a.click();
  // Revoked later: some browsers read the URL after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
