/** Chooses the views of one region: where to stand, which peak to ask about, how to frame it. */
import { topNear, latOf, lonOf, pxX, pxY, type GridGround } from './ground';
import { bearing, castRay, clearLine, distance, sight, turn, EYE, type Eye, type Sighting } from './sight';
import { across, round, sketch, toSheet, type Frame } from './sketch';
import { random, seedOf, shuffled } from '../../src/engine/random';
import { SHEET_H, SHEET_W, type Peak, type View } from '../../src/content/types';
import type { Named } from './sampleland';

export interface Known { name: string; lon: number; lat: number; /** The ground's own height at the summit. */ h: number; ele: number; fame: number; /** Safe to ask about: a real summit whose name belongs to it alone. */ fair: boolean }
export interface Stand { name: string; kind: string; lon: number; lat: number; ground: number; eye: Eye; fame: number }

/** Line of sight must clear nearer ground by this, so that a small error in the heights cannot turn the answer round. */
export const CLEAR = 8;
/** An asked summit must stand up from the line on both sides by this many degrees. */
export const STANDS_UP = 0.2;
/** The share of the sheet left as sky over the highest ground: room for the names. */
export const SKY = 0.32;
const ALONE = 1.6, APART = 5, TAP_APART = 4.6, NEAREST = 700, FARTHEST = 60000;
const NOT_A_SUMMIT = /\b(buttress|needle|pinnacle|pinacle|face|wall|ledge|col|nek|neck|ridge peak path)\b|commonly known|\bERF\b|#|^\d/i;
const NOT_A_LOOKOUT = /\bhide\b|\bbench\b|\bjetty\b|^view ?(point|site)?$|commonly known|#|^\d/i;

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
export const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function knownPeaks(g: GridGround, names: Named[], fame: (name: string) => number): Known[] {
  const peaks = names.filter((n) => n.kind === 'peak'), count = new Map<string, number>();
  for (const p of peaks) count.set(plain(p.name), (count.get(plain(p.name)) ?? 0) + 1);
  const out: Known[] = [];
  for (const p of peaks) {
    const top = topNear(g, [p.lon, p.lat], 120);
    if (!top || top.h < 20) continue;
    // A listed height far from the ground's own means the name, the height or the place is wrong.
    const agrees = p.ele === undefined || Math.abs(p.ele - top.h) < 30 + 0.02 * top.h;
    const named = p.name[0] !== p.name[0].toLowerCase() || /^['‘]/.test(p.name);
    out.push({ name: p.name, lon: top.lon, lat: top.lat, h: top.h, ele: Math.round(agrees && p.ele !== undefined ? p.ele : top.h), fame: fame(p.name),
      fair: top.summit && agrees && named && count.get(plain(p.name)) === 1 && !NOT_A_SUMMIT.test(p.name) });
  }
  // Two names on one top: which is right cannot be told from here, so neither is asked.
  for (const a of out) for (const b of out) if (a !== b && distance([a.lon, a.lat], [b.lon, b.lat]) < 100) a.fair = false;
  return out;
}
export function standsOf(g: GridGround, names: Named[], peaks: Known[], fame: (name: string) => number): Stand[] {
  const out: Stand[] = peaks.filter((p) => p.fair).map((p) => ({ name: p.name, kind: 'peak', lon: p.lon, lat: p.lat, ground: p.h, fame: p.fame, eye: { lon: p.lon, lat: p.lat, h: p.h + EYE } }));
  const count = new Map<string, number>();
  for (const n of names) count.set(n.name, (count.get(n.name) ?? 0) + 1);
  for (const n of names) {
    if ((n.kind !== 'viewpoint' && n.kind !== 'trailhead') || NOT_A_LOOKOUT.test(n.name) || count.get(n.name)! > 1) continue;
    const top = topNear(g, [n.lon, n.lat], 30);
    if (!top || top.h < 2) continue;
    out.push({ name: n.name, kind: n.kind, lon: n.lon, lat: n.lat, ground: top.h, fame: fame(n.name), eye: { lon: top.lon, lat: top.lat, h: top.h + EYE } });
  }
  return out;
}

/** How far the drawn line falls away on each side of a summit before it rises above it, in degrees; the lesser side. */
export function standsUp(g: GridGround, eye: Eye, s: Sighting): number {
  const side = (way: number) => {
    let low = s.el;
    for (let a = 0.1; a <= 3; a += 0.1) {
      const r = castRay(g, eye, s.az + a * way, s.d * 1.15);
      const el = r.el[r.el.length - 1] ?? -91;
      if (el > s.el + 0.03) break;
      low = Math.min(low, el);
    }
    return s.el - low;
  };
  return Math.min(side(1), side(-1));
}

interface Seen { p: Known; s: Sighting }
interface Plan { stand: Stand; target: Seen; frame: Frame; inFrame: Seen[]; score: number; up: number }
export interface Region { id: string; label: string }
export interface Made { view: View; /** Higher is harder; the generator turns it into three levels. */ hard: number }

export function pickViews(region: Region, g: GridGround, names: Named[], fame: (name: string) => number, want: number, log = (_: string) => {}): Made[] {
  const peaks = knownPeaks(g, names, fame), stands = standsOf(g, names, peaks, fame);
  const plans: Plan[] = [], rnd = random(seedOf(region.id));
  let sureShare = 0;
  for (const stand of stands) {
    const from: [number, number] = [stand.eye.lon, stand.eye.lat];
    const seen: Seen[] = [];
    for (const p of peaks) {
      const d = distance(from, [p.lon, p.lat]);
      if (d < 250 || d > FARTHEST) continue;
      const s = sight(g, stand.eye, [p.lon, p.lat], p.h);
      if (s.seen && clearLine(g, stand.eye, [p.lon, p.lat], p.h)) seen.push({ p, s });
    }
    if (!seen.length) continue;
    const N = 720, sky = round(g, stand.eye, N);
    sureShare += sky.sure.reduce((a, b) => a + b, 0) / N;
    for (const target of seen) {
      const { p, s } = target;
      if (!p.fair || s.clear < CLEAR || !s.crest || s.d < NEAREST) continue;
      if (seen.some((o) => o !== target && Math.abs(turn(s.az, o.s.az)) < ALONE)) continue;
      const up = standsUp(g, stand.eye, s);
      if (up < STANDS_UP) continue;
      let best: Plan | null = null;
      for (const fov of [40, 50, 62]) for (const shift of [-0.24, -0.1, 0.08, 0.22]) {
        const mid = (s.az + shift * fov + 360) % 360;
        let ok = true, hi = -91, lo = 91;
        for (let a = -fov / 2 - 1; a <= fov / 2 + 1; a += 0.5) {
          const i = ((Math.round(((mid + a) * N) / 360) % N) + N) % N;
          if (!sky.sure[i]) { ok = false; break; }
          hi = Math.max(hi, sky.el[i]); lo = Math.min(lo, sky.el[i]);
        }
        if (!ok) continue;
        const unit = SHEET_W / fov, relief = Math.max(1.6, hi - Math.max(lo - 0.6, hi - 25));
        const tall = +Math.min(2.4, Math.max(1, (0.4 * SHEET_H) / (relief * unit))).toFixed(1);
        const frame: Frame = { bearing: +mid.toFixed(2), fov, tall, top: +(hi + (SKY * SHEET_H) / (unit * tall)).toFixed(3) };
        const inFrame = seen.filter((o) => {
          const [x, y] = toSheet(frame, o.s.az, o.s.el);
          return x > 90 && x < SHEET_W - 90 && y > 0 && y < SHEET_H * 0.9 && o.s.crest;
        });
        const apart = tapable(inFrame).length;
        const height = (relief * unit * tall) / SHEET_H;
        const score = Math.min(6, inFrame.length) * 0.55 + Math.min(4, apart) * 0.5 + Math.min(0.9, up) * 2 + Math.min(4, Math.log1p(p.fame)) * 0.9 + Math.min(0.4, height) * 6
          + Math.min(3, Math.log1p(stand.fame)) * 0.3 + (stand.kind === 'viewpoint' ? 0.7 : 0) - fov / 100 + rnd() * 0.5;
        if (!best || score > best.score) best = { stand, target, frame, inFrame, score, up };
      }
      if (best) plans.push(best);
    }
  }
  log(`${region.id}: ${peaks.length} peaks (${peaks.filter((p) => p.fair).length} fair to ask), ${stands.length} places to stand, ${Math.round((100 * sureShare) / Math.max(1, stands.length))}% of the horizon certain, ${plans.length} possible views`);

  // Best first, but each peak and each lookout only gets a small share.
  const made: Made[] = [], asked = new Map<string, number>(), stood = new Map<string, number>(), failed = new Set<Plan>();
  while (made.length < want) {
    let best: Plan | null = null, bs = -Infinity;
    for (const p of plans) {
      if (failed.has(p)) continue;
      const a = asked.get(p.target.p.name) ?? 0, b = stood.get(p.stand.name) ?? 0;
      if (a >= 2 || b >= 2) continue;
      const v = p.score - a * 2.2 - b * 1.6;
      if (v > bs) { bs = v; best = p; }
    }
    if (!best) break;
    failed.add(best);
    const m = make(region, g, peaks, best);
    if (typeof m === 'string') { log(`  left out ${best.target.p.name} from ${best.stand.name}: ${m}`); continue; }
    asked.set(best.target.p.name, (asked.get(best.target.p.name) ?? 0) + 1);
    stood.set(best.stand.name, (stood.get(best.stand.name) ?? 0) + 1);
    made.push(m);
  }
  return made;
}

const askable = (o: Seen) => o.p.fair && o.s.clear >= CLEAR && o.s.crest && o.s.d >= NEAREST;
/** The most summits that stand far enough apart to be tapped, left to right. */
function tapable(list: Seen[]): Seen[] {
  const out: Seen[] = [];
  for (const o of list.filter(askable).sort((a, b) => b.s.el - a.s.el)) if (out.every((q) => Math.abs(turn(q.s.az, o.s.az)) >= TAP_APART)) out.push(o);
  return out;
}

function make(region: Region, g: GridGround, peaks: Known[], plan: Plan): Made | string {
  const { stand, target, frame } = plan, id = `${region.id}-${slug(stand.name)}-${slug(target.p.name)}`, rnd = random(seedOf(id));
  const from: [number, number] = [stand.eye.lon, stand.eye.lat];

  const art = sketch(g, stand.eye, frame, seedOf(id), plan.inFrame.map((o) => o.s));
  // A summit that did not come out on a drawn line is not marked, named or offered for tapping.
  const inFrame = plan.inFrame.filter((o) => offLine(art, toSheet(frame, o.s.az, o.s.el), o.s.d / 1000) < 5);
  if (!inFrame.includes(target)) return 'its summit is not on a line of the drawing';

  // The other three names: some that are in the view, the rest near it. All lie on clearly
  // different bearings from the answer, so the map settles it.
  const where = (p: Known) => ({ p, d: distance(from, [p.lon, p.lat]), az: bearing(from, [p.lon, p.lat]) });
  const others = peaks.filter((p) => p.fair && p !== target.p && p.name !== stand.name).map(where)
    .filter((o) => Math.abs(turn(target.s.az, o.az)) >= APART && Math.abs(turn(frame.bearing, o.az)) < frame.fov / 2 + 22 && o.d > 500 && o.d < Math.max(9000, target.s.d * 1.8));
  const shown = new Set(inFrame.filter(askable).map((o) => o.p));
  const inside = shuffled(others.filter((o) => shown.has(o.p)), rnd), near = shuffled(others.filter((o) => !shown.has(o.p)), rnd).sort((a, b) => Math.sign(b.p.fame - a.p.fame) * (rnd() < 0.7 ? 1 : 0));
  const three = [...inside.slice(0, 2), ...near, ...inside.slice(2)].slice(0, 3).map((o) => o.p);
  if (three.length < 3) return 'fewer than four names to offer';

  let tap = tapable(inFrame).filter((o) => o === target || Math.abs(turn(target.s.az, o.s.az)) >= TAP_APART);
  if (!tap.includes(target)) tap.push(target);
  tap = [target, ...shuffled(tap.filter((o) => o !== target), rnd).slice(0, 3)].sort((a, b) => turn(frame.bearing, a.s.az) - turn(frame.bearing, b.s.az));

  const list: Known[] = [], add = (p: Known) => { if (!list.includes(p)) list.push(p); return list.indexOf(p); };
  const answer = add(target.p), choices = shuffled([target.p, ...three], rnd).map(add), find = tap.length >= 3 ? tap.map((o) => add(o.p)) : undefined;
  inFrame.forEach((o) => add(o.p));
  const at = new Map(inFrame.map((o) => [o.p, toSheet(frame, o.s.az, o.s.el)]));
  const out: Peak[] = list.map((p) => {
    const { d, az } = where(p), xy = at.get(p);
    return { name: p.name, ele: p.ele, lon: +p.lon.toFixed(5), lat: +p.lat.toFixed(5), km: +(d / 1000).toFixed(2), bearing: +az.toFixed(1), ...(xy ? { at: [Math.round(xy[0]), Math.round(xy[1])] as [number, number] } : {}) };
  });
  const view: View = {
    id, region: region.id, from: { name: stand.name, kind: stand.kind, lon: +stand.lon.toFixed(5), lat: +stand.lat.toFixed(5), ele: Math.round(stand.ground) },
    bearing: frame.bearing, fov: frame.fov, tall: frame.tall, peaks: out, answer, choices, ...(find ? { find } : {}),
    ...art, map: mapOf(g, from, [...new Set([...choices, ...(find ?? [])])].map((i) => list[i]))
  };
  const wrong = audit(view);
  if (wrong.length) return wrong[0];
  return { view, hard: -0.9 * Math.min(4, Math.log1p(target.p.fame)) - Math.min(1, plan.up) - 0.3 * Math.min(3, Math.log1p(stand.fame)) + Math.log(target.s.d / 3000) * 0.25 };
}

/** A square of ground round the viewpoint and the peaks named, small enough to send. */
function mapOf(g: GridGround, from: [number, number], peaks: Known[]): View['map'] {
  const n = 72, xs = [pxX(from[0]), ...peaks.map((p) => pxX(p.lon))], ys = [pxY(from[1]), ...peaks.map((p) => pxY(p.lat))];
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const half = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 90) * 0.66;
  const h: number[] = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) h.push(g.height(lonOf(cx - half + (2 * half * i) / (n - 1)), latOf(cy - half + (2 * half * j) / (n - 1))));
  const unit = Math.max(1, Math.ceil(Math.max(...h.map((v) => (v === v ? v : 0))) / 250));
  // 255 is ground outside the region, whose height is not known: the map leaves it blank.
  const z = Buffer.from(h.map((v) => (v !== v ? 255 : v <= 0.5 ? 0 : Math.max(1, Math.round(v / unit))))).toString('base64');
  const r = (v: number) => +v.toFixed(5);
  return { west: r(lonOf(cx - half)), south: r(latOf(cy + half)), east: r(lonOf(cx + half)), north: r(latOf(cy - half)), n, unit, z };
}

