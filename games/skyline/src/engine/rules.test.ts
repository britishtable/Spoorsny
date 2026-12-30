import { describe, expect, it } from 'vitest';
import type { ViewEntry } from '../content/types';
import { dailyRound, dayNumber, mark, metres, practiceRound, shareText, spoorsnyLink, streak, total, wind } from './rules';

const views: ViewEntry[] = Array.from({ length: 90 }, (_, i) => ({ id: `v${i}`, region: `r${i % 4}`, level: (1 + Math.floor(i / 30)) as 1 | 2 | 3, from: `look ${i % 17}`, peak: `peak ${i % 23}`, find: i % 5 !== 0 }));

describe('the daily round', () => {
  it('is the same five for everyone, easy first', () => {
    for (let day = 1; day < 60; day++) {
      const a = dailyRound(views, day);
      expect(a).toEqual(dailyRound([...views], day));
      expect(a.map((q) => views.find((v) => v.id === q.id)!.level)).toEqual([1, 1, 2, 2, 3]);
      expect(a.slice(0, 2).every((q) => q.kind === 'name')).toBe(true);
    }
  });
  it('never asks one peak twice in a day', () => {
    for (let day = 1; day < 200; day++) {
      const five = dailyRound(views, day).map((q) => views.find((v) => v.id === q.id)!);
      expect(new Set(five.map((v) => `${v.region} ${v.peak}`)).size).toBe(5);
    }
  });
  it('turns the question round only where there are summits to pick from', () => {
    for (let day = 1; day < 200; day++) for (const q of dailyRound(views, day)) if (q.kind === 'find') expect(views.find((v) => v.id === q.id)!.find).toBe(true);
  });
  it('gets through most of the views before it repeats itself', () => {
    const met = new Set<string>(); for (let day = 1; day <= 15; day++) dailyRound(views, day).slice(0, 2).forEach((q) => met.add(q.id));
    expect(met.size).toBeGreaterThan(24);
  });
  it('works with hardly any views, and before day one', () => {
    expect(dailyRound(views.slice(0, 6), 3)).toHaveLength(5);
    expect(dailyRound(views, -4)).toHaveLength(5);
  });
  it('changes at local midnight', () => {
    expect(dayNumber(new Date(2026, 11, 30, 0, 1))).toBe(1); expect(dayNumber(new Date(2026, 11, 30, 23, 59))).toBe(1); expect(dayNumber(new Date(2027, 0, 1, 0, 0))).toBe(3);
  });
});
describe('practice', () => {
  it('goes through every view of the region once', () => {
    const p = practiceRound(views, 'r1', 5);
    expect(new Set(p.map((q) => q.id)).size).toBe(p.length); expect(p.length).toBe(views.filter((v) => v.region === 'r1').length);
  });
});
describe('points and the streak', () => {
  it('gives two, one with help, none for wrong', () => { expect([mark(true, false), mark(true, true), mark(false, false), mark(false, true)]).toEqual([2, 1, 0, 0]); expect(total([2, 1, 0, 2, 2])).toBe(7); });
  it('counts days running, and does not break before today is over', () => {
    const done = (...d: number[]) => (n: number) => d.includes(n);
    expect(streak(done(3, 4, 5), 5)).toBe(3); expect(streak(done(3, 4), 5)).toBe(2); expect(streak(done(2, 3), 5)).toBe(0); expect(streak(done(), 5)).toBe(0);
  });
});
describe('words', () => {
  it('shares the score and the address, and no place', () => {
    expect(shareText(12, [2, 1, 0, 2, 2])).toBe('Skyline #12: 7 of 10\n🟩🟨⬛🟩🟩\nhttps://spoorsny.app/games/skyline/');
  });
  it('writes directions, heights and links', () => {
    expect([wind(0), wind(359), wind(46), wind(225), wind(-90)]).toEqual(['north', 'north', 'north-east', 'south-west', 'west']);
    expect(metres(1086)).toBe('1\u00a0086\u00a0m'); expect(metres(669)).toBe('669\u00a0m');
    expect(spoorsnyLink({ id: 'table-mountain--lions-head' })).toBe('https://spoorsny.app/?area=table-mountain--lions-head'); expect(spoorsnyLink()).toBe('https://spoorsny.app/');
  });
});
