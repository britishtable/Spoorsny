import { expect, type Page, type Request } from '@playwright/test';

/**
 * A signed-in reader and a server for the Friends pages. The built site calls an address that reaches
 * nothing (playwright.config.ts), so every answer here is made up: the session waits in localStorage
 * before the page starts, and each request to the API is answered by the spec's own handler, or by a
 * plain default (nothing to sync, nobody known).
 */
export const ME = { id: '00000000-0000-4000-8000-000000000001', displayName: 'Thandi Mokoena', initials: 'TM', role: 'USER' as const };
export const SAM = { id: '00000000-0000-4000-8000-000000000002', displayName: 'Sam van Wyk', initials: 'SV', mutualFriends: 0, relation: 'FRIEND' as const };

/** A 16 by 12 green JPEG, as a link a thumbnail or a full photo can be shown from. */
export const JPEG =
  'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAMABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDPooooPPP/2Q==';

export interface Answer { status?: number; json?: unknown }
/** A spec's own answers: what it returns is sent; undefined leaves the request to the defaults. */
export type Handler = (at: { method: string; path: string; query: URLSearchParams; body: unknown; request: Request }) => Answer | undefined;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS'
};

const session = () => ({
  accessToken: 'test-access',
  accessExpiresAt: new Date(Date.now() + 365 * 86_400_000).toISOString(),
  refreshToken: 'test-refresh',
  user: ME
});

/** What the app asks for on its own once signed in, with nothing in the account. */
function byDefault(method: string, path: string): Answer {
  if (path === '/api/v1/auth/refresh') return { json: session() };
  if (path === '/api/v1/me') {
    return { json: { ...ME, defaultHikeVisibility: 'FRIENDS', searchable: true, friendsIntroSeen: true, emailVerified: true } };
  }
  if (path === '/api/v1/friends') return { json: { friends: [], incoming: [], outgoing: [] } };
  if (method === 'GET' && path === '/api/v1/activity/hikes') return { json: [] };
  if (method === 'GET' && path === '/api/v1/activity/friends') return { json: { answers: [], accepted: [] } };
  if (method === 'GET' && /^\/api\/v1\/hikes\/[^/]+\/comments$/.test(path)) return { json: [] };
  if (method === 'GET' && /^\/api\/v1\/hikes\/[^/]+\/reactions$/.test(path)) return { json: { count: 0, mine: false, people: [] } };
  if (path === '/api/v1/friends/hikes') return { json: { hikes: [], next: null } };
  if (method === 'GET' && path === '/api/v2/hikes') return { json: { hikes: [], next: 0, hasMore: false } };
  if (method === 'GET' && path === '/api/v2/routes') return { json: { routes: [], next: 0, hasMore: false } };
  if (method === 'GET' && ['/api/v1/photos', '/api/v1/route-notes', '/api/v1/reports/mine', '/api/v1/blocks'].includes(path)) {
    return { json: [] };
  }
  return { status: 404, json: { detail: 'Not found' } };
}

/** The addresses of before a hike had its line, which the server has retired: this version must call none. */
const RETIRED = /^(\w+ \/api\/v1\/tracks(\/.*)?|GET \/api\/v1\/hikes|PUT \/api\/v1\/hikes\/[^/]+)$/;

/** Answers every request to the API, and fails the test at one to a retired address, whatever the spec would answer; returns the list of those made, as "GET /api/v1/friends". */
export async function serveApi(page: Page, handler: Handler = () => undefined): Promise<string[]> {
  const calls: string[] = [];
  await page.route(/\/api\/v[12]\//, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const call = `${method} ${url.pathname}`;
    calls.push(call);
    if (RETIRED.test(call)) {
      // Soft: thrown here it would be lost in the page's request. The test fails for it at its end.
      expect.soft(call, 'a call to a retired address').toBe('none');
      return route.fulfill({ status: 410, json: { detail: 'This version of the app can no longer sync. Update the app.' }, headers: CORS });
    }
    let body: unknown = null;
    try { body = request.postDataJSON(); } catch { /* no body, or not JSON */ }
    const answer = handler({ method, path: url.pathname, query: url.searchParams, body, request }) ?? byDefault(method, url.pathname);
    const status = answer.status ?? (answer.json === undefined ? 204 : 200);
    if (answer.json === undefined) return route.fulfill({ status, headers: CORS });
    return route.fulfill({ status, json: answer.json, headers: CORS });
  });
  return calls;
}

/** Signs the reader in before any page script runs, and serves the API. */
export async function signedIn(page: Page, handler?: Handler): Promise<string[]> {
  await page.addInitScript((s) => localStorage.setItem('kaapspoor.session', JSON.stringify(s)), session());
  return serveApi(page, handler);
}

/** One of Sam's hikes as the list gives it. */
export function listed(id: string, title: string, over: Record<string, unknown> = {}) {
  return {
    id, person: SAM, title, routeId: null, date: '2026-07-14', distanceM: 12400, ascentM: 860, durationS: 15000,
    photoCount: 0, firstPhotos: [], ...over
  };
}

/** One of the reader's own hikes, as their account sends it to the device. */
export function ownHike(id: string, title: string, over: Record<string, unknown> = {}) {
  return {
    id, routeId: null, title, description: '', hideEnds: true, line: null, date: '2026-07-14', notes: '', visibility: 'FRIENDS',
    shareConfirmed: true, notesVisibility: 'PRIVATE', plan: null, review: null, startedAt: '2026-07-14T05:00:00Z', finishedAt: '2026-07-14T09:10:00Z',
    updatedAt: '2026-07-14T09:10:00Z', deleted: false, summary: null,
    distanceM: null, ascentM: null, movingS: null, figuresMark: null, revision: 1, ...over
  };
}

/** A photo of a shared hike, shown from the made-up JPEG. */
export function photo(id: string, description: string, pin: [number, number] | null) {
  return { id, description, takenAt: null, pin, width: 16, height: 12, thumbUrl: JPEG };
}
