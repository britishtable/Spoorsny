/**
 * A made-up island, for building and testing the game where the real heights cannot be fetched.
 * It lies in open ocean 900 km south-west of Cape Town, where there is nothing, and its peaks have names
 * no mountain has, so it can never be taken for real ground.
 */
import { gridGround, latOf, lonOf, pxX, pxY, type Grid, type GridGround } from './ground';
import { random, shuffled } from '../../src/engine/random';

export const SAMPLE_REGION = { id: 'sample-island', label: 'Sample Island (made up)' };
const NAMES = ['Teapot Peak', 'Breadknife', 'Candle Hill', 'Old Boot', 'Nutmeg Top', 'Pancake Table', 'Button Hill', 'The Thimble', 'Ladle Ridge',
  'Umbrella Peak', 'Biscuit Hill', 'Porridge Dome', 'Clothes Peg', 'Tin Whistle', 'Pepper Pot Peak', 'Gumboot Hill', 'Broken Comb', 'Teaspoon Peak',
  'Egg Timer', 'Paperweight', 'Doorstop', 'Kettle Top', 'Marmalade Hill', 'The Coat Hanger', 'Bookend Peak', 'Rolling Pin', 'Sieve Hill', 'Cork Hill',
  'Hatstand Peak', 'Tea Cosy', 'Mustard Hill', 'Paperclip Peak', 'Soup Bowl Rim', 'Hairpin Top', 'Shoelace Ridge', 'Jam Jar Hill', 'Corkscrew Hill', 'Nailbrush',
  'Laundry Hill', 'Wheelbarrow Top'];
const LOOKOUTS = ['Slipper Lookout', 'Toast Rack View', 'Pillow Point', 'Napkin Bay View', 'Bathmat Beach', 'Spatula Lookout', 'Tablecloth View', 'Footstool Lookout'];

const N = 1100, LON = 11.2, LAT = -39.4;

