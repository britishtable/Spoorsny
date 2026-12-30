import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  apart, at, closeness, dayNumber, heightRange, isDone, lengthOf, levelOf, MAX_SCORE, nextPractice, overlap, pack, plane, pointsFor, QUESTIONS,
  retraced, roundIndex, streak, unfair, unpack, verdict, type P
} from './rules';
import type { Content, RegionLines } from '../content/types';

/** A line through points given in metres east and north of a place in the Cape, with heights. */
function line(...pts: [number, number, number][]): P[] {
  let along = 0;
  return pts.map(([x, y, z], i) => {
    if (i) along += Math.hypot(x - pts[i - 1][0], y - pts[i - 1][1]);
    const [ex, ny] = plane(-34)([1, 1]);
    return [18.4 + x / ex, -34 + y / ny, along, z];
  });
}
const climb = line([0, 0, 100], [0, 3000, 900]);
const drop = line([2000, 0, 900], [2000, 3000, 100]);
const level = line([4000, 0, 300], [4000, 3000, 320]);
const far = line([6000, 0, 300], [6000, 6000, 900]);

describe('scoring', () => {
  it('gives two for the first pick, one for the second, none after', () => {
    expect(pointsFor([2], 2)).toBe(2);
    expect(pointsFor([0, 2], 2)).toBe(1);
    expect(pointsFor([0, 1], 2)).toBe(0);
    expect(pointsFor([], 2)).toBe(0);
  });
  it('ends a question on the right pick or the second one', () => {
    expect(isDone([], 1)).toBe(false);
    expect(isDone([0], 1)).toBe(false);
    expect(isDone([1], 1)).toBe(true);
    expect(isDone([0, 2], 1)).toBe(true);
  });
  it('has something kind to say about every score', () => {
    for (let s = 0; s <= MAX_SCORE; s++) expect(verdict(s)).not.toBe('');
  });
});

describe('days', () => {
  it('turns over at local midnight', () => {
    expect(dayNumber(new Date(2026, 11, 30, 0, 1))).toBe(1);
    expect(dayNumber(new Date(2026, 11, 30, 23, 59))).toBe(1);
    expect(dayNumber(new Date(2026, 11, 31, 0, 0))).toBe(2);
  });
  it('goes through the rounds in order and starts again', () => {
    expect([1, 2, 60, 61, 0].map((d) => roundIndex(d, 60))).toEqual([0, 1, 59, 0, 59]);
  });
  it('counts a streak that ends today, or yesterday while today is unplayed', () => {
    const on = (...d: number[]) => (x: number) => d.includes(x);
    expect(streak(on(3, 4, 5), 5)).toBe(3);
    expect(streak(on(3, 4), 5)).toBe(2);
    expect(streak(on(3), 5)).toBe(0);
  });
});

describe('practice', () => {
  it('gives the first one not seen, then the one seen longest ago', () => {
    expect(nextPractice(['a', 'b', 'c'], ['a'])).toBe('b');
    expect(nextPractice(['a', 'b', 'c'], ['c', 'x', 'a', 'b'])).toBe('c');
    expect(nextPractice([], [])).toBeUndefined();
  });
});

describe('lines', () => {
  it('finds the place and height along a line', () => {
    expect(at(climb, 1500)[3]).toBeCloseTo(500);
    expect(at(climb, -5)).toEqual(climb[0]);
    expect(at(climb, 1e6)).toEqual(climb[1]);
  });
  it('packs and unpacks to a metre, with no drift', () => {
    const long = line(...Array.from({ length: 300 }, (_, i): [number, number, number] => [i * 7.3, Math.sin(i) * 40, 200 + i * 1.7]));
    unpack(pack(long)).forEach((p, i) => {
      expect(Math.abs(p[0] - long[i][0])).toBeLessThan(0.6e-5);
      expect(Math.abs(p[2] - long[i][2])).toBeLessThanOrEqual(0.5);
      expect(Math.abs(p[3] - long[i][3])).toBeLessThanOrEqual(0.5);
    });
  });
  it('measures shared path, counting a short route inside a long one in full', () => {
    expect(overlap(climb, drop)).toBe(0);
    expect(overlap(climb, line([20, 0, 0], [20, 600, 0]))).toBe(1);
  });
  it('knows a line that goes back over itself, and lets a loop be', () => {
    expect(retraced(line([0, 0, 0], [0, 3000, 0], [10, 0, 0]))).toBeGreaterThan(0.7);
    expect(retraced(line([0, 0, 0], [0, 1500, 0], [1500, 1500, 0], [1500, 0, 0], [0, 0, 0]))).toBeLessThan(0.1);
  });
});

