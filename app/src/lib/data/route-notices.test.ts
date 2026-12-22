import { describe, it, expect } from 'vitest';
import { noticeDate, noticeLabel, isStale, routeClosure, type RouteNotice } from './route-notices';

const src = { title: 'Notice', url: 'https://example.org/n.pdf' };
const today = new Date('2026-12-22T10:00:00Z');
const n = (over: Partial<RouteNotice>): RouteNotice =>
  ({ kind: 'closure', text: 'Closed.', source: src, date: '2026-12-01', checked: '2026-12-22', ...over });

describe('noticeDate', () => {
  it('says a day, a month or a year as the notice gives it', () => {
    expect(noticeDate('2026-05-27')).toBe('27 May 2026');
    expect(noticeDate('2026-12')).toBe('December 2026');
    expect(noticeDate('2025')).toBe('2025');
    expect(noticeDate(null)).toBeNull();
    expect(noticeDate('soon')).toBeNull();
  });
});

describe('isStale', () => {
  it('is stale when undated or more than three months old, judged from the end of its period', () => {
    expect(isStale(null, today)).toBe(true);
    expect(isStale('2026-12-01', today)).toBe(false);
    expect(isStale('2026-09-30', today)).toBe(false);
    expect(isStale('2026-09-01', today)).toBe(true);
    // A month or a year runs to its last day: "December 2026" is current all month.
    expect(isStale('2026-12', today)).toBe(false);
    expect(isStale('2025', today)).toBe(true);
    expect(isStale('2018-05', today)).toBe(true);
  });
});

describe('noticeLabel', () => {
  it("names each kind by its date, and says an old or undated one may have changed", () => {
    expect(noticeLabel(n({}), today)).toBe('Closure notice of 1 December 2026');
    expect(noticeLabel(n({ kind: 'update', date: '2026-12' }), today)).toBe('Notice of December 2026');
    expect(noticeLabel(n({ kind: 'guide', date: '2018-05' }), today)).toBe("Guide's note of May 2018 (may have changed)");
    expect(noticeLabel(n({ kind: 'report', date: null }), today)).toBe('Report, undated (may have changed)');
    expect(noticeLabel(n({ date: '2026-05-27' }), today)).toBe('Closure notice of 27 May 2026 (may have changed)');
  });
});

describe('routeClosure', () => {
  it("is the label of a route's closure notice, never of an update or a guide's note", () => {
    expect(routeClosure({ notices: [n({ kind: 'guide' }), n({ date: '2026-12-10' })] }, today)).toBe('Closure notice of 10 December 2026');
    expect(routeClosure({ notices: [n({ kind: 'update' })] }, today)).toBeNull();
    expect(routeClosure({}, today)).toBeNull();
  });
});
