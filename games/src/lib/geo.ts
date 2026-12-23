import type { Pt } from '../engine/golf';
import type { Hole } from '../content/types';

// A hole's grid is cut from the zoom-12 Web Mercator pixel grid, so a cell maps to a place exactly.
const WORLD = 256 * 2 ** 12;
const pxToLon = (x: number) => (x / WORLD) * 360 - 180;
const pxToLat = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / WORLD))) * 180) / Math.PI;
const lonToPx = (lon: number) => ((lon + 180) / 360) * WORLD;
const latToPx = (lat: number) => { const s = Math.sin((lat * Math.PI) / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * WORLD; };

/** A cell of a hole's grid as [lon, lat], at the cell's centre. */
export const toLngLat = (hole: Hole, [x, y]: Pt): [number, number] => [pxToLon(hole.grid.ox + x + 0.5), pxToLat(hole.grid.oy + y + 0.5)];
/** A place on the map as a position on a hole's grid. */
export const toCell = (hole: Hole, lng: number, lat: number): Pt => [lonToPx(lng) - hole.grid.ox - 0.5, latToPx(lat) - hole.grid.oy - 0.5];
/** The corners of a hole's ground: west, south, east, north. */
export function boundsOf(hole: Hole): [number, number, number, number] {
  return [pxToLon(hole.grid.ox), pxToLat(hole.grid.oy + hole.grid.h), pxToLon(hole.grid.ox + hole.grid.w), pxToLat(hole.grid.oy)];
}

export const fmtTime = (min: number) => {
  const m = Math.round(min);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
};
export const fmtDist = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);
/** Minutes against par, as a golfer says it: "2 under", "level", "5 over". */
export const fmtPar = (min: number, par: number) => {
  const d = Math.round(min) - par;
  return d === 0 ? 'level par' : d < 0 ? `${-d} min under par` : `${d} min over par`;
};
