import { describe, expect, it } from 'vitest';
import type { TrackPoint } from '../track/track';
import { groundBetween } from '../map/trip-progress';
import { walkS } from '../map/walking-time';
import { totalDistanceM, type Point3 } from '../map/profile';
import { finishEstimator, type FinishWalk } from './finish';
import { turnaroundLine } from './turnaround';
import { crumbAt } from './pace';
import { syntheticWalk } from './fixtures/synthetic-walk';
import type { HikePlan } from './plan';
import { stepProgress, type HikeProgress } from './progress';

const MIN = 60_000;
const planOf = (coords: Point3[], over: Partial<HikePlan> = {}): HikePlan =>
  ({ source: 'route', routeIds: [], label: 'Walk', shape: 'one-way', coords, regionId: 'x', ...over });

const textOf = (f: { text: string } | null) => f?.text ?? null;
type Step = { lon: number; lat: number; at: number };
/** Every estimate made on the way, a minute apart, as the strip asks for them. */
function follow(plan: HikePlan, fixes: Step[], id = 'h') {
  const estimator = finishEstimator();
  const said: { at: number; text: string | null; walk: FinishWalk }[] = [];
  let progress: HikeProgress | null = null;
  let crumbs: TrackPoint[] = [];
  let next = fixes[0].at;
  for (const f of fixes) {
    const fix = { ...f, accuracy: 6 };
    progress = stepProgress(progress, fix, plan, f.at);
    crumbs = crumbAt(crumbs, fix, progress, plan);
    if (f.at < next) continue;
    next += MIN;
    const walk = { hikeId: id, plan, progress, crumbs };
    said.push({ at: f.at, text: textOf(estimator.at(walk, f.at)), walk });
  }
  return said;
}

/** The time of day said, in ms, nearest to `near`. */
function timeOf(text: string, near: number): number {
  const [, h, m] = /^Finish about (\d\d):(\d\d)$/.exec(text)!;
  const d = new Date(near);
  d.setHours(Number(h), Number(m), 0, 0);
  // The day changes on the way in some zones: the one nearest.
  return d.getTime() + Math.round((near - d.getTime()) / 86_400_000) * 86_400_000;
}

/** North on the flat unless told: a fix every 10 s, a speed in m/s for so many minutes each. */
function legs(parts: { min: number; ms: number }[], start = Date.UTC(2026, 11, 28, 5, 0)): Step[] {
  const out: Step[] = [];
  let [m, at] = [0, start];
  for (const p of parts) for (let k = 0; k < p.min * 6; k++) {
    out.push({ lon: 19.3, lat: -33.5 + m / 111_195, at });
    m += p.ms * 10;
    at += 10_000;
  }
  return out;
}
const north = (metres: number, climb = 0): Point3[] =>
  Array.from({ length: 101 }, (_, i) => [19.3, -33.5 + (i * metres) / 100 / 111_195, 200 + (i * climb) / 100]);

