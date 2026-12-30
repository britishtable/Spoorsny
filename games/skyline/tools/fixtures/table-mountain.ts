/**
 * Real ground to test on: the heights of Table Mountain that Contour Golf's Cape Town holes were
 * cut from (games/public/holes), put back together in one picture. Height is in red and green as
 * there (decimetres + 1000); blue is 255 where no hole covers the ground. About 7.6 by 6.9 km, so
 * it can answer "can this summit be seen from that one", but its edge cuts skylines off: no view
 * in the game is made from it.
 */
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { gridGround, type GridGround } from '../lib/ground';

export function tableMountain(): GridGround {
  const { width: w, height: h, data } = PNG.sync.read(readFileSync(new URL('./table-mountain.png', import.meta.url)));
  const z = new Float32Array(w * h);
  for (let i = 0; i < z.length; i++) z[i] = data[i * 4 + 2] ? NaN : (data[i * 4] * 256 + data[i * 4 + 1] - 1000) / 10;
  return gridGround({ ox: 577802, oy: 629499, w, h, z });
}
