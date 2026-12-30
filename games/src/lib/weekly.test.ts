import { describe, it, expect } from 'vitest';
import { weekNumber, daysToNextWeek, weeklyHoles, WEEKLY_HOLES } from './weekly';
import data from '../content/holes.json';
import type { Content, Hole } from '../content/types';

const content = data as unknown as Content;
const tutorial = new Set(content.courses.filter((c) => c.tutorial).flatMap((c) => c.holes));

describe('the week', () => {
  it('turns over on Monday: day 1 was Thursday 24 December 2026', () => {
    expect([1, 2, 3, 4].map(weekNumber)).toEqual([1, 1, 1, 1]);
    expect([5, 11, 12].map(weekNumber)).toEqual([2, 2, 3]);
  });
  it('counts the days to the next course', () => {
    expect(daysToNextWeek(4)).toBe(1); // Sunday
    expect(daysToNextWeek(5)).toBe(7); // Monday
    expect(daysToNextWeek(7)).toBe(5); // Wednesday
  });
});

describe('the weekly course', () => {
  it('is the same six holes for everyone in a week, and changes with the week', () => {
    const ids = (w: number) => weeklyHoles(w, content.holes, tutorial).map((h) => h.id);
    expect(ids(2)).toEqual(ids(2));
    expect(ids(2)).toHaveLength(WEEKLY_HOLES);
    expect(new Set(ids(2)).size).toBe(WEEKLY_HOLES);
    expect(ids(2)).not.toEqual(ids(3));
  });
  it('does not depend on the order the holes are listed in', () => {
    const ids = (hs: Hole[]) => weeklyHoles(7, hs, tutorial).map((h) => h.id);
    expect(ids([...content.holes].reverse())).toEqual(ids(content.holes));
  });
  it('visits every region it can, mixes the kinds of hole, leaves the tutorial out, and runs short to long', () => {
    const regions = new Set(content.holes.map((h) => h.region)).size;
    for (let w = 1; w <= 60; w++) {
      const hs = weeklyHoles(w, content.holes, tutorial);
      expect(new Set(hs.map((h) => h.region)).size).toBe(Math.min(WEEKLY_HOLES, regions));
      for (const t of ['classic', 'energy', 'beacons'] as const) expect(hs.filter((h) => h.type === t).length).toBeLessThanOrEqual(3);
      expect(hs.some((h) => tutorial.has(h.id))).toBe(false);
      expect(hs.map((h) => h.ref.min)).toEqual([...hs.map((h) => h.ref.min)].sort((a, b) => a - b));
    }
  });
  it('still fills a course from a handful of holes', () => {
    expect(weeklyHoles(1, content.holes.filter((h) => h.type === 'classic').slice(0, 7))).toHaveLength(WEEKLY_HOLES);
    expect(weeklyHoles(1, content.holes.slice(0, 4))).toHaveLength(4);
  });
});