function noise(seed: number) {
  const r = random(seed), P = new Uint8Array(512), G = new Float32Array(256);
  const p = shuffled(Array.from({ length: 256 }, (_, i) => i), r);
  for (let i = 0; i < 512; i++) P[i] = p[i & 255];
  for (let i = 0; i < 256; i++) G[i] = r() * 2 - 1;
  const at = (x: number, y: number) => G[P[(x & 255) + P[y & 255]]];
  return (x: number, y: number) => {
    const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j;
    const s = u * u * u * (u * (u * 6 - 15) + 10), t = v * v * v * (v * (v * 6 - 15) + 10);
    return (at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t;
  };
}
/** Rain run down the slopes, cutting gullies and leaving fans: what makes noise look like mountains. */
function erode(z: Float32Array, rnd: () => number, drops: number) {
  for (let k = 0; k < drops; k++) {
    let x = 2 + rnd() * (N - 5), y = 2 + rnd() * (N - 5), dx = 0, dy = 0, speed = 1, water = 1, load = 0;
    for (let s = 0; s < 70; s++) {
      const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, q = j * N + i;
      const a = z[q], b = z[q + 1], c = z[q + N], d = z[q + N + 1];
      const h = (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
      if (h <= 0) break;
      dx = dx * 0.1 - ((b - a) * (1 - v) + (d - c) * v) * 0.9; dy = dy * 0.1 - ((c - a) * (1 - u) + (d - b) * u) * 0.9;
      const l = Math.hypot(dx, dy); if (l < 1e-6) break;
      x += dx / l; y += dy / l;
      if (x < 2 || y < 2 || x > N - 4 || y > N - 4) break;
      const i2 = Math.floor(x), j2 = Math.floor(y), u2 = x - i2, v2 = y - j2, q2 = j2 * N + i2;
      const h2 = (z[q2] * (1 - u2) + z[q2 + 1] * u2) * (1 - v2) + (z[q2 + N] * (1 - u2) + z[q2 + N + 1] * u2) * v2;
      const dh = h2 - h, room = Math.max(-dh, 0.3) * speed * water * 1.4;
      const give = dh > 0 ? Math.min(dh, load) : load > room ? (load - room) * 0.25 : -Math.min((room - load) * 0.22, -dh);
      load -= give;
      z[q] += give * (1 - u) * (1 - v); z[q + 1] += give * u * (1 - v); z[q + N] += give * (1 - u) * v; z[q + N + 1] += give * u * v;
      speed = Math.sqrt(Math.max(0.05, speed * speed * 0.9 - dh * 0.06)); water *= 0.985;
    }
  }
}

export interface Named { name: string; kind: string; lon: number; lat: number; ele?: number }
export function sampleLand(seed = 7): { ground: GridGround; names: Named[] } {
  const n1 = noise(seed), n2 = noise(seed + 1), n3 = noise(seed + 2), lay = random(seed + 9);
  const z = new Float32Array(N * N);
  // Summits first, scattered but not crowded, higher along a belt across the island; then ridges
  // from each to its nearest neighbours, sagging to a saddle between.
  const tops0: { x: number; y: number; h: number }[] = [];
  for (let t = 0; t < 6000 && tops0.length < 46; t++) {
    const x = 0.12 + lay() * 0.76, y = 0.14 + lay() * 0.72;
    if (Math.hypot((x - 0.5) * 1.1, (y - 0.5) * 1.25) > 0.4 || tops0.some((q) => Math.hypot(q.x - x, q.y - y) < 0.068)) continue;
    const belt = Math.exp(-(((x - y * 0.5 - 0.28) / 0.16) ** 2));
    tops0.push({ x, y, h: 230 + 250 * lay() + 780 * belt * (0.55 + 0.45 * lay()) });
  }
  const ridges: { a: (typeof tops0)[0]; b: (typeof tops0)[0]; sag: number }[] = [];
  for (const a of tops0) for (const b of [...tops0].sort((p, q) => Math.hypot(p.x - a.x, p.y - a.y) - Math.hypot(q.x - a.x, q.y - a.y)).slice(0, 3))
    if (!ridges.some((r) => r.a === b && r.b === a)) ridges.push({ a, b, sag: a === b ? 0 : 0.28 + lay() * 0.5 });
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const u = i / N, v = j / N;
    let fine = 0; for (let o = 0, a = 1, f = 9; o < 6; o++, a *= 0.5, f *= 2.07) fine += (1 - 2.2 * Math.abs(n1(u * f + o * 13, v * f + o * 29))) * a;
    const x = u + n2(u * 7, v * 7) * 0.016 + n2(u * 21, v * 21) * 0.007, y = v + n2(u * 7 + 50, v * 7) * 0.016 + n2(u * 21 + 50, v * 21) * 0.007;
    let h = 0;
    for (const { a, b, sag } of ridges) {
      if (x < Math.min(a.x, b.x) - 0.13 || x > Math.max(a.x, b.x) + 0.13 || y < Math.min(a.y, b.y) - 0.13 || y > Math.max(a.y, b.y) + 0.13) continue;
      const dx = b.x - a.x, dy = b.y - a.y, t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(a.x + dx * t - x, a.y + dy * t - y), top = (a.h + (b.h - a.h) * t) * (1 - sag * Math.sin(Math.PI * t) ** 0.8);
      if (d > 0.13 || top < h) continue;
      // Steep near the crest, easing out to the foot, as worn mountains are.
      h = Math.max(h, top * Math.exp(-d / 0.021) * 0.72 + top * 0.28 * Math.exp(-((d / 0.05) ** 2)));
    }
    const cx = u - 0.5, cy = v - 0.5, out = Math.hypot(cx * 1.16, cy * 1.2) * 2 + n3(u * 6, v * 6) * 0.22;
    const land = Math.min(1, Math.max(-0.4, (0.98 - out) * 3));
    z[j * N + i] = land > 0 ? Math.max(3 + 25 * land, 0) + land * h * (0.93 + fine * 0.13) + land * 24 * fine * Math.min(1, h / 60) : land * 100;
  }
  erode(z, random(seed + 3), 600000);
  for (let k = 0; k < z.length; k++) z[k] = z[k] <= 1 ? 0 : z[k];
  const grid: Grid = { ox: Math.floor(pxX(LON)), oy: Math.floor(pxY(LAT)), w: N, h: N, z };
  const place = (k: number) => ({ lon: +lonOf(grid.ox + (k % N) + 0.5).toFixed(5), lat: +latOf(grid.oy + Math.floor(k / N) + 0.5).toFixed(5) });

  // Peaks: the highest points that stand well apart.
  const tops: number[] = [];
  const order = [...z.keys()].filter((k) => z[k] > 180 && k % N > 40 && k % N < N - 40).sort((p, q) => z[q] - z[p]);
  for (const k of order) {
    const x = k % N, y = Math.floor(k / N);
    if (y < 40 || y > N - 40) continue;
    let highest = true;
    for (let j = -12; j <= 12 && highest; j++) for (let i = -12; i <= 12; i++) if (z[k + j * N + i] > z[k]) { highest = false; break; }
    if (highest && tops.every((t) => Math.hypot((t % N) - x, Math.floor(t / N) - y) > 44)) tops.push(k);
    if (tops.length === NAMES.length) break;
  }
  const rnd = random(seed + 4), names: Named[] = [], called = shuffled(NAMES, rnd);
  tops.forEach((k, i) => names.push({ name: called[i], kind: 'peak', ...place(k), ele: Math.round(z[k]) }));
  // Lookouts on low ground by the shore and on shoulders.
  for (const name of LOOKOUTS) for (let t = 0; t < 5000; t++) {
    const k = Math.floor(rnd() * N * N);
    if (z[k] > 15 && z[k] < 260 && k > 40 * N) { names.push({ name, kind: 'viewpoint', ...place(k) }); break; }
  }
  return { ground: gridGround(grid), names };
}
