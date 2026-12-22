/**
 * Route notices (data/route-notices.json) onto the routes they name: a closure or update in the
 * managing body's words, or a dated note from the guide or another written source. The labels and
 * the "may have changed" rule are src/lib/data/notices.ts.
 */
import { NOTICE_DATE, NOTICE_KINDS, type RouteNotice } from '../src/lib/data/route-notices';

export interface NoticesFile {
  comment?: string;
  notices: (RouteNotice & { routes: string[] })[];
}

const BARRED = /(^|\.)(darklife\.co\.za|alltrails\.com)$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** What is wrong with the file, one line per problem; empty when nothing is. */
export function validateNotices(file: NoticesFile, routeIds: Set<string>): string[] {
  const wrong: string[] = [];
  file.notices.forEach((n, i) => {
    const at = `notice ${i} (${n.source?.title ?? '?'})`;
    if (!n.routes?.length) wrong.push(`${at}: names no route`);
    for (const id of n.routes ?? []) if (!routeIds.has(id)) wrong.push(`${at}: no route ${id}`);
    if (!NOTICE_KINDS.includes(n.kind)) wrong.push(`${at}: unknown kind ${n.kind}`);
    if (n.date !== null && !NOTICE_DATE.test(n.date)) wrong.push(`${at}: date ${n.date} is not YYYY[-MM[-DD]]`);
    if (!DAY.test(n.checked)) wrong.push(`${at}: checked ${n.checked} is not YYYY-MM-DD`);
    if (!n.text?.trim()) wrong.push(`${at}: no text`);
    let host = '';
    try { host = new URL(n.source.url).hostname; } catch { wrong.push(`${at}: bad source url`); }
    if (BARRED.test(host)) wrong.push(`${at}: ${host} is not a source this app may use`);
  });
  return wrong;
}

/** Each route's notices, closures first, set on its index entry and its content alike. */
export function withNotices<T extends { id: string }>(index: T[], content: T[], file: NoticesFile): void {
  const byRoute = new Map<string, RouteNotice[]>();
  for (const { routes, ...notice } of file.notices) {
    for (const id of routes) byRoute.set(id, [...(byRoute.get(id) ?? []), notice]);
  }
  const order = (n: RouteNotice) => NOTICE_KINDS.indexOf(n.kind);
  for (const list of [index, content]) {
    for (const r of list) {
      const ns = byRoute.get(r.id);
      if (ns) (r as T & { notices: RouteNotice[] }).notices = [...ns].sort((a, b) => order(a) - order(b));
    }
  }
}