describe('when the walk will finish', () => {
  const w = syntheticWalk();
  const fixes = w.segments.flat().filter((_, i) => i % 5 === 0).map((p) => ({ lon: p[0], lat: p[1], at: p[3]! }));
  const said = follow(planOf(w.path), fixes);

  it('is not said until the walk has shown a pace', () => {
    const first = said.findIndex((s) => s.text !== null);
    expect(first).toBeGreaterThanOrEqual(15);
    expect(first).toBeLessThan(25);
    expect(said[0].text).toBeNull();
  });

  it('a walk back for a dropped cap is not the way home', () => {
    // 6 km out and back. At 3 km, at 13:00, 210 m back for the cap and on again.
    const plan = planOf(north(6000), { shape: 'out-and-back' });
    const steps = legs([{ min: 50, ms: 1 }, { min: 3.5, ms: -1 }, { min: 53.5, ms: 1 }, { min: 100, ms: -1 }], Date.UTC(2026, 11, 28, 10, 10));
    const said = follow(plan, steps);
    const [start, end] = [steps[0].at, steps[steps.length - 1].at];
    for (const s of said) {
      const min = (s.at - start) / MIN;
      if (min > 20 && s.text) expect(Math.abs(timeOf(s.text, start) - end) / MIN, `${min} min: ${s.text}`).toBeLessThan(12);
      const line = turnaroundLine({ plan, progress: s.walk.progress!, now: new Date(s.at), pace: 1, at: [19.3, -33.5], startedAt: start });
      if (min < 105) expect(line?.text, `${min} min`).toMatch(/^Turn back /);
    }
    // On past 3 km again, and on the way back, it is said.
    for (const min of [40, 62, 90, 130]) expect(said.find((s) => (s.at - start) / MIN >= min)!.text, `${min} min`).not.toBeNull();
  });

  it('is said again once a hiker who turned early is clearly on the way back', () => {
    const steps = legs([{ min: 50, ms: 1 }, { min: 45, ms: -1 }]);
    const said = follow(planOf(north(6000), { shape: 'out-and-back' }), steps);
    expect(said[53].text).toBeNull();
    const s = said[65];
    expect(Math.abs(timeOf(s.text!, s.at) - (steps[0].at + 100 * MIN)) / MIN).toBeLessThan(8);
    expect(turnaroundLine({ plan: s.walk.plan, progress: s.walk.progress!, now: new Date(s.at), pace: 1, at: [19.3, -33.5] })).toBeNull();
  });

  it.each([1, 2, 3, 4])('is near the truth by the middle of a walk far quicker than the app allows for (walk %i)', (seed) => {
    const w = syntheticWalk({ seed });
    const said = follow(planOf(w.path), w.segments.flat().filter((_, i) => i % 5 === 0).map((p) => ({ lon: p[0], lat: p[1], at: p[3]! })));
    const { climbM, descentM, distanceM } = groundBetween(w.path, 0, Infinity);
    // The hiker in this walk takes about 0.4 of the time the app allows.
    expect(w.truth.movingS / walkS({ climbM, descentM, distanceM }, null)).toBeLessThan(0.42);
    const whole = w.finishedAt - w.startedAt;
    for (const s of said.filter((s) => s.at > w.startedAt + whole / 2 && s.text)) {
      expect(Math.abs(timeOf(s.text!, w.startedAt) - w.finishedAt) / whole).toBeLessThan(0.15);
    }
    expect(said.filter((s) => s.at > w.startedAt + whole / 2 && s.text).length).toBeGreaterThan(60);
  });

  it('is said to the five minutes, and seldom jumps from one minute to the next', () => {
    const times = said.flatMap((s) => (s.text ? [{ at: s.at, t: timeOf(s.text, w.startedAt) }] : []));
    expect(times.every(({ t }) => t % (5 * MIN) === 0)).toBe(true);
    // Not across the quarter of an hour the recorder was paused: nothing was asked then.
    const jumps = times.slice(1).flatMap(({ at, t }, i) => (at - times[i].at < 2 * MIN ? [Math.abs(t - times[i].t) / MIN] : []));
    expect(Math.max(...jumps)).toBeLessThanOrEqual(10);
    expect(jumps.filter((j) => j > 0).length).toBeLessThan(25);
  });

  it('moves on by about the length of a long stop, not wildly', () => {
    const walk = [{ min: 60, ms: 1.2 }, { min: 45, ms: 0 }, { min: 30, ms: 1.2 }];
    const all = follow(planOf(north(9000)), legs(walk));
    const start = all[0].at;
    const about = (min: number) => timeOf(all[min].text!, start);
    // 125 minutes of walking in all, and the stop.
    const truth = start + (125 + 45) * MIN;
    expect(about(130) - about(58)).toBeGreaterThan(30 * MIN);
    expect(about(130) - about(58)).toBeLessThan(70 * MIN);
    expect(Math.abs(about(130) - truth)).toBeLessThan(25 * MIN);
  });

  it('allows for the rests of a party that rests a lot', () => {
    // 15 minutes for every 20 walked: the time to the end is in the same share.
    const walk = Array.from({ length: 8 }, () => [{ min: 20, ms: 1 }, { min: 15, ms: 0 }]).flat();
    const all = follow(planOf(north(9600)), legs(walk));
    const start = all[0].at;
    const truth = start + (8 * 35 - 15) * MIN;
    for (const min of [140, 175, 210]) expect(Math.abs(timeOf(all[min].text!, start) - truth)).toBeLessThan(27 * MIN);
  });

  it('a detour off the route is time spent, not a slower pace', () => {
    // 60 minutes along it, 45 off to the side and back, 5 along, and an hour more to go.
    const on = legs([{ min: 60, ms: 1 }]);
    const [last, start] = [on.at(-1)!, on[0].at];
    const side = Array.from({ length: 270 }, (_, k): Step => ({
      lon: 19.3 + (Math.min(k, 269 - k) * 10) / 92_700, lat: last.lat, at: last.at + (k + 1) * 10_000
    }));
    const after = Array.from({ length: 60 }, (_, k): Step => ({
      lon: 19.3, lat: last.lat + ((k + 1) * 10) / 111_195, at: side.at(-1)!.at + (k + 1) * 10_000
    }));
    const all = follow(planOf(north(7200)), [...on, ...side, ...after]);
    expect(all[80].text).toBeNull();
    expect(Math.abs(timeOf(all.at(-1)!.text!, start) - (start + 165 * MIN))).toBeLessThan(10 * MIN);
  });

  it('is not said of a one-way line walked against its drawing: where that ends is not known', () => {
    const down = (from: number) => legs([{ min: 50, ms: 1 }]).map((s, k) => ({ ...s, lat: -33.5 + (from - k * 10) / 111_195 }));
    for (const from of [4000, 6000]) expect(follow(planOf(north(6000)), down(from)).every((s) => s.text === null)).toBe(true);
    // Nor of one turned back on.
    const there = legs([{ min: 40, ms: 1 }]);
    const back = there.map((s, k) => ({ ...there[there.length - 1 - k], at: there.at(-1)!.at + (k + 1) * 10_000 }));
    const all = follow(planOf(north(6000)), [...there, ...back]);
    expect(all[38].text).not.toBeNull();
    expect(all[45].text).toBeNull();
  });

  it('an app updated on the way learns again from there, ground and time alike', () => {
    const fixes = legs([{ min: 100, ms: 1 }]);
    const all = follow(planOf(north(9000)), fixes);
    const { walk, at } = all[95];
    // The points an older build kept say nothing of where on the line they were.
    const crumbs = walk.crumbs.map((c) => (c.at < fixes[60 * 6].at ? { lon: c.lon, lat: c.lat, at: c.at, accuracy: c.accuracy } : c));
    const text = textOf(finishEstimator().at({ ...walk, crumbs }, at));
    expect(Math.abs(timeOf(text!, fixes[0].at) - (fixes[0].at + 150 * MIN))).toBeLessThan(8 * MIN);
  });

  it('a slow, steep climb is not taken for a stop', () => {
    // 0.18 m/s over the ground, 630 m up an hour: nothing in it is standing still.
    const all = follow(planOf(north(1296, 1260)), legs([{ min: 60, ms: 0.18 }]));
    const start = all[0].at;
    expect(Math.abs(timeOf(all[59].text!, start) - (start + 120 * MIN))).toBeLessThan(15 * MIN);
  });

  it('counts the way back of an out and back', () => {
    const all = follow(planOf(north(4000), { shape: 'out-and-back' }), legs([{ min: 40, ms: 1 }]));
    const start = all[0].at;
    expect(Math.abs(timeOf(all[39].text!, start) - (start + (8000 / 60) * MIN))).toBeLessThan(10 * MIN);
  });

  it('is not said off the route, nor on a free walk, nor before the start, nor at the end', () => {
    const last = said.filter((s) => s.text).at(-40)!;
    const say = (walk: FinishWalk) => textOf(finishEstimator().at(walk, last.at));
    expect(say(last.walk)).toMatch(/^Finish about \d\d:\d\d$/);
    expect(say({ ...last.walk, progress: { ...last.walk.progress!, off: true } })).toBeNull();
    expect(say({ ...last.walk, plan: planOf([], { source: 'free' }), progress: { ...last.walk.progress!, phase: 'free' } })).toBeNull();
    expect(say({ ...last.walk, progress: { ...last.walk.progress!, phase: 'to-start', joinedAtM: null } })).toBeNull();
    const end = totalDistanceM(w.path);
    expect(say({ ...last.walk, progress: { ...last.walk.progress!, alongM: end, leftM: 0 } })).toBeNull();
    expect(say({ ...last.walk, progress: null })).toBeNull();
    // Off it, the one it had goes at once.
    const e = finishEstimator();
    expect(e.at(last.walk, last.at)).not.toBeNull();
    expect(e.at({ ...last.walk, progress: { ...last.walk.progress!, off: true } }, last.at + 1000)).toBeNull();
  });
});
