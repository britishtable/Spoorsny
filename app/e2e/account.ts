import type { Page } from '@playwright/test';
import { signedIn, type Answer, type Handler } from './friends-fixtures';

/**
 * A signed-in reader's account that keeps the hikes, the routes to follow and the files of their lines, by the server's
 * rules as far as the order of things goes: a hike has a line only once that line's file is in storage (it is saved without it
 * otherwise), a route is refused until then, and a hike that takes a route's line takes the route away.
 */
const STORAGE = 'https://storage.test';
type Kept = Record<string, unknown> & { id: string; revision: number };
type Write = Record<string, unknown> & { line?: { fileId: string } | null };

export async function keepingAccount(page: Page) {
  /** What came, in order: "link:<file>" (asked where to put it), "file:<file>", "hike:<id>", "route:<id>". */
  const log: string[] = [];
  const hikes = new Map<string, Kept>();
  const routes = new Map<string, Kept>();
  const files = new Map<string, Buffer>();
  const hikePuts: Write[] = [];
  let revision = 0;

  await page.route(`${STORAGE}/**`, async (route) => {
    const request = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, PUT' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const file = new URL(request.url()).pathname.slice(1);
    if (request.method() !== 'PUT') return route.fulfill({ status: 404, headers });
    log.push(`file:${file}`);
    files.set(file, request.postDataBuffer() ?? Buffer.alloc(0));
    return route.fulfill({ status: 200, headers });
  });

  const link = (file: string): Answer => {
    log.push(`link:${file}`);
    return { json: { url: `${STORAGE}/${file}`, headers: { 'Content-Type': 'application/gzip' }, expiresAt: '2099-01-01T00:00:00Z' } };
  };
  const since = (all: Map<string, Kept>, query: URLSearchParams) => {
    const newer = [...all.values()].filter((x) => x.revision > Number(query.get('since') ?? 0));
    return { newer, more: { next: Math.max(Number(query.get('since') ?? 0), ...newer.map((x) => x.revision)), hasMore: false } };
  };
  const handler: Handler = ({ method, path, query, body }) => {
    const [, kind, id, rest] = /^\/api\/v2\/(hikes|routes)(?:\/([^/]+))?(\/.+)?$/.exec(path) ?? [];
    if (!kind) return undefined;
    if (method === 'GET' && !id) {
      const { newer, more } = since(kind === 'hikes' ? hikes : routes, query);
      return { json: { [kind]: newer, ...more } };
    }
    if (method === 'POST' && rest === '/line/upload') return link((body as { fileId: string }).fileId);
    if (method === 'POST' && rest === '/upload') return link(id);
    if (method !== 'PUT' || rest) return undefined;
    if (kind === 'routes') {
      log.push(`route:${id}`);
      const { deleted } = body as { deleted: boolean };
      const before = routes.get(id);
      if (before?.deleted) return { json: before };
      if (!deleted && !files.has(id)) return { status: 409, json: { detail: "Upload the route's file first." } };
      routes.set(id, { ascentM: null, bbox: null, line: null, terrain: null, ...(body as object), id, fileBytes: files.get(id)?.length ?? 0, revision: ++revision });
      return { json: routes.get(id) };
    }
    log.push(`hike:${id}`);
    const write = body as Write;
    hikePuts.push(write);
    const { line, lineRemoved: _gone, showEndsChosen: _ends, ...words } = write;
    const file = line && files.get(line.fileId);
    const walked = file && routes.get(line.fileId);
    if (walked && !walked.deleted) routes.set(walked.id, { ...walked, deleted: true, line: null, revision: ++revision });
    hikes.set(id, {
      routeFirst: false, summary: null, ...words, id, line: file ? { ...line, fileBytes: file.length } : (hikes.get(id)?.line ?? null),
      mapPictureCurrent: false, revision: ++revision
    });
    return { json: hikes.get(id) };
  };
  await signedIn(page, handler);
  return { log, hikes, routes, files, hikePuts };
}