describe('fairness', () => {
  it('passes four lines that differ', () => expect(unfair([climb, drop, level, far], 0)).toEqual([]));
  it('sees a walk and its opposite as far apart', () => expect(apart(climb, drop)).toBeGreaterThan(3));
  it('refuses a rival with nearly the same profile', () => {
    expect(unfair([climb, line([2000, 0, 110], [2000, 3100, 890]), level, far], 0).join()).toContain('same profile');
  });
  it('refuses lines that share their path, or start in one place', () => {
    const why = unfair([climb, line([100, 0, 100], [30, 200, 200], [30, 3000, 300]), level, far], 0).join();
    expect(why).toContain('share their path');
    expect(why).toContain('start in one place');
  });
  it('refuses lines too far from each other, or too small to read', () => {
    expect(unfair([climb, drop, level, line([60000, 0, 0], [60000, 9000, 900])], 0).join()).toContain('too far');
    expect(unfair([climb, line([2000, 0, 900], [2000, 200, 100]), level, far], 0).join()).toContain('too small');
  });
  it('calls closer rivals harder', () => {
    expect(levelOf(9)).toBe(1);
    expect(levelOf(1.3)).toBe(5);
    expect(closeness([climb, drop, level, far], 0)).toBeGreaterThan(0);
  });
});

/** The rounds that ship, held to the same rules. */
describe('the rounds', () => {
  const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
  const content = read('../content/questions.json') as Content;
  const lines = Object.fromEntries(content.regions.map((r) => [r.id, read(`../../public/lines/${r.id}.json`) as RegionLines]));
  const byId = new Map(content.questions.map((q) => [q.id, q]));

  it('are every one fair, of the level they say, with four routes of their own', () => {
    expect(byId.size).toBe(content.questions.length);
    for (const q of content.questions) {
      const four = q.routes.map((id) => unpack(lines[q.region][id].line));
      expect(unfair(four, q.answer), q.id).toEqual([]);
      expect(levelOf(closeness(four, q.answer)), q.id).toBe(q.level);
      expect(new Set(q.routes.map((id) => lines[q.region][id].title)).size, q.id).toBe(4);
    }
  }, 60000);
  it('go from easy to hard, with five different answers from three regions or more', () => {
    for (const day of content.daily) {
      const qs = day.map((id) => byId.get(id)!);
      expect(qs.map((q) => q.level)).toEqual([1, 2, 3, 4, 5]);
      expect(new Set(qs.map((q) => q.routes[q.answer])).size).toBe(QUESTIONS);
      expect(new Set(qs.map((q) => q.region)).size).toBeGreaterThanOrEqual(3);
    }
    expect(new Set(content.daily.flat()).size).toBe(content.daily.length * QUESTIONS);
  });
  it('are not given away by practising', () => {
    const daily = new Set(content.daily.flat());
    for (const id of Object.values(content.practice).flat()) expect(daily.has(id)).toBe(false);
  });
  it('do not favour a letter', () => {
    for (let i = 0; i < 4; i++) expect(content.questions.filter((q) => q.answer === i).length / content.questions.length).toBeGreaterThan(0.18);
  });
  it('measure what the route measures: the line is as long as the app says, once or there and back', () => {
    for (const r of Object.values(lines).flatMap((f) => Object.values(f))) {
      // A day of a longer hike has its length from tools/multi-day/build.py, which measures a little differently.
      const path = unpack(r.line), [lo, hi] = heightRange(path);
      expect(Math.abs(lengthOf(path) * (r.back ? 2 : 1) - r.m), r.id).toBeLessThanOrEqual(r.id.includes('~') ? r.m * 0.01 : 2);
      // Climbing under ten metres at a time is not counted, so the figure may fall that far short.
      expect(r.up + r.down + 20, r.id).toBeGreaterThanOrEqual(hi - lo);
    }
  });
  it('credit Mountain Meanders on every route that is its own', () => {
    // An id begins osm- when the route is OpenStreetMap's, holds a ~ when it is a day of a longer hike,
    // and begins hex-river-- when it is Spoorsny's own.
    const guide = Object.values(lines).flatMap((f) => Object.values(f)).filter((r) => !/^(osm-|hex-river--)|~/.test(r.id));
    expect(guide.length).toBeGreaterThan(20);
    for (const r of guide) expect(r.mm, r.id).toMatch(/^https:\/\/sites\.google\.com\//);
  });
});
