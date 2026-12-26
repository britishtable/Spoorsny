import { describe, expect, it } from 'vitest';
import { SUNSET_MARGIN_MIN, turnaroundLine } from './turnaround';
import { hhmm, sunset } from '../map/sun';
import { cautiousS, walkS, type Ground } from '../map/walking-time';
import type { Point3 } from '../map/profile';
import type { HikePlan } from './plan';
import type { HikeProgress } from './progress';

const AT: [number, number] = [18.42, -33.96];
const NOON = new Date(2026, 11, 22, 12, 0);
const SET = sunset(NOON, AT[1], AT[0])!;
const plusMin = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);

/** North from AT, a point every 500 m: down 300 m in the first 2 km, then level to 3 km. */
const LINE: Point3[] = [600, 525, 450, 375, 300, 300, 300].map((ele, i) => [
  AT[0],
  AT[1] + (i * 500) / 111_195,
  ele
]);

const plan = (shape: HikePlan['shape'], source: HikePlan['source'] = 'route'): HikePlan => ({
  source,
  routeIds: [],
  label: 'Test',
  shape,
  coords: source === 'free' ? [] : LINE,
  regionId: 'table-mountain'
});

const progress = (over: Partial<HikeProgress>): HikeProgress => ({
  phase: 'out',
  doneM: 2000,
  leftM: 1000,
  leftLabel: null,
  alongM: 2000,
  furthestM: 2000,
  joinedAtM: 0,
  offM: 0,
  off: false,
  toStart: null,
  toRoute: null,
  turnedNow: false,
  status: null,
  fallCount: 0,
  ...over
});

const line = (p: HikePlan, pr: HikeProgress, now: Date, pace = 1) =>
  turnaroundLine({ plan: p, progress: pr, now, pace, at: AT });

const ground = (distanceM: number, climbM = 0, descentM = 0): Ground => ({ distanceM, climbM, descentM });

/** The way back from the far end, 3 km and 300 m of climb, on ground of no known grade. */
const BACK_S = cautiousS(ground(3000, 300, 0), null);
/** The latest to leave the far end. */
const BY = plusMin(SET, -SUNSET_MARGIN_MIN - BACK_S / 60);
const TOO_FAR = 'even short of the turnaround';

describe('turnaroundLine, out and back', () => {
  const out = plan('out-and-back');
  const start = progress({ phase: 'to-start', doneM: 0, leftM: null, alongM: null, joinedAtM: null });
  const at = (alongM: number) => progress({ doneM: alongM, alongM, furthestM: alongM, leftM: 3000 - alongM });
  /** The time in "Turn back by 15:10", as minutes of the day. */
  const minutes = (l: ReturnType<typeof line>) => {
    const [, h, m] = /^Turn back by (\d\d):(\d\d)/.exec(l!.text)!;
    return Number(h) * 60 + Number(m);
  };

  it('before the first step, allows for the whole way back from the far end', () => {
    expect(line(out, start, NOON)).toEqual({ text: `Turn back by ${hhmm(BY)}`, tone: 'normal' });
  });
  it('says the same all the way out', () => {
    for (const m of [0, 500, 2000, 2900]) expect(line(out, at(m), NOON)?.text).toBe(`Turn back by ${hhmm(BY)}`);
  });
  it('counts the way back to the start of the line after joining it part way', () => {
    const joined = progress({ joinedAtM: 1000, doneM: 1000, alongM: 2000 });
    expect(line(out, joined, NOON)?.text).toBe(`Turn back by ${hhmm(BY)}`);
  });
  it('says plainly when the far end is too far to come back from', () => {
    // Even at Naismith's pace the far end is out of reach.
    const late = line(out, start, plusMin(SET, -SUNSET_MARGIN_MIN - 90))!;
    expect(late.text).toMatch(new RegExp(`^Turn back by \\d\\d:\\d\\d, ${TOO_FAR}$`));
    // Turning then leaves time for the way back from as far as a quick hiker could have come.
    const [start0, by] = [plusMin(SET, -SUNSET_MARGIN_MIN - 90), minutes(late)];
    const outMin = by - (start0.getHours() * 60 + start0.getMinutes());
    expect(outMin).toBeGreaterThan(10);
    expect(outMin).toBeLessThan(35);
  });
  it('warns that the far end may be too far when only a quick hiker could reach it', () => {
    const now = plusMin(BY, -45);
    expect(line(out, start, now)?.text).toBe(`Turn back by ${hhmm(BY)}, ${TOO_FAR}`);
  });
  it('never moves earlier as the hiker walks on at a steady pace', () => {
    const now = plusMin(SET, -SUNSET_MARGIN_MIN - 100);
    let before = 0;
    // 2 km an hour: slower than anyone quick.
    for (let m = 0; m <= 1000; m += 250) {
      const by = minutes(line(out, at(m), plusMin(now, (m / 2000) * 60)));
      expect(by).toBeGreaterThanOrEqual(before);
      before = by;
    }
  });
  it('is earlier for a slow hiker, and no later for a quick one', () => {
    const slow = plusMin(SET, -SUNSET_MARGIN_MIN - walkS(ground(3000, 300), null, 2.2) / 60);
    expect(slow < BY).toBe(true);
    expect(line(out, at(0), NOON, 2.2)?.text).toContain(`Turn back by ${hhmm(slow)}`);
    expect(line(out, at(0), NOON, 0.6)?.text).toBe(`Turn back by ${hhmm(BY)}`);
  });
  it('is earlier on rougher ground', () => {
    const rough = plusMin(SET, -SUNSET_MARGIN_MIN - cautiousS(ground(3000, 300, 0), 5) / 60);
    expect(line({ ...out, rough: 5 }, at(0), NOON)?.text).toContain(`Turn back by ${hhmm(rough)}`);
    expect(rough < BY).toBe(true);
  });
  it('warns from 30 minutes before', () => {
    expect(line(out, at(2900), plusMin(BY, -31))?.tone).toBe('normal');
    expect(line(out, at(2900), plusMin(BY, -30))).toEqual({ text: `Turn back by ${hhmm(BY)}`, tone: 'warn' });
  });
  it('never gives a time in the past', () => {
    expect(line(out, at(2900), plusMin(BY, 10))).toEqual({
      text: 'Turn back now to be down before dark',
      tone: 'warn'
    });
  });
  it('says when the hiker is back, once turned', () => {
    const back = progress({ phase: 'back', doneM: 2000, leftM: 2000, alongM: 2000 });
    // 2 km and the 300 m back up to the start.
    const eta = new Date(NOON.getTime() + cautiousS(ground(2000, 300, 0), null) * 1000);
    expect(line(out, back, NOON)).toEqual({
      text: `Back at the start about ${hhmm(eta)} · sunset ${hhmm(SET)}`,
      tone: 'normal'
    });
  });
});

