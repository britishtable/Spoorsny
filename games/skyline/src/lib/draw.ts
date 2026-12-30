import { SHEET_H, SHEET_W, type View } from '../content/types';

export const INK = '27,36,32';
function trace(ctx: CanvasRenderingContext2D, p: number[], from: number, s: number) {
  let x = p[from], y = p[from + 1];
  ctx.moveTo(x * s, y * s);
  for (let k = from + 2; k < p.length; k += 2) { x += p[k]; y += p[k + 1]; ctx.lineTo(x * s, y * s); }
}
/** 1 close by, 0 on the far horizon: how much ink a thing at this distance gets. */
export const nearness = (km: number) => Math.min(1, Math.max(0, 1 - Math.log(Math.max(km, 0.6) / 0.6) / Math.log(70)));

/** The panorama in pen: far lines thin and pale, near ones firm. `s` is pixels to a sheet unit. */
export function drawView(canvas: HTMLCanvasElement, v: View, width: number) {
  const dpr = Math.min(3, window.devicePixelRatio || 1), s = width / SHEET_W, pen = Math.max(0.75, Math.min(1.25, width / 480));
  canvas.width = Math.round(width * dpr); canvas.height = Math.round(width * (SHEET_H / SHEET_W) * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);
  ctx.lineCap = ctx.lineJoin = 'round';

  ctx.strokeStyle = 'rgba(31,95,139,0.42)'; ctx.lineWidth = 0.8 * pen; ctx.beginPath();
  for (const [x, y, l] of v.water) { ctx.moveTo(x * s, y * s); ctx.lineTo((x + l) * s, y * s); }
  ctx.stroke();

  for (const st of v.strokes) {
    const n = nearness(st[0]);
    ctx.strokeStyle = `rgba(${INK},${0.16 + 0.34 * n})`; ctx.lineWidth = (0.5 + 0.45 * n) * pen;
    ctx.beginPath(); trace(ctx, st, 1, s); ctx.stroke();
  }
  for (const r of v.ridges) {
    // Ground within a stone's throw is only the lip of the lookout: it is drawn lightly, since
    // the heights are too coarse there to be worth a firm line.
    const lip = r.km < 0.3 ? 0.45 : 1, n = nearness(r.km) * lip, bold = Math.min(1, r.w * 1.6);
    ctx.strokeStyle = `rgba(${INK},${Math.min(1, (0.36 + 0.68 * n) * (0.5 + 0.5 * bold) + 0.1)})`;
    ctx.lineWidth = (0.6 + 1.7 * n * n * (0.35 + 0.65 * bold) + 0.5 * bold) * pen;
    ctx.beginPath(); trace(ctx, r.p, 0, s); ctx.stroke();
  }
}

export interface Label { i: number; text: string; x: number; /** Baseline. */ y: number; w: number; px: number; py: number }
/** Names in the sky, each on a line down to its summit, laid so that no name or line crosses another. */
export function placeLabels(v: View, width: number, measure: (t: string) => number, format: (i: number) => string): Label[] {
  const s = width / SHEET_W, ROW = 17, out: Label[] = [];
  const list = v.peaks.map((p, i) => ({ p, i })).filter((q) => q.p.at).sort((a, b) => (a.i === v.answer ? -1 : b.i === v.answer ? 1 : b.p.ele - a.p.ele));
  const floor = Math.min(...list.map((q) => q.p.at![1])) * s - 14;
  for (const { p, i } of list) {
    const text = format(i), w = measure(text), px = p.at![0] * s, py = p.at![1] * s;
    let done = false;
    for (let y = Math.max(ROW, floor); y >= ROW - 3 && !done; y -= ROW) for (const lean of [0.5, 0.15, 0.85, 0, 1]) {
      const x = Math.min(width - w - 6, Math.max(6, px - w * lean));
      if (px < x - 1 || px > x + w + 1) continue;
      const hit = out.some((o) => (Math.abs(o.y - y) < ROW - 1 && x < o.x + o.w + 7 && x + w + 7 > o.x)
        || (o.y > y && px > o.x - 5 && px < o.x + o.w + 5) || (o.y < y && o.px > x - 5 && o.px < x + w + 5));
      if (!hit) { out.push({ i, text, x, y, w, px, py }); done = true; break; }
    }
  }
  return out;
}

export interface MapPlace { x: (lon: number) => number; y: (lat: number) => number }
const merc = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
export function mapPlace(m: View['map'], size: number): MapPlace {
  const top = merc(m.north), tall = top - merc(m.south);
  return { x: (lon) => ((lon - m.west) / (m.east - m.west)) * size, y: (lat) => ((top - merc(lat)) / tall) * size };
}
/** The map: the ground's contours and the sea, from the few heights sent with the view. */
export function drawMap(canvas: HTMLCanvasElement, v: View, size: number) {
  const dpr = Math.min(3, window.devicePixelRatio || 1), { n, z: packed, unit } = v.map;
  canvas.width = canvas.height = Math.round(size * dpr);
  const ctx = canvas.getContext('2d')!; ctx.scale(dpr, dpr);
  const raw = atob(packed), z = Array.from({ length: n * n }, (_, i) => raw.charCodeAt(i));
  const c = size / (n - 1), top = Math.max(...z.filter((q) => q < 255)) * unit;
  const every = top > 1800 ? 300 : top > 900 ? 200 : top > 450 ? 100 : 50;
  const lines = (level: number, colour: string, width: number, known = true) => {
    ctx.beginPath();
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
      const k = j * n + i, q = [z[k], z[k + 1], z[k + n + 1], z[k + n]];
      if (known && q.includes(255)) continue;
      const pts: [number, number][] = [], at: [number, number][] = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]];
      for (let e = 0; e < 4; e++) { const a = q[e], b = q[(e + 1) % 4]; if (a < level !== b < level) { const t = (level - a) / (b - a), [x1, y1] = at[e], [x2, y2] = at[(e + 1) % 4]; pts.push([(x1 + (x2 - x1) * t) * c, (y1 + (y2 - y1) * t) * c]); } }
      for (let e = 0; e + 1 < pts.length; e += 2) { ctx.moveTo(...pts[e]); ctx.lineTo(...pts[e + 1]); }
    }
    ctx.strokeStyle = colour; ctx.lineWidth = width; ctx.stroke();
  };
  ctx.fillStyle = 'rgba(31,95,139,0.17)';
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (z[j * n + i] === 0) ctx.fillRect((i - 0.5) * c - 0.2, (j - 0.5) * c - 0.2, c + 0.4, c + 0.4);
  for (let h = every; h < top; h += every) lines(h / unit, 'rgba(155,118,80,0.6)', (h / every) % 5 === 0 ? 1.2 : 0.7);
  lines(0.5, 'rgba(31,95,139,0.75)', 1);
}