/** The shortest way, in sheet units, from a point to a drawn ridge. */
export function offLine(view: Pick<View, 'ridges'>, [x, y]: [number, number], km?: number): number {
  let best = Infinity;
  for (const r of view.ridges) {
    if (km !== undefined && Math.abs(Math.log(r.km / km)) > 0.5) continue;
    let a = r.p[0], b = r.p[1];
    for (let k = 2; k < r.p.length; k += 2) {
      const c = a + r.p[k], d = b + r.p[k + 1], dx = c - a, dy = d - b, l = dx * dx + dy * dy || 1;
      const t = Math.min(1, Math.max(0, ((x - a) * dx + (y - b) * dy) / l));
      best = Math.min(best, Math.hypot(a + dx * t - x, b + dy * t - y)); a = c; b = d;
    }
  }
  return best;
}
/** Everything about a finished view that can be checked from its own numbers. Empty means it is sound. */
export function audit(v: View): string[] {
  const bad: string[] = [], say = (ok: boolean, what: string) => { if (!ok) bad.push(what); };
  const a = v.peaks[v.answer];
  say(!!a?.at, 'the answer is not on the drawing');
  if (a?.at) {
    say(offLine(v, a.at, a.km) < 6, `the mark is ${offLine(v, a.at, a.km).toFixed(0)} units off a ridge at its distance`);
    say(a.at[0] > 100 && a.at[0] < SHEET_W - 100 && a.at[1] > 250 && a.at[1] < SHEET_H * 0.9, 'the mark is too near the edge');
  }
  say(v.choices.length === 4 && new Set(v.choices.map((i) => v.peaks[i]?.name)).size === 4, 'there are not four different names');
  say(v.choices.includes(v.answer), 'the answer is not among the names');
  for (const i of v.choices) if (i !== v.answer) say(Math.abs(turn(v.peaks[i].bearing, a.bearing)) >= APART - 0.1, `${v.peaks[i].name} lies the same way as the answer`);
  if (v.find) {
    say(v.find.includes(v.answer) && v.find.length >= 3 && v.find.length <= 4, 'the summits to tap are wrong');
    const xs = v.find.map((i) => v.peaks[i].at?.[0] ?? NaN);
    for (let i = 1; i < xs.length; i++) say(xs[i] - xs[i - 1] > (SHEET_W / v.fov) * (TAP_APART - 0.1), 'the summits to tap are too close together');
    for (const i of v.find) say(!!v.peaks[i].at && offLine(v, v.peaks[i].at!, v.peaks[i].km) < 6, `${v.peaks[i].name} is off its ridge`);
  }
  for (const p of v.peaks) if (p.at) {
    const x = SHEET_W / 2 + turn(v.bearing, p.bearing) * across({ fov: v.fov } as Frame);
    say(Math.abs(x - p.at[0]) < 6, `${p.name} is drawn on the wrong bearing`);
  }
  say(v.ridges.length > 2, 'there is hardly anything to draw');
  return bad;
}
