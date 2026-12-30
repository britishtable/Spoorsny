import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cautiousS, typicalS } from '../../src/lib/map/walking-time';
import { days, linesPrint, STATED, type StatedFile, type StatedTime } from './calibrate';
import { quantile } from './score';

const file: StatedFile = JSON.parse(readFileSync(STATED, 'utf8'));
const rows = file.times;
type Time = typeof typicalS;
const ratios = (of: StatedTime[], time: Time) =>
  of.map((r) => r.legs.reduce((s, g) => s + time(g, r.rough), 0) / 3600 / r.hours);
const middle = (of: StatedTime[], time: Time = typicalS) => quantile(ratios(of, time), 0.5);

const up = rows.filter((r) => r.leg === 'up');
const whole = rows.filter((r) => r.leg === 'once' || r.leg === 'round');
const day = days(rows, (r) => r.route);

it('is held to the ground as the lines are drawn now', () => {
  expect(linesPrint(rows.map((r) => r.route)), `The lines of some of these routes have changed since their ground was measured. ${file.refresh}`).toBe(file.lines);
});

describe('the typical time against the times published for South African routes', () => {
  it('has every one of them, and the days they make', () => {
    expect([rows.length, up.length, whole.length, day.length]).toEqual([118, 51, 26, 67]);
  });
  it('is as often too long as too short: up, whole walks, and whole days', () => {
    for (const of of [up, whole, day, rows.filter((r) => r.exact)]) {
      expect(middle(of)).toBeGreaterThan(0.9);
      expect(middle(of)).toBeLessThan(1.1);
    }
  });
  it('is no further out on scrambles than on paths', () => {
    for (const of of [day.filter((r) => (r.rough ?? 2) >= 3), day.filter((r) => (r.rough ?? 2) < 3)]) {
      expect(of.length).toBeGreaterThan(15);
      expect(middle(of)).toBeGreaterThan(0.85);
      expect(middle(of)).toBeLessThan(1.15);
    }
  });
  it('is between 0.7 and 1.25 times the stated time for eight whole days in ten', () => {
    expect(quantile(ratios(day, typicalS), 0.1)).toBeCloseTo(0.71, 1);
    expect(quantile(ratios(day, typicalS), 0.9)).toBeCloseTo(1.25, 1);
  });
  it('is within about a third of the stated time for half of whole days', () => {
    const over = ratios(day, typicalS).map((r) => 1 / r);
    expect(quantile(over, 0.25)).toBeGreaterThan(0.85);
    expect(quantile(over, 0.75)).toBeLessThan(1.33);
  });
  it('and the cautious time is enough for nine whole days in ten', () => {
    expect(ratios(day, cautiousS).filter((r) => r < 1).length / day.length).toBeLessThan(0.1);
  });
});
