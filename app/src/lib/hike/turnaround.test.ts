import { describe, expect, it } from 'vitest';
import { climbBackM, SUNSET_MARGIN_MIN, turnaroundLine } from './turnaround';
import { hhmm, sunset } from '../map/sun';
import { naismithS } from '../map/trip-progress';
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

/** 2 km and 300 m of climb: 54 minutes back. */
const BY = plusMin(SET, -SUNSET_MARGIN_MIN - 54);

describe('climbBackM', () => {
  it('is the climb of the done stretch walked in reverse', () => {
    expect(climbBackM(LINE, 0, 2000)).toBe(300);
    expect(climbBackM(LINE, 1000, 2000)).toBe(150);
  });
  it('is nothing with nothing done', () => {
    expect(climbBackM(LINE, 1000, 1000)).toBe(0);
    expect(climbBackM(LINE, 1000, 500)).toBe(0);
  });
});

describe('turnaroundLine, out and back', () => {
  const out = plan('out-and-back');
  it('says when to turn', () => {
    expect(line(out, progress({}), NOON)).toEqual({ text: `Turn back by ${hhmm(BY)}`, tone: 'normal' });
  });
  it('counts the way back to the start of the line after joining it part way', () => {
    const joined = progress({ joinedAtM: 1000, doneM: 1000, alongM: 2000 });
    expect(line(out, joined, NOON)?.text).toBe(`Turn back by ${hhmm(BY)}`);
  });
  it('allows for the pace', () => {
    expect(line(out, progress({}), NOON, 2)?.text).toBe(`Turn back by ${hhmm(plusMin(BY, -54))}`);
  });
  it('warns from 30 minutes before', () => {
    expect(line(out, progress({}), plusMin(BY, -31))?.tone).toBe('normal');
    expect(line(out, progress({}), plusMin(BY, -30))).toEqual({
      text: `Turn back by ${hhmm(BY)}`,
      tone: 'warn'
    });
  });
  it('never gives a time in the past', () => {
    expect(line(out, progress({}), plusMin(BY, 10))).toEqual({
      text: 'Turn back now to be down before dark',
      tone: 'warn'
    });
  });
  it('counts nothing as done before the start', () => {
    const before = progress({ phase: 'to-start', doneM: 0, leftM: null, alongM: null, joinedAtM: null });
    expect(line(out, before, NOON)?.text).toBe(`Turn back by ${hhmm(plusMin(SET, -SUNSET_MARGIN_MIN))}`);
  });
  it('says when the hiker is back, once turned', () => {
    const back = progress({ phase: 'back', doneM: 2000, leftM: 2000, alongM: 2000 });
    // 2 km and the 300 m back up to the start.
    const eta = new Date(NOON.getTime() + naismithS(2000, 300) * 1000);
    expect(line(out, back, NOON)).toEqual({
      text: `Back at the start about ${hhmm(eta)} · sunset ${hhmm(SET)}`,
      tone: 'normal'
    });
  });
});

describe('turnaroundLine, loop and one way', () => {
  // 1 km of level ground left.
  const eta = (now: Date) => new Date(now.getTime() + naismithS(1000, 0) * 1000);
  it.each(['loop', 'one-way'] as const)('says when a %s finishes', (shape) => {
    expect(line(plan(shape), progress({}), NOON)).toEqual({
      text: `Finish about ${hhmm(eta(NOON))} · sunset ${hhmm(SET)}`,
      tone: 'normal'
    });
  });
  it('warns when the finish is inside the margin before sunset', () => {
    // 12 minutes to walk.
    expect(line(plan('loop'), progress({}), plusMin(SET, -43))?.tone).toBe('normal');
    expect(line(plan('loop'), progress({}), plusMin(SET, -41))?.tone).toBe('warn');
  });
  it('leaves the sunset out once it has passed', () => {
    const now = plusMin(SET, 5);
    expect(line(plan('loop'), progress({}), now)).toEqual({
      text: `Finish about ${hhmm(eta(now))}`,
      tone: 'warn'
    });
  });
  it('takes the whole line before the start', () => {
    const before = progress({ phase: 'to-start', doneM: 0, leftM: null, alongM: null, joinedAtM: null });
    const got = line(plan('one-way'), before, NOON)!;
    const whole = new Date(NOON.getTime() + naismithS(3000, 0) * 1000);
    expect(got.text).toBe(`Finish about ${hhmm(whole)} · sunset ${hhmm(SET)}`);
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
