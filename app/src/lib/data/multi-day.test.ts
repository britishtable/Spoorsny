import { describe, expect, it } from 'vitest';
import { climb, closureLabel, dayDistance, dayPieces, farFromLine, hikeLine, km, sleepWord, walkedLabel, type MultiDayDay, type MultiDaySummary } from './multi-day';

const summary = (over: Partial<MultiDaySummary> = {}): MultiDaySummary => ({
  hike: 'hex-traverse', days: 4, distanceM: 26064, ascentM: 2462, sleeps: 3, basis: 'walked', walked: '2026-12',
  publishedDistancesM: null, sleepKind: 'hut', closure: null, ...over
});
const day = (over: Partial<MultiDayDay> = {}): MultiDayDay => ({
  day: 1, from: 'A', to: 'B', sleep: null, distanceM: 8040, ascentM: 1245, descentM: 121, basis: 'mapped', parts: [],
  published: null, note: null, ...over
});
const robertson = { title: 'Arangieskop Hiking Trail - Robertson Tourism', url: 'https://www.robertsonr62.com/x' };

describe('a multi-day hike in words', () => {
  it('reads a list row as days, distance and the nights', () => {
    expect(hikeLine(summary())).toBe('4 days · 26.1 km · 3 huts');
  });

  it('gives the published day figures, each as published, and never a sum of them as if it were published', () => {
    const line = hikeLine(summary({ days: 2, distanceM: 17174, publishedDistancesM: [9500, 11400], sleeps: 1 }));
    expect(line).toBe('2 days · 9.5 + 11.4 km published · 1 hut');
    expect(line).not.toContain('20.9');
    expect(line).not.toContain('17.2');
  });

  it('reads a night in places of different kinds as nights', () =>
    expect(hikeLine(summary({ sleepKind: null }))).toBe('4 days · 26.1 km · 3 nights'));

  it("says a climb beside a published distance is approximate, and the line's own as measured", () => {
    expect(climb(1245, true)).toBe('↑ ≈1,245 m');
    expect(climb(952, false)).toBe('↑ 952 m');
  });

  it('names nights in places of more than one kind as nights', () => {
    expect(sleepWord('hut', 1)).toBe('1 hut');
    expect(sleepWord('camp', 2)).toBe('2 camps');
    expect(sleepWord('shelter', 2)).toBe('2 shelters');
    expect(sleepWord(null, 3)).toBe('3 nights');
    expect(sleepWord('hut', 0)).toBe('');
    expect(hikeLine(summary({ sleeps: 0, sleepKind: null, days: 1 }))).toBe('1 day · 26.1 km');
  });

  it('says a walked month in words, never the dates', () => {
    expect(walkedLabel('2026-12')).toBe('walked December 2026');
    expect(walkedLabel(null)).toBeNull();
    expect(walkedLabel('2026-13')).toBeNull();
  });

  it("gives a day's measured distance, or the published one with its source when there is one", () => {
    expect(dayDistance(day())).toEqual({ text: '8.0 km', published: null });
    expect(dayDistance(day({ published: { distanceM: 9500, source: robertson } }))).toEqual({ text: '9.5 km published', published: robertson });
  });

  it('says a distance is of what is mapped when part of the line is not, on the row and on the day', () => {
    expect(hikeLine(summary({ days: 2, distanceM: 22314, sleeps: 1, partial: true }))).toBe('2 days · 22.3 km mapped · 1 hut');
    expect(dayDistance({ distanceM: 9797, published: null, partial: true }).text).toBe('9.8 km mapped');
    expect(dayDistance({ distanceM: 9797, published: null }).text).toBe('9.8 km');
  });

  it("cuts a day's line into the stretches that are drawn", () => {
    expect(dayPieces([1, 2, 3, 4, 5], undefined)).toEqual([[1, 2, 3, 4, 5]]);
    expect(dayPieces([1, 2, 3, 4, 5], [1])).toEqual([[1, 2], [3, 4, 5]]);
    expect(dayPieces([1, 2, 3, 4, 5], [3, 1])).toEqual([[1, 2], [3, 4]]);
  });

  it('rounds kilometres to one place', () => {
    expect(km(26064)).toBe('26.1 km');
    expect(km(11400)).toBe('11.4 km');
  });

  it('says how far a waypoint lies from the line only when it is well off it', () => {
    expect(farFromLine(127)).toBeNull();
    expect(farFromLine(250)).toBe('250 m from the line');
    expect(farFromLine(1912)).toBe('1.9 km from the line');
  });

  it('names a closure by the date of its notice, in words', () => {
    const source = { title: 'Notice - CapeNature', url: 'https://example.org/n.pdf' };
    const today = new Date('2026-12-22T10:00:00Z');
    expect(closureLabel({ text: 'Closed.', date: '2026-12-01', source }, today)).toBe('Closure notice of 1 December 2026');
    expect(closureLabel({ text: 'Closed.', date: '2026-12', source }, today)).toBe('Closure notice of December 2026');
    // More than three months old, it may have changed: the owner's rule for every closure shown.
    expect(closureLabel({ text: 'Closed.', date: '2026-05-27', source }, today)).toBe('Closure notice of 27 May 2026 (may have changed)');
  });
  it("says a partly open hike is partly open, in the managing body's word, not closed", () => {
    const source = { title: 'Notice - CapeNature', url: 'https://example.org/n.pdf' };
    const today = new Date('2026-12-22T10:00:00Z');
    expect(closureLabel({ text: "'PARTIALLY OPEN'", date: '2026-12', source, status: 'Partially open' }, today))
      .toBe('Partially open · Notice of December 2026');
  });
  it('says an undated notice is undated and may have changed, never giving it a date', () => {
    const source = { title: 'Notice - CapeNature', url: 'https://example.org/n' };
    const today = new Date('2026-12-23T10:00:00Z');
    const label = closureLabel({ text: "'closed until further notice'", date: 'undated', source, status: 'Hut closed' }, today);
    expect(label).toMatch(/^Hut closed · Notice/);
    expect(label).toMatch(/\(may have changed\)$/);
    expect(label).not.toMatch(/\d{4}/);
  });
});
