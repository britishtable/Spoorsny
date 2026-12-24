import data from '../content/holes.json';
import type { Content, Hole, Course } from '../content/types';
import { makeGrid, type Grid } from '../engine/golf';

export const content = data as unknown as Content;
const byId = new Map(content.holes.map((h) => [h.id, h]));
export const holeById = (id: string): Hole | undefined => byId.get(id);
export const courseById = (id: string): Course | undefined => content.courses.find((c) => c.id === id);
export const regionLabel = (id: string) => content.regions.find((r) => r.id === id)?.label ?? id;

/** Day one of the daily hole. Days are counted in local time: the hole changes at your midnight. */
const EPOCH = Date.UTC(2026, 11, 24);
export function dayNumber(now = new Date()): number {
  return Math.floor((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - EPOCH) / 86400000) + 1;
}
export function dailyHole(day = dayNumber()): Hole {
  const n = content.daily.length;
  return byId.get(content.daily[(((day - 1) % n) + n) % n])!;
}

const grids = new Map<string, Promise<Grid>>();
/** The ground of a hole, from its picture: height in red and green, ground in blue. */
export function loadGrid(hole: Hole): Promise<Grid> {
  let g = grids.get(hole.id);
  if (!g) {
    g = (async () => {
      const blob = await (await fetch(`${import.meta.env.BASE_URL}holes/${hole.id}.png`)).blob();
      const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      const { w, h, cell } = hole.grid;
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(bmp, 0, 0);
      const d = ctx.getImageData(0, 0, w, h).data;
      const z = new Float32Array(w * h), ground = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) { z[i] = (d[i * 4] * 256 + d[i * 4 + 1] - 1000) / 10; ground[i] = d[i * 4 + 2]; }
      return makeGrid(w, h, cell, z, ground);
    })();
    grids.set(hole.id, g);
  }
  return g;
}
