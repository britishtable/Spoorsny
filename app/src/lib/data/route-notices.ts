/**
 * Notices on a route (data/route-notices.json): a closure or update in the managing body's own words,
 * or a dated note from the guide or another written source, always with the date its source gives.
 * A notice is only as good as its date, so one that is undated or more than three months old says
 * it may have changed (the owner's rule for closures, 2026-12-21).
 */

export interface NoticeSource { title: string; url: string }

/**
 * - `closure`: the managing body closes or restricts the route; it marks the route's row in lists.
 * - `update`: the managing body's notice that bears on the route without closing it.
 * - `guide`: the guide's own dated (or undated) note, which the write-up may still word as "currently".
 * - `report`: another written source's note of a closure or condition.
 */
export type NoticeKind = 'closure' | 'update' | 'guide' | 'report';

export interface RouteNotice {
  kind: NoticeKind;
  /** The source's words, quoted where they are the managing body's. */
  text: string;
  source: NoticeSource;
  /** The notice's own date as it gives it: `YYYY-MM-DD`, `YYYY-MM` or `YYYY`; null when it has none. */
  date: string | null;
  /** When the source was last read, `YYYY-MM-DD`. */
  checked: string;
}

export const NOTICE_KINDS: NoticeKind[] = ['closure', 'update', 'guide', 'report'];
export const NOTICE_DATE = /^\d{4}(-\d{2}(-\d{2})?)?$/;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "27 May 2026", "December 2026" or "2025": a notice's date at the precision it gives; null when it has none. */
export function noticeDate(date: string | null): string | null {
  if (!date || !NOTICE_DATE.test(date)) return null;
  const [y, m, d] = date.split('-');
  if (!m) return y;
  const month = MONTHS[Number(m) - 1];
  if (!month) return null;
  return d ? `${Number(d)} ${month} ${y}` : `${month} ${y}`;
}

/** The last day a date covers: a month or a year runs to its end. */
function endOf(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  if (d) return new Date(Date.UTC(y, m - 1, d));
  if (m) return new Date(Date.UTC(y, m, 0));
  return new Date(Date.UTC(y, 11, 31));
}

/** Older than this, a notice may have changed. */
export const STALE_DAYS = 92;

/** True when a notice has no date, or its date ended more than three months before `today`. */
export function isStale(date: string | null, today: Date = new Date()): boolean {
  if (!date || !NOTICE_DATE.test(date)) return true;
  return today.getTime() - endOf(date).getTime() > STALE_DAYS * 86_400_000;
}

const HEAD: Record<NoticeKind, string> = {
  closure: 'Closure notice', update: 'Notice', guide: "Guide's note", report: 'Report'
};

/** "Closure notice of 27 May 2026 (may have changed)": what a notice is, by its date, and whether it may be out of date. */
export function noticeLabel(n: Pick<RouteNotice, 'kind' | 'date'>, today: Date = new Date()): string {
  const when = noticeDate(n.date);
  const head = when ? `${HEAD[n.kind]} of ${when}` : `${HEAD[n.kind]}, undated`;
  return isStale(n.date, today) ? `${head} (may have changed)` : head;
}

/** The label of a route's closure notice, for its row in a list; null when it has none. */
export function routeClosure(route: { notices?: RouteNotice[] }, today: Date = new Date()): string | null {
  const c = route.notices?.find((x) => x.kind === 'closure');
  return c ? noticeLabel(c, today) : null;
}
