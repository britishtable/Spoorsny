/** Reads a region's heights out of its terrain archive (Terrain-RGB tiles, as Contour Golf's build_grid.py does). */
import { PMTiles, type Source } from 'pmtiles';
import { PNG } from 'pngjs';
import type { Grid } from './ground';
import { pxX, pxY } from './ground';

export interface Box { west: number; south: number; east: number; north: number }
export function bufferSource(b: Buffer, key = 'archive'): Source {
  return { getKey: () => key, getBytes: async (offset, length) => ({ data: new Uint8Array(b.subarray(offset, offset + length)).slice().buffer as ArrayBuffer }) };
}
/** One tile's heights in metres; NaN where the tile is see-through, which is where there was no data. */
export function decodeTile(png: Buffer): { size: number; z: Float32Array } {
  const { width, height, data } = PNG.sync.read(png);
  if (width !== height) throw new Error(`A terrain tile is ${width} by ${height}`);
  const z = new Float32Array(width * height);
  for (let i = 0; i < z.length; i++) z[i] = data[i * 4 + 3] === 0 ? NaN : -10000 + (data[i * 4] * 65536 + data[i * 4 + 1] * 256 + data[i * 4 + 2]) * 0.1;
  return { size: width, z };
}
/** Zoom 12 over the region's box. A tile that is not in the archive stays unknown, not sea. */
export async function readTerrain(source: Source, box: Box): Promise<{ grid: Grid; tiles: number; missing: number }> {
  const archive = new PMTiles(source), head = await archive.getHeader();
  if (head.maxZoom < 12) throw new Error(`The archive stops at zoom ${head.maxZoom}; zoom 12 is needed`);
  const T = 256, x0 = Math.floor(pxX(box.west) / T), x1 = Math.floor(pxX(box.east) / T), y0 = Math.floor(pxY(box.north) / T), y1 = Math.floor(pxY(box.south) / T);
  const w = (x1 - x0 + 1) * T, h = (y1 - y0 + 1) * T, z = new Float32Array(w * h).fill(NaN);
  let tiles = 0, missing = 0;
  for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
    const t = await archive.getZxy(12, tx, ty);
    if (!t) { missing++; continue; }
    const one = decodeTile(Buffer.from(t.data)); tiles++;
    if (one.size !== T) throw new Error(`A terrain tile is ${one.size} pixels wide, not ${T}`);
    for (let j = 0; j < T; j++) z.set(one.z.subarray(j * T, j * T + T), ((ty - y0) * T + j) * w + (tx - x0) * T);
  }
  return { grid: { ox: x0 * T, oy: y0 * T, w, h, z }, tiles, missing };
}
