import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cautiousS, SPREAD, typicalS } from '../../src/lib/map/walking-time';
import { days, STATED, type StatedTime } from './calibrate';
import { quantile } from './score';

const rows: StatedTime[] = JSON.parse(readFileSync(STATED, 'utf8'));
type Time = typeof typicalS;
const ratios = (of: StatedTime[], time: Time) =>
  of.map((r) => r.legs.reduce((s, g) => s + time(g, r.rough), 0) / 3600 / r.hours);
const middle = (of: StatedTime[], time: Time = typicalS) => quantile(ratios(of, time), 0.5);

const up = rows.filter((r) => r.leg === 'up');
const whole = rows.filter((r) => r.leg === 'once' || r.leg === 'round');
const day = days(rows, (r) => r.route);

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
  it('is said as the range the middle half of whole days fall in', () => {
    const over = ratios(day, typicalS).map((r) => 1 / r);
    expect(Math.abs(quantile(over, 0.25) - SPREAD[0])).toBeLessThan(0.03);
    expect(Math.abs(quantile(over, 0.75) - SPREAD[1])).toBeLessThan(0.03);
  });
  it('and the cautious time is enough for nine whole days in ten', () => {
    expect(ratios(day, cautiousS).filter((r) => r < 1).length / day.length).toBeLessThan(0.1);
  });
});
