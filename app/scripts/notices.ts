/**
 * Checks the notices file the site publishes (app/static/notices.json; the app reads it at start,
 * app/src/lib/data/notices.ts): every notice whole enough that the app keeps it, on a route that
 * exists, with a unique id, an end no earlier than its start, and no source this app may not use.
 */
import { parseNotices, type NoticesFile } from '../src/lib/data/notices';

const BARRED = /(^|\.)(darklife\.co\.za|alltrails\.com)$/;

/** What is wrong with the file, one line per problem; empty when nothing is. */
export function validateNotices(file: NoticesFile, routeIds: Set<string>): string[] {
  const wrong: string[] = [];
  const parsed = parseNotices(file);
  if (!parsed) return ['the file is not a notices file the app can read'];
  const kept = new Set(parsed.notices);
  const seen = new Set<string>();
  for (const n of file.notices) {
    const at = `notice ${n.id ?? '?'}`;
    if (!kept.has(n)) { wrong.push(`${at}: the app would leave it out (a field is missing or malformed)`); continue; }
    if (!n.routeIds.length) wrong.push(`${at}: names no route`);
    for (const id of n.routeIds) if (!routeIds.has(id)) wrong.push(`${at}: no route ${id}`);
    if (seen.has(n.id)) wrong.push(`${at}: the id is used twice`);
    seen.add(n.id);
    if (n.until !== null && n.until < n.from) wrong.push(`${at}: ends before it starts`);
    let host = '';
    if (n.sourceUrl) { try { host = new URL(n.sourceUrl).hostname; } catch { wrong.push(`${at}: bad source url`); } }
    if (BARRED.test(host)) wrong.push(`${at}: ${host} is not a source this app may use`);
  }
  return wrong;
}
