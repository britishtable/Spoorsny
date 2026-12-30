/**
 * The drawing tried on real ground: Table Mountain's own heights (tools/fixtures), looked at from
 * a few places. For judging the pen work only. The heights stop a few kilometres off, so ground
 * further away is missing, and these pictures are not views of the game.
 *   npx tsx tools/study.ts     then node tools/smoke.mjs --study draws them into work/shots/
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tableMountain } from './fixtures/table-mountain';
import { topNear } from './lib/ground';
import { knownPeaks, SKY } from './lib/pick';
import { castRay, distance, sight } from './lib/sight';
import { sketch, toSheet, type Frame } from './lib/sketch';
import { SHEET_H, SHEET_W } from '../src/content/types';

const g = tableMountain(), names = JSON.parse(readFileSync(new URL('../../../data/map-names-cape-town.json', import.meta.url), 'utf8')).names;
const peaks = knownPeaks(g, names, () => 1), out = new URL('../work/study/', import.meta.url);
mkdirSync(out, { recursive: true });
for (const [id, name, bearing, fov] of [['devils-peak', "Devil's Peak", 232, 50], ['oppelskop', 'Oppelskop', 222, 62], ['grootkop', 'Grootkop', 38, 50]] as const) {
  const n = names.find((q: any) => q.name === name), top = topNear(g, [n.lon, n.lat], 90)!, h = top.h + 1.7, eye = { lon: top.lon, lat: top.lat, h };
  let hi = -91, lo = 91;
  for (let a = -fov / 2; a <= fov / 2; a += 0.5) { const e = castRay(g, eye, bearing + a).el.at(-1) ?? -91; hi = Math.max(hi, e); lo = Math.min(lo, e); }
  const unit = SHEET_W / fov, tall = +Math.min(2.4, Math.max(1, (0.4 * SHEET_H) / (Math.max(1.6, hi - Math.max(lo - 0.6, hi - 25)) * unit))).toFixed(1);
  const frame: Frame = { bearing, fov, tall, top: hi + (SKY * SHEET_H) / (unit * tall) };
  const seen = peaks.map((p) => ({ p, s: sight(g, eye, [p.lon, p.lat], p.h) })).filter((o) => o.s.seen && o.s.d > 400 && o.s.crest)
    .map((o) => ({ ...o, xy: toSheet(frame, o.s.az, o.s.el) })).filter((o) => o.xy[0] > 40 && o.xy[0] < SHEET_W - 40);
  const t = Date.now(), art = sketch(g, eye, frame, 1, seen.map((o) => o.s));
  const view = { id, region: 'cape-town', from: { name, kind: 'peak', lon: n.lon, lat: n.lat, ele: Math.round(h) }, bearing, fov, tall, answer: 0, choices: [0],
    peaks: seen.map((o) => ({ name: o.p.name, ele: o.p.ele, lon: o.p.lon, lat: o.p.lat, km: +(distance([n.lon, n.lat], [o.p.lon, o.p.lat]) / 1000).toFixed(2), bearing: o.s.az, at: o.xy.map(Math.round) })), ...art,
    map: { west: n.lon - 0.05, east: n.lon + 0.05, south: n.lat - 0.042, north: n.lat + 0.042, n: 2, unit: 1, z: 'AQEBAQ==' } };
  writeFileSync(new URL(`${id}.json`, out), JSON.stringify(view));
  console.log(id, `${h.toFixed(0)} m, tall ${tall}, ${art.ridges.length} ridges, ${art.strokes.length} strokes, ${(JSON.stringify(view).length / 1024).toFixed(0)} KB, ${Date.now() - t} ms:`, seen.map((o) => o.p.name).join(', '));
}
