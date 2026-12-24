import { isPath, waterOf, type Grid } from '../engine/golf';
import type { Hole } from '../content/types';

/**
 * A hole drawn as its contour lines: the game's picture of a place, used wherever a hole is
 * shown small. Drawn from the hole's own ground, so it needs no map and no network.
 */
export function drawHole(canvas: HTMLCanvasElement, g: Grid, hole: Hole, colours: { ink: string; path: string; water: string; start: string; flag: string }) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = canvas.clientWidth, H = canvas.clientHeight;
  if (!W || !H) return;
  canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, W, H);

  // Frame the start and the flag with room around them, and fill the canvas with ground.
  let cx = (hole.a[0] + hole.b[0]) / 2, cy = (hole.a[1] + hole.b[1]) / 2;
  const span = Math.max(Math.abs(hole.a[0] - hole.b[0]) * 1.5, Math.abs(hole.a[1] - hole.b[1]) * 1.5 * (W / H), 46);
  // Never wider than the hole's ground: a wide canvas zooms in and keeps to the ground it has.
  const s = Math.max(W / span, H / (span * (H / W)), W / (g.w - 2), H / (g.h - 2));
  cx = Math.min(g.w - 1 - W / 2 / s, Math.max(W / 2 / s, cx));
  cy = Math.min(g.h - 1 - H / 2 / s, Math.max(H / 2 / s, cy));
  const X = (x: number) => (x - cx) * s + W / 2, Y = (y: number) => (y - cy) * s + H / 2;
  const x0 = Math.max(0, Math.floor(cx - W / 2 / s) - 1), x1 = Math.min(g.w - 2, Math.ceil(cx + W / 2 / s) + 1);
  const y0 = Math.max(0, Math.floor(cy - H / 2 / s) - 1), y1 = Math.min(g.h - 2, Math.ceil(cy + H / 2 / s) + 1);

  // Water and paths, as small marks on their cells.
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const gr = g.ground[y * g.w + x];
    if (g.z[y * g.w + x] <= 0.5 || waterOf(gr) >= 2) { ctx.fillStyle = colours.water; ctx.globalAlpha = g.z[y * g.w + x] <= 0.5 ? 0.35 : 0.6; ctx.fillRect(X(x - 0.5), Y(y - 0.5), s + 0.6, s + 0.6); }
  }
  ctx.globalAlpha = s < 3.5 ? 0.3 : 0.5; ctx.fillStyle = colours.path;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (isPath(g.ground[y * g.w + x])) { ctx.beginPath(); ctx.arc(X(x), Y(y), Math.max(0.55, s * 0.15), 0, 7); ctx.fill(); }
  }

  // Contours by marching squares, every 20 m with every fifth line heavier.
  let lo = Infinity, hi = -Infinity;
  for (let y = y0; y <= y1 + 1; y++) for (let x = x0; x <= x1 + 1; x++) { const v = g.z[y * g.w + x]; if (v < lo) lo = v; if (v > hi) hi = v; }
  const every = hi - lo > 900 ? 50 : hi - lo > 350 ? 25 : hi - lo > 150 ? 20 : 10;
  ctx.strokeStyle = colours.ink; ctx.lineCap = 'round';
  for (const heavy of [false, true]) {
    ctx.beginPath();
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * g.w + x;
      const a = g.z[i], b = g.z[i + 1], c = g.z[i + g.w + 1], d = g.z[i + g.w];
      const mn = Math.min(a, b, c, d), mx = Math.max(a, b, c, d);
      for (let L = Math.ceil(mn / every) * every; L < mx; L += every) {
        if (L <= 0.5 || (Math.round(L / every) % 5 === 0) !== heavy) continue;
        const pts: [number, number][] = [];
        const cross = (v0: number, v1: number, xa: number, ya: number, xb: number, yb: number) => {
          if ((v0 < L) !== (v1 < L)) { const t = (L - v0) / (v1 - v0); pts.push([xa + (xb - xa) * t, ya + (yb - ya) * t]); }
        };
        cross(a, b, x, y, x + 1, y); cross(b, c, x + 1, y, x + 1, y + 1); cross(c, d, x + 1, y + 1, x, y + 1); cross(d, a, x, y + 1, x, y);
        for (let k = 0; k + 1 < pts.length; k += 2) { ctx.moveTo(X(pts[k][0]), Y(pts[k][1])); ctx.lineTo(X(pts[k + 1][0]), Y(pts[k + 1][1])); }
      }
    }
    ctx.globalAlpha = heavy ? 0.55 : 0.26; ctx.lineWidth = heavy ? 1.3 : 0.8;
    ctx.stroke();
  }

  // The start and the flag.
  ctx.globalAlpha = 1;
  const ax = X(hole.a[0]), ay = Y(hole.a[1]), bx = X(hole.b[0]), by = Y(hole.b[1]);
  ctx.fillStyle = colours.start; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5;
  ctx.beginPath(); ctx.arc(ax, ay, 6.5, 0, 7); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = colours.start; ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx, by - 20); ctx.stroke();
  ctx.fillStyle = colours.flag;
  ctx.beginPath(); ctx.moveTo(bx + 1, by - 20); ctx.lineTo(bx + 15, by - 15); ctx.lineTo(bx + 1, by - 10); ctx.closePath(); ctx.fill();
  ctx.fillStyle = colours.start; ctx.beginPath(); ctx.arc(bx, by, 2.6, 0, 7); ctx.fill();
}
