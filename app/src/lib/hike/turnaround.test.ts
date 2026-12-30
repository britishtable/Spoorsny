import { describe, expect, it } from 'vitest';
import { SUNSET_MARGIN_MIN, turnaroundLine } from './turnaround';
import { hhmm, sunset } from '../map/sun';
import { cautiousS, walkS, type Ground } from '../map/walking-time';
import type { Point3 } from '../map/profile';
import type { HikePlan } from './plan';
import type { HikeProgress } from './progress';

const AT: [number, number] = [18.42, -33.96];
/** A time of day in South Africa, whatever zone the tests run in. */
const sast = (month: number, day: number, h: number, min = 0) => new Date(Date.UTC(2026, month - 1, day, h - 2, min));
const NOON = sast(12, 22, 12);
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

describe('turnaroundLine, out and back', () => {
  const out = plan('out-and-back');
  const start = progress({ phase: 'to-start', doneM: 0, leftM: null, alongM: null, joinedAtM: null });
  const at = (alongM: number) => progress({ doneM: alongM, alongM, furthestM: alongM, leftM: 3000 - alongM });
  /** The time in "Turn back by 15:10", as minutes of the day. */
  const minutes = (l: ReturnType<typeof line>) => {
    const [, h, m] = /^Turn back (?:before the end, )?by (\d\d):(\d\d)/.exec(l!.text)!;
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
    expect(late.text).toMatch(new RegExp(`^Turn back before the end, by \\d\\d:\\d\\d · sunset ${hhmm(SET)}$`));
    // Turning then leaves time for the way back from as far as a quick hiker could have come.
    const [start0, by] = [plusMin(SET, -SUNSET_MARGIN_MIN - 90), minutes(late)];
    const outMin = by - (start0.getHours() * 60 + start0.getMinutes());
    expect(outMin).toBeGreaterThan(10);
    expect(outMin).toBeLessThan(35);
  });
  it('warns that the far end may be too far when only a quick hiker could reach it', () => {
    const now = plusMin(BY, -45);
    expect(line(out, start, now)).toEqual({ text: `Turn back before the end, by ${hhmm(BY)} · sunset ${hhmm(SET)}`, short: `Turn back before the end, by ${hhmm(BY)}`, tone: 'warn' });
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
    expect(line(out, at(0), NOON, 2.2)?.text).toContain(`by ${hhmm(slow)}`);
    expect(line(out, at(0), NOON, 0.6)?.text).toBe(`Turn back by ${hhmm(BY)}`);
  });
  it('is earlier on rougher ground', () => {
    const rough = plusMin(SET, -SUNSET_MARGIN_MIN - cautiousS(ground(3000, 300, 0), 5) / 60);
    expect(line({ ...out, rough: 5 }, at(0), NOON)?.text).toContain(`by ${hhmm(rough)}`);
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
  it('once turned, says nothing while a slow walk back is down well before dark, then warns', () => {
    const back = progress({ phase: 'back', doneM: 2000, leftM: 2000, alongM: 2000, furthestM: 3000 });
    // 2 km and the 300 m back up to the start.
    const last = -SUNSET_MARGIN_MIN - cautiousS(ground(2000, 300, 0), null) / 60;
    expect(line(out, back, NOON)).toBeNull();
    expect(line(out, back, plusMin(SET, last - 1))).toBeNull();
    expect(line(out, back, plusMin(SET, last + 1))).toEqual(DARK);
  });
});

/** What is said of a walk that could end in the dark: a caution, with no time it will finish. */
const DARK = { text: `At a slow pace this could run into dark · sunset ${hhmm(SET)}`, tone: 'warn' };

describe('turnaroundLine, loop and one way', () => {
  // 1 km of level ground left.
  const last = -SUNSET_MARGIN_MIN - cautiousS(ground(1000, 0, 0), null) / 60;
  it.each(['loop', 'one-way'] as const)('gives a %s no finish time, and warns when it could end inside the margin before sunset', (shape) => {
    expect(line(plan(shape), progress({}), NOON)).toBeNull();
    expect(line(plan(shape), progress({}), plusMin(SET, last - 1))).toBeNull();
    expect(line(plan(shape), progress({}), plusMin(SET, last + 1))).toEqual(DARK);
  });
  it('warns no later for a quick hiker', () => {
    expect(line(plan('loop'), progress({}), plusMin(SET, last + 1), 0.6)).toEqual(DARK);
  });
  it('says when the sun set once it has', () => {
    expect(line(plan('loop'), progress({}), plusMin(SET, 5))).toEqual({ text: `Sunset was at ${hhmm(SET)}`, tone: 'warn' });
  });
  /** The minutes from noon at which the warning starts with the whole line to walk. */
  const wholeLast = -SUNSET_MARGIN_MIN - cautiousS(ground(3000, 0, 300), null) / 60;
  it.each([
    ['before the start', progress({ phase: 'to-start', doneM: 0, leftM: null, alongM: null, joinedAtM: null }), 'one-way'],
    ['on a loop just joined, until the way round is known', progress({ alongM: 2000, leftM: null, netM: 0 }), 'loop']
  ] as const)('%s, allows for the whole line, its way down too', (_when, pr, shape) => {
    expect(line(plan(shape), pr, plusMin(SET, wholeLast - 1))).toBeNull();
    expect(line(plan(shape), pr, plusMin(SET, wholeLast + 1))).toEqual(DARK);
  });
  it('never says a morning walk of 8.3 km and 1,000 m ends at night', () => {
    const morning = sast(12, 28, 7);
    const coords = Array.from({ length: 84 }, (_, i): Point3 => [AT[0], AT[1] + (i * 100) / 111_195, 200 + (i * 1000) / 83]);
    const start = progress({ doneM: 0, alongM: 0, furthestM: 0, leftM: 8300 });
    expect(line({ ...plan('one-way'), coords }, start, morning)).toBeNull();
  });
});

describe('turnaroundLine, with the finish at the hiker\'s own pace', () => {
  const say = (shape: HikePlan['shape'], now: Date, finishAt: Date, pr = progress({})) =>
    turnaroundLine({ plan: plan(shape), progress: pr, now, pace: 1, at: AT, finishAt: finishAt.getTime() });
  it.each(['loop', 'one-way'] as const)('warns when a %s would end in the dark or close to it, whatever a cautious time says', (shape) => {
    expect(say(shape, NOON, plusMin(SET, -31))).toBeNull();
    expect(say(shape, NOON, plusMin(SET, -10))).toEqual({ text: `At your pace you'd finish close to dark · sunset ${hhmm(SET)}`, tone: 'warn' });
    expect(say(shape, NOON, plusMin(SET, 60))).toEqual({ text: `At your pace you'd finish after dark · sunset ${hhmm(SET)}`, tone: 'warn' });
  });
  it('keeps the cautious warning for a quick hiker', () => {
    expect(say('loop', plusMin(SET, -50), plusMin(SET, -45))).toEqual(DARK);
  });
  it('on the way out of an out and back, says so with the time to turn', () => {
    const got = say('out-and-back', NOON, plusMin(SET, 60))!;
    expect(got.tone).toBe('warn');
    const [, by] = /^Turn back by (\d\d:\d\d)/.exec(got.text)!;
    expect(got.text).toBe(`Turn back by ${by}. Going on to the end, you'd finish after dark · sunset ${hhmm(SET)}`);
    // Where there is no room for that, still that the end is too far.
    expect(got.short).toBe(`Turn back before the end, by ${by}`);
    expect(say('out-and-back', NOON, plusMin(SET, -120))!.tone).toBe('normal');
  });
  it('a party slow from midday in June is warned on every shape of walk', () => {
    const june = sast(6, 21, 12, 40);
    const set = sunset(june, AT[1], AT[0])!;
    for (const shape of ['one-way', 'loop', 'out-and-back', null] as const) {
      const got = say(shape, june, sast(6, 21, 19));
      expect(got).toMatchObject({ tone: 'warn', text: expect.stringContaining(`after dark · sunset ${hhmm(set)}`) });
    }
  });
});

describe('turnaroundLine, on a line walked against its drawing', () => {
  it('allows for the longer way, as where it ends is not known', () => {
    // Joined at the far end and 1 km back from it: 2 km and 300 m up to its start.
    const pr = progress({ alongM: 2000, furthestM: 3000, joinedAtM: 3000 });
    const last = -SUNSET_MARGIN_MIN - cautiousS(ground(2000, 300, 0), null) / 60;
    expect(line(plan('one-way'), pr, plusMin(SET, last - 1))).toBeNull();
    expect(line(plan('one-way'), pr, plusMin(SET, last + 1))).toEqual(DARK);
  });
});

describe('turnaroundLine, through the night', () => {
  const say = (now: Date, startedAt: Date) =>
    turnaroundLine({ plan: plan('one-way'), progress: progress({}), now, pace: 1, at: AT, startedAt: startedAt.getTime() });
  it('the warning stays after midnight, until it is light', () => {
    const late = { text: `Sunset was at ${hhmm(SET)}`, tone: 'warn' };
    expect(say(plusMin(NOON, 11.5 * 60), NOON)).toEqual(late);
    expect(say(plusMin(NOON, 13 * 60), NOON)).toEqual(late);
    expect(say(plusMin(NOON, 16 * 60), NOON)).toEqual(late);
    expect(say(plusMin(NOON, 20 * 60), NOON)).toBeNull();
  });
  it('but a walk begun before dawn is not told of the night before', () => {
    expect(say(plusMin(NOON, 16.5 * 60), plusMin(NOON, 16 * 60))).toBeNull();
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
