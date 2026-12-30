import type { Ground, LonLat } from './sight';
import { distance } from './sight';
import { isOpenSea, landCeiling } from './coast';

/** Heights on the zoom-12 Web Mercator pixel grid, the grid the terrain archives are cut on. */
export interface Grid { ox: number; oy: number; w: number; h: number; /** Metres; NaN where there is no data. */ z: Float32Array }
export const WORLD = 256 * 2 ** 12;
export const pxX = (lon: number) => ((lon + 180) / 360) * WORLD;
export const pxY = (lat: number) => { const s = Math.sin((lat * Math.PI) / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WORLD; };
export const lonOf = (x: number) => (x / WORLD) * 360 - 180;
export const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / WORLD))) * 180) / Math.PI;

export interface GridGround extends Ground { grid: Grid }
/**
 * A region's ground. Past its edge, and where a tile is missing, open sea is at 0 and
 * everything else is not known.
 */
export function gridGround(grid: Grid, sea = isOpenSea, ceiling = landCeiling): GridGround {
  const { ox, oy, w, h, z } = grid;
  // The highest ground in each block of 16 cells, and then in the blocks round it, which reach
  // at least 16 cells (over 400 m) every way.
  const B = 16, bw = Math.ceil(w / B), bh = Math.ceil(h / B), one = new Float32Array(bw * bh).fill(-Infinity), near = new Float32Array(bw * bh).fill(-Infinity);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = (j >> 4) * bw + (i >> 4), v = z[j * w + i]; if (v !== v) one[k] = Infinity; else if (v > one[k]) one[k] = v; }
  for (let j = 0; j < bh; j++) for (let i = 0; i < bw; i++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
    const v = i + a < 0 || j + b < 0 || i + a >= bw || j + b >= bh ? Infinity : one[(j + b) * bw + i + a];
    if (v > near[j * bw + i]) near[j * bw + i] = v;
  }
  return {
    grid, ceiling,
    bound(lon, lat) {
      const x = pxX(lon) - ox - 0.5, y = pxY(lat) - oy - 0.5;
      if (x >= 0 && y >= 0 && x < w && y < h) return near[(Math.floor(y) >> 4) * bw + (Math.floor(x) >> 4)];
      return (x < -20 || y < -20 || x > w + 20 || y > h + 20) && sea(lon, lat) ? 0 : Infinity;
    },
    height(lon, lat) {
      // A pixel's height is the height at its centre.
      const x = pxX(lon) - ox - 0.5, y = pxY(lat) - oy - 0.5;
      const i = Math.floor(x), j = Math.floor(y);
      if (i >= 0 && j >= 0 && i < w - 1 && j < h - 1) {
        const k = j * w + i, u = x - i, v = y - j;
        const m = (z[k] * (1 - u) + z[k + 1] * u) * (1 - v) + (z[k + w] * (1 - u) + z[k + w + 1] * u) * v;
        // Sea in the heights is 0 or a little noise about it.
        if (m === m) return m < 0 && m > -30 ? 0 : m;
      }
      return sea(lon, lat) ? 0 : NaN;
    }
  };
}

export interface Top { lon: number; lat: number; h: number; /** False if the ground is still rising where the search stopped: the name is on a slope, not a summit. */ summit: boolean }
/** The highest ground within `r` metres of a named point. Names sit a little off the heights' own summits. */
export function topNear(g: GridGround, [lon, lat]: LonLat, r: number): Top | null {
  const { ox, oy, w, h, z } = g.grid;
  const cx = pxX(lon) - ox - 0.5, cy = pxY(lat) - oy - 0.5;
  const cell = (distance([lon, lat], [lonOf(pxX(lon) + 10), lat])) / 10, n = Math.ceil(r / cell);
  let best = -1, bz = -Infinity;
  for (let j = Math.max(1, Math.round(cy) - n); j <= Math.min(h - 2, Math.round(cy) + n); j++)
    for (let i = Math.max(1, Math.round(cx) - n); i <= Math.min(w - 2, Math.round(cx) + n); i++)
      if (Math.hypot(i - cx, j - cy) * cell <= Math.max(r, cell * 0.75) && z[j * w + i] > bz) { bz = z[j * w + i]; best = j * w + i; }
  if (best < 0) return null;
  let summit = true;
  for (const k of [1, -1, w, -w, w + 1, w - 1, -w + 1, -w - 1]) if (!(z[best + k] <= bz)) summit = false;
  return { lon: lonOf(ox + (best % w) + 0.5), lat: latOf(oy + Math.floor(best / w) + 0.5), h: bz, summit };
}