describe('turnaroundLine, loop and one way', () => {
  // 1 km of level ground left.
  const leftS = cautiousS(ground(1000, 0, 0), null);
  const eta = (now: Date) => new Date(now.getTime() + leftS * 1000);
  it.each(['loop', 'one-way'] as const)('says when a %s finishes', (shape) => {
    expect(line(plan(shape), progress({}), NOON)).toEqual({
      text: `End of the route about ${hhmm(eta(NOON))} · sunset ${hhmm(SET)}`,
      tone: 'normal'
    });
  });
  it('is no sooner for a quick hiker', () => {
    expect(line(plan('loop'), progress({}), NOON, 0.6)).toEqual(line(plan('loop'), progress({}), NOON));
  });
  it('warns when the finish is inside the margin before sunset', () => {
    const last = -SUNSET_MARGIN_MIN - leftS / 60;
    expect(line(plan('loop'), progress({}), plusMin(SET, last - 1))?.tone).toBe('normal');
    expect(line(plan('loop'), progress({}), plusMin(SET, last + 1))?.tone).toBe('warn');
  });
  it('leaves the sunset out once it has passed', () => {
    const now = plusMin(SET, 5);
    expect(line(plan('loop'), progress({}), now)).toEqual({
      text: `End of the route about ${hhmm(eta(now))}`,
      tone: 'warn'
    });
  });
  it('takes the whole line before the start, its way down too', () => {
    const before = progress({ phase: 'to-start', doneM: 0, leftM: null, alongM: null, joinedAtM: null });
    const got = line(plan('one-way'), before, NOON)!;
    const whole = new Date(NOON.getTime() + cautiousS(ground(3000, 0, 300), null) * 1000);
    expect(got.text).toBe(`End of the route about ${hhmm(whole)} · sunset ${hhmm(SET)}`);
  });
});

describe('turnaroundLine, on a loop just joined', () => {
  it('counts the whole loop until the way round is known', () => {
    const joined = progress({ alongM: 2000, leftM: null, netM: 0 });
    const whole = new Date(NOON.getTime() + cautiousS(ground(3000, 0, 300), null) * 1000);
    expect(line(plan('loop'), joined, NOON)?.text).toContain(`End of the route about ${hhmm(whole)}`);
  });
});

describe('turnaroundLine, nothing to say', () => {
  it('on a free walk with no start time, says nothing', () => {
    expect(line(plan(null, 'free'), progress({ phase: 'free' }), NOON)).toBeNull();
  });

  it('on a free walk, gives the turn back halfway from the start to dark, warning as it nears', () => {
    const free = (now: Date, startedAt: Date) =>
      turnaroundLine({ plan: plan(null, 'free'), progress: progress({ phase: 'free', alongM: null, leftM: null }), now, pace: 1, at: AT, startedAt: startedAt.getTime() });
    const downBy = plusMin(SET, -SUNSET_MARGIN_MIN);
    const start = plusMin(downBy, -240);
    const by = plusMin(start, 120);
    expect(free(plusMin(start, 10), start)).toEqual({ text: `Turn back by ${hhmm(by)}`, tone: 'normal' });
    expect(free(plusMin(by, -20), start)).toEqual({ text: `Turn back by ${hhmm(by)}`, tone: 'warn' });
    expect(free(plusMin(by, 1), start)).toEqual({ text: 'Turn back now to be down before dark', tone: 'warn' });
    // Begun after the safe time, or past it into the night: nothing to time a turn by.
    expect(free(plusMin(downBy, 20), plusMin(downBy, 10))).toBeNull();
    expect(free(plusMin(SET, 600), start)).toEqual({ text: 'Turn back now to be down before dark', tone: 'warn' });
  });
  it('is null where the sun does not set', () => {
    expect(
      turnaroundLine({ plan: plan('loop'), progress: progress({}), now: NOON, pace: 1, at: [18, -80] })
    ).toBeNull();
  });
});
