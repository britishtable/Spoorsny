import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import type { components } from '$lib/api/schema';
import type { Hike } from '$lib/data/types';
import { api, configureSession, signIn, signOut, type StoredSession, type TokenStorage } from '$lib/account/session';
import { replaceAll, setClockForTests, viewer } from '$lib/journal/store';
import { resetDbForTests } from '$lib/journal/db';

const premium = vi.hoisted(() => ({ on: false }));
vi.mock('$lib/premium/entitlement', async () => {
  const { readable } = await import('svelte/store');
  return { isPremium: { subscribe: (fn: (v: boolean) => void) => readable(premium.on).subscribe(fn) } };
});
import * as photos from './store';
import * as visits from '$lib/visits/store';
import { fullPhoto, pullPhotos, pushPhotos, signedPhotoUrl } from './sync';
import type { PreparedPhoto } from './prepare';

type ServerPhoto = components['schemas']['Photo'];
type PhotoWrite = components['schemas']['PhotoWrite'];

const BASE = 'http://srv';
const R2 = 'http://r2';
const USERS: Record<string, { id: string; displayName: string; initials: string }> = {
  a: { id: 'user-a', displayName: 'Anele', initials: 'A' },
  b: { id: 'user-b', displayName: 'Bongi', initials: 'B' },
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const problem = (status: number, detail: string) => json({ status, detail }, status);

/** The photo endpoints of Tasks 1 and 2, and the bucket beside them. */
function fakeServer() {
  const rows = new Map<string, { owner: string; photo: ServerPhoto }>();
  const objects = new Map<string, Blob>();
  const liveHikes = new Set<string>();
  const deletedHikes = new Set<string>();
  /** By-hand visits the account holds, and those it has let go. */
  const liveVisits = new Set<string>();
  const deletedVisits = new Set<string>();
  let revision = 0;
  /** "upload:<id>", "r2put:<id>/<size>", "photo:<id>", "file:<id>/<size>", "r2get:<id>/<size>" */
  const log: string[] = [];
  const net = { down: false, r2Put: 200 };
  /** The most photos on one hike, and what Premium allows there (null: nothing to offer), as the server's refusal says it. */
  const plan: { most: number; premiumAllows: number | null; limit: string } = { most: Infinity, premiumAllows: null, limit: 'HIKE' };
  const over = (id: string) => {
    if (rows.has(id) || [...rows.values()].filter((r) => !r.photo.deleted).length < plan.most) return null;
    const more = plan.premiumAllows === null ? {} : { limit: plan.limit, premiumAllows: plan.premiumAllows };
    return json({ status: 409, detail: `You've added ${plan.most} photos, the most for a hike.`, ...more }, 409);
  };
  const puts: PhotoWrite[] = [];
  const key = (owner: string, id: string, size: string) => `photos/${owner}/${id}/${size}`;
  /** The size each upload URL was signed for: storage refuses a body of any other length, as R2 does. */
  const signedBytes = new Map<string, number>();
  const uploads: { hikeId?: string; visitId?: string; fullBytes: number; thumbBytes: number }[] = [];

  function store(owner: string, id: string, w: PhotoWrite): ServerPhoto {
    const photo: ServerPhoto = {
      id, hikeId: w.hikeId ?? null, visitId: w.visitId ?? null, description: w.deleted ? '' : (w.description ?? ''), takenAt: w.deleted ? null : (w.takenAt ?? null),
      pin: w.deleted ? null : (w.pin ?? null), pinAlongM: w.deleted ? null : (w.pinAlongM ?? null),
      width: w.width ?? 0, height: w.height ?? 0,
      fullBytes: objects.get(key(owner, id, 'full'))?.size ?? 0, thumbBytes: objects.get(key(owner, id, 'thumb'))?.size ?? 0,
      updatedAt: w.updatedAt, deleted: w.deleted, revision: ++revision,
    };
    rows.set(id, { owner, photo });
    return photo;
  }

  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : new Request(input, init);
    if (net.down) throw new TypeError('Failed to fetch');
    const url = new URL(req.url);
    const p = url.pathname;
    if (url.origin === R2) {
      const k = decodeURIComponent(p.slice(1));
      const [, , id, size] = k.split('/');
      if (req.method === 'PUT') {
        log.push(`r2put:${id}/${size}`);
        if (net.r2Put !== 200) return new Response('no', { status: net.r2Put });
        expect(req.headers.get('content-type')).toBe('image/jpeg');
        const blob = await req.blob();
        if (blob.size !== signedBytes.get(k)) return new Response('SignatureDoesNotMatch', { status: 403 });
        objects.set(k, blob);
        return new Response(null, { status: 200 });
      }
      log.push(`r2get:${id}/${size}`);
      if (!objects.has(k)) return new Response('no', { status: 404 });
      return new Response(objects.get(k));
    }
    if (p === '/api/v1/auth/login') {
      const { email } = await req.json();
      const k = String(email)[0];
      return json({ accessToken: `tok-${k}`, accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: `r-${k}` });
    }
    if (p === '/api/v1/auth/logout') return new Response(null, { status: 204 });
    const user = USERS[(req.headers.get('Authorization') ?? '').replace('Bearer tok-', '')];
    if (!user) return json({ detail: 'Sign in again.' }, 401);
    if (p === '/api/v1/me') return json({ ...user, role: 'USER' });

    let m = p.match(/^\/api\/v1\/photos\/([^/]+)\/upload$/);
    if (m && req.method === 'POST') {
      log.push(`upload:${m[1]}`);
      const row = rows.get(m[1]);
      const body = await req.json().catch(() => null);
      if (!!body?.hikeId === !!body?.visitId || !(body.fullBytes >= 1) || !(body.thumbBytes >= 1)) {
        return problem(400, 'Say which hike or place the photo is on and how big its two files are.');
      }
      uploads.push(body);
      const full = over(m[1]);
      if (full) return full;
      if (row && (row.owner !== user.id || row.photo.deleted)) return problem(409, 'This photo id is already in use.');
      if (row && objects.has(key(user.id, m[1], 'full')) && objects.has(key(user.id, m[1], 'thumb'))) {
        return problem(409, 'This photo is already uploaded.');
      }
      signedBytes.set(key(user.id, m[1], 'full'), body.fullBytes);
      signedBytes.set(key(user.id, m[1], 'thumb'), body.thumbBytes);
      const signed = (size: string) => ({
        url: `${R2}/${encodeURIComponent(key(user.id, m![1], size))}`,
        headers: { 'Content-Type': 'image/jpeg' },
        expiresAt: new Date().toISOString(),
      });
      return json({ full: signed('full'), thumb: signed('thumb') });
    }
    m = p.match(/^\/api\/v1\/photos\/([^/]+)\/file$/);
    if (m && req.method === 'GET') {
      const size = url.searchParams.get('size') ?? 'thumb';
      log.push(`file:${m[1]}/${size}`);
      const row = rows.get(m[1]);
      if (!row || row.owner !== user.id || row.photo.deleted) return problem(404, 'Not found');
      return json({ url: `${R2}/${encodeURIComponent(key(user.id, m[1], size))}`, headers: {}, expiresAt: new Date().toISOString() });
    }
    m = p.match(/^\/api\/v1\/photos\/([^/]+)$/);
    if (m && req.method === 'PUT') {
      const id = m[1];
      const w = (await req.json()) as PhotoWrite;
      log.push(`photo:${id}`);
      puts.push(w);
      const row = rows.get(id);
      if (row && row.owner !== user.id) return problem(409, 'This photo id is already in use.');
      if (row && (row.photo.deleted || (!w.deleted && Date.parse(row.photo.updatedAt) > Date.parse(w.updatedAt)))) {
        return json(row.photo);
      }
      if (w.deleted) {
        objects.delete(key(user.id, id, 'full'));
        objects.delete(key(user.id, id, 'thumb'));
        return json(store(user.id, id, w));
      }
      if (w.visitId) {
        if (deletedVisits.has(w.visitId)) return problem(409, 'That tick has been removed.');
        if (!liveVisits.has(w.visitId)) return problem(409, 'Tick the place first.');
      } else {
        if (deletedHikes.has(w.hikeId!)) return problem(409, 'That hike has been deleted.');
        if (!liveHikes.has(w.hikeId!)) return problem(409, 'Add the hike first.');
      }
      const full = over(id);
      if (full) return full;
      if (!objects.has(key(user.id, id, 'full')) || !objects.has(key(user.id, id, 'thumb'))) {
        return problem(409, 'Upload the photo first.');
      }
      if ((w.description ?? '').length > 500) return problem(400, 'A description can be at most 500 characters.');
      return json(store(user.id, id, w));
    }
    if (p === '/api/v1/photos' && req.method === 'GET') {
      const since = Number(url.searchParams.get('since') ?? 0);
      const mine = [...rows.values()]
        .filter((r) => r.owner === user.id && r.photo.revision > since)
        .map((r) => r.photo)
        .sort((x, y) => x.revision - y.revision);
      return json({ photos: mine, next: mine.length ? mine[mine.length - 1].revision : since, hasMore: false });
    }
    return json({ detail: 'Not found' }, 404);
  }) as typeof fetch;

  return { f, rows, objects, liveHikes, deletedHikes, liveVisits, deletedVisits, log, net, plan, puts, uploads, key, store };
}

function memoryStorage(): TokenStorage {
  let v: StoredSession | null = null;
  return { load: () => v, save: (s) => { v = s; }, clear: () => { v = null; } };
}

function hike(id: string, patch: Partial<Hike> = {}): Hike {
  return {
    id, routeId: null, title: 'Tokai', description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false, date: '2026-12-21',
    notes: '', visibility: 'FRIENDS', notesVisibility: 'PRIVATE', startedAt: null, finishedAt: null,
    updatedAt: '2026-12-21T08:00:00.000Z', deleted: false, owner: 'user-a', pending: false, ...patch,
  };
}

const bytes = (...b: number[]) => new Blob([new Uint8Array(b)], { type: 'image/jpeg' });
const prepared = (): PreparedPhoto => ({ full: bytes(1, 2, 3, 4), thumb: bytes(9, 8), width: 1600, height: 1200, takenAt: '2026-12-21T07:00:00.000Z', place: null });
const pin = { lon: 18.42, lat: -33.95, alongM: 120.5 };

let server: ReturnType<typeof fakeServer>;
let tick = 0;
let offset = 0;
const realNow = Date.now.bind(Date);
const wipe = (name: string) => new Promise<void>((resolve, reject) => {
  const req = indexedDB.deleteDatabase(name);
  req.onsuccess = () => resolve();
  req.onerror = () => reject(req.error);
});
const record = (id: string) => get(photos.photoRecords).find((p) => p.id === id);
const client = () => api()!;
const read = async (b: Blob | undefined) => (b ? [...new Uint8Array(await b.arrayBuffer())] : undefined);
const always = async () => true;

beforeEach(async () => {
  premium.on = false;
  tick = 0;
  offset = 0;
  const base = realNow();
  vi.spyOn(Date, 'now').mockImplementation(() => base + offset);
  setClockForTests(() => new Date(Date.parse('2026-12-21T12:00:00.000Z') + 1000 * tick++).toISOString());
  await resetDbForTests();
  await wipe('kaapspoor');
  await photos.resetPhotosForTests();
  await wipe('spoorsny-photos');
  await visits.resetVisitsForTests();
  await wipe('spoorsny-visits');
  await replaceAll({ hikes: [hike('h1'), hike('gone', { deleted: true })], routeNotes: [] });
  server = fakeServer();
  server.liveHikes.add('h1');
  vi.stubGlobal('fetch', server.f);
  configureSession({ storage: memoryStorage(), fetch: server.f, baseUrl: BASE });
  await signIn('a@example.com', 'a-long-password');
  viewer.set('user-a');
});

afterEach(async () => {
  await signOut();
  viewer.set(null);
  setClockForTests(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('photos sync', () => {
  it('pushUploadsBothFilesThenTheRecord', async () => {
    const p = await photos.addPhoto('h1', prepared(), pin);
    await photos.updatePhoto(p.id, { description: 'Top of the ridge' });
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(server.log).toEqual([`upload:${p.id}`, `r2put:${p.id}/full`, `r2put:${p.id}/thumb`, `photo:${p.id}`]);
    expect(record(p.id)).toMatchObject({ pending: false, uploaded: true, owner: 'user-a', hasFull: true, hasThumb: true });
    expect(server.puts[0]).toMatchObject({
      hikeId: 'h1', description: 'Top of the ridge', pin: [18.42, -33.95], pinAlongM: 120.5, width: 1600, height: 1200,
      takenAt: '2026-12-21T07:00:00.000Z', deleted: false,
    });
    expect(await read(server.objects.get(server.key('user-a', p.id, 'full')))).toEqual([1, 2, 3, 4]);
    // Nothing more to send.
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(server.log).toHaveLength(4);
  });

  it('asks for upload links with the hike and the exact size of each file', async () => {
    const p = await photos.addPhoto('h1', prepared(), pin);
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    const full = await photos.photoBlob(p.id, 'full');
    const thumb = await photos.photoBlob(p.id, 'thumb');
    expect(server.uploads).toEqual([{ hikeId: 'h1', fullBytes: full!.size, thumbBytes: thumb!.size }]);
    expect(record(p.id)).toMatchObject({ pending: false, uploaded: true });
  });

  it('a photo the server already holds both files of is taken as uploaded', async () => {
    const p = await photos.addPhoto('h1', prepared(), pin);
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    // As if this phone lost track of having uploaded it.
    await photos.applyServerPhoto(p.id, (c) => c && { ...c, uploaded: false, pending: true, updatedAt: new Date(Date.now() + 1000).toISOString() });
    offset += 2000;
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toMatchObject({ pending: false, uploaded: true });
    expect(record(p.id)!.syncError).toBeUndefined();
    expect(server.log.filter((l) => l.startsWith('r2put:'))).toHaveLength(2);
  });

  it('at the free limit a photo stays in the queue, and goes up once there is Premium', async () => {
    server.plan.most = 1;
    server.plan.premiumAllows = 100;
    const first = await photos.addPhoto('h1', prepared(), null);
    const second = await photos.addPhoto('h1', prepared(), null);
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(first.id)).toMatchObject({ pending: false, uploaded: true });
    expect(record(second.id)).toMatchObject({ pending: true, uploaded: false, held: 'HIKE', attempts: 1 });
    expect(record(second.id)!.syncError).toBeUndefined();
    expect(await photos.photoBlob(second.id, 'full')).toBeTruthy();

    // Not asked about again at once, unless Premium came on.
    const asked = server.log.length;
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(server.log).toHaveLength(asked);
    server.plan.most = 100;
    premium.on = true;
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(second.id)).toMatchObject({ pending: false, uploaded: true });
    expect(record(second.id)!.held).toBeUndefined();
  });

  it('a photo whose files are up when Premium ends waits too, and is not dropped', async () => {
    const p = await photos.addPhoto('h1', prepared(), null);
    server.liveHikes.delete('h1');
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toMatchObject({ pending: true, uploaded: true });
    server.liveHikes.add('h1');
    Object.assign(server.plan, { most: 0, premiumAllows: 5_000_000_000, limit: 'ACCOUNT' });
    offset = 31_000;
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toMatchObject({ pending: true, uploaded: true, held: 'ACCOUNT' });
    expect(await photos.photoBlob(p.id, 'full')).toBeTruthy();
  });

  it('at a limit with nothing more to be had it is refused as before', async () => {
    Object.assign(server.plan, { most: 0, premiumAllows: 100 });
    const p = await photos.addPhoto('h1', prepared(), null);
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)!.held).toBe('HIKE');
    server.plan.premiumAllows = null;
    offset = 31_000;
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toMatchObject({ pending: false, syncError: "You've added 0 photos, the most for a hike." });
    expect(record(p.id)!.held).toBeUndefined();
    expect(await photos.photoBlob(p.id, 'full')).toBeTruthy();
  });

  it('photoWaitsForItsHike', async () => {
    server.liveHikes.delete('h1');
    const p = await photos.addPhoto('h1', prepared(), null);
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toMatchObject({ pending: true, uploaded: true, attempts: 1 });
    expect(record(p.id)!.syncError).toBeUndefined();
    expect(record(p.id)!.nextTryAt).toBe(Date.now() + 30_000);
    server.liveHikes.add('h1');
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(server.log.filter((l) => l.startsWith('photo:'))).toHaveLength(1);
    offset += 31_000;
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toMatchObject({ pending: false, uploaded: true });
    expect(record(p.id)!.nextTryAt).toBeUndefined();
    // The files went up once.
    expect(server.log.filter((l) => l.startsWith('r2put:'))).toHaveLength(2);
  });

  it('photoOfDeletedHikeIsDroppedNotSent', async () => {
    const p = await photos.addPhoto('h1', prepared(), null);
    await replaceAll({ hikes: [hike('h1', { deleted: true })], routeNotes: [] });
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(server.log).toEqual([]);
    expect(record(p.id)).toBeUndefined();
    expect(await photos.photoBlob(p.id, 'full')).toBeUndefined();
  });

  it('a 409 "That hike has been deleted." drops the photo too', async () => {
    server.deletedHikes.add('h1');
    const p = await photos.addPhoto('h1', prepared(), null);
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toBeUndefined();
    expect(await photos.photoBlob(p.id, 'thumb')).toBeUndefined();
  });

  it('a hike missing on the device is asked about, not dropped', async () => {
    const p = await photos.addPhoto('h1', prepared(), null);
    await replaceAll({ hikes: [], routeNotes: [] });
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toMatchObject({ pending: false, uploaded: true });
  });

  it('a photo on a place ticked by hand goes up with its visit, and no pin', async () => {
    const v = await visits.tickByHand('cape-town/kings-blockhouse', { visitedOn: '2019', description: '', visibility: 'FRIENDS' });
    server.liveVisits.add(v.id);
    const p = await photos.addPhoto({ visitId: v.id }, prepared(), pin);
    expect(p).toMatchObject({ hikeId: null, visitId: v.id, pin: null });
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(server.uploads).toEqual([{ visitId: v.id, fullBytes: 4, thumbBytes: 2 }]);
    expect(server.puts[0]).toMatchObject({ hikeId: null, visitId: v.id, pin: null, pinAlongM: null, deleted: false });
    expect(record(p.id)).toMatchObject({ pending: false, uploaded: true, visitId: v.id, hikeId: null });
  });

  it('a photo waits for its tick: 409 "Tick the place first." backs off', async () => {
    const v = await visits.tickByHand('cape-town/kings-blockhouse', { visitedOn: null, description: '', visibility: 'FRIENDS' });
    const p = await photos.addPhoto({ visitId: v.id }, prepared(), null);
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toMatchObject({ pending: true, uploaded: true, attempts: 1 });
    expect(record(p.id)!.syncError).toBeUndefined();
    server.liveVisits.add(v.id);
    offset = 31_000;
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toMatchObject({ pending: false, uploaded: true });
  });

  it('a photo whose tick was removed on this phone, or is not here, is dropped and not sent', async () => {
    const v = await visits.tickByHand('cape-town/kings-blockhouse', { visitedOn: null, description: '', visibility: 'FRIENDS' });
    const kept = await photos.addPhoto({ visitId: v.id }, prepared(), null);
    const orphan = await photos.addPhoto({ visitId: 'no-such-visit' }, prepared(), null);
    await visits.applyServerVisit(v.id, (c) => c && { ...c, deleted: true });
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(server.log).toEqual([]);
    expect(record(kept.id)).toBeUndefined();
    expect(record(orphan.id)).toBeUndefined();
  });

  it('a 409 "That tick has been removed." drops the photo too', async () => {
    const v = await visits.tickByHand('cape-town/kings-blockhouse', { visitedOn: null, description: '', visibility: 'FRIENDS' });
    server.deletedVisits.add(v.id);
    const p = await photos.addPhoto({ visitId: v.id }, prepared(), null);
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toBeUndefined();
  });

  it('a pulled photo of a visit keeps its visit', async () => {
    const v = await visits.tickByHand('cape-town/kings-blockhouse', { visitedOn: null, description: '', visibility: 'FRIENDS' });
    server.liveVisits.add(v.id);
    const p = await photos.addPhoto({ visitId: v.id }, prepared(), null);
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    // A new phone: nothing on the device.
    await photos.resetPhotosForTests();
    await wipe('spoorsny-photos');
    await pullPhotos(client(), 'user-a');
    expect(record(p.id)).toMatchObject({ hikeId: null, visitId: v.id, owner: 'user-a', hasThumb: true, pending: false });
  });

  it('fileMissingUploadsAgain', async () => {
    const p = await photos.addPhoto('h1', prepared(), null);
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    server.objects.clear();
    await photos.updatePhoto(p.id, { description: 'Again' });
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toMatchObject({ pending: true, uploaded: false });
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toMatchObject({ pending: false, uploaded: true, description: 'Again' });
    expect(server.log.filter((l) => l.startsWith('r2put:'))).toHaveLength(4);
  });

  it('failedPutBacksOffAndRetriesOnlyAfterIt', async () => {
    const p = await photos.addPhoto('h1', prepared(), null);
    server.net.r2Put = 503;
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toMatchObject({ pending: true, uploaded: false, attempts: 1 });
    expect(record(p.id)!.nextTryAt).toBe(Date.now() + 30_000);
    expect(server.rows.has(p.id)).toBe(false);
    server.net.r2Put = 200;
    offset += 20_000;
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(server.log.filter((l) => l.startsWith('upload:'))).toHaveLength(1);
    server.net.r2Put = 503;
    offset += 11_000;
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toMatchObject({ attempts: 2 });
    expect(record(p.id)!.nextTryAt).toBe(Date.now() + 60_000);
    server.net.r2Put = 200;
    offset += 61_000;
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toMatchObject({ pending: false, uploaded: true });
  });

  it('wifiOnlyWaitsOnMobileData', async () => {
    const p = await photos.addPhoto('h1', prepared(), null);
    await pushPhotos(client(), 'user-a', { mayUpload: async () => false });
    expect(server.log).toEqual([]);
    expect(record(p.id)).toMatchObject({ pending: true, uploaded: false });
    expect(record(p.id)!.syncError).toBeUndefined();
    expect(record(p.id)!.nextTryAt).toBeUndefined();
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toMatchObject({ pending: false, uploaded: true });
  });

  it('wifiOnlyNeverHoldsBackTombstonesOrEdits', async () => {
    const a = await photos.addPhoto('h1', prepared(), null);
    const b = await photos.addPhoto('h1', prepared(), null);
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    await photos.updatePhoto(a.id, { description: 'New words' });
    await photos.deletePhoto(b.id);
    const ask = vi.fn(async () => false);
    await pushPhotos(client(), 'user-a', { mayUpload: ask });
    expect(server.rows.get(a.id)!.photo.description).toBe('New words');
    expect(server.rows.get(b.id)!.photo.deleted).toBe(true);
    expect(record(b.id)).toBeUndefined();
    expect(ask).not.toHaveBeenCalled();
  });

  it('survivesRestart', async () => {
    const p = await photos.addPhoto('h1', prepared(), pin);
    await photos.resetPhotosForTests();
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toMatchObject({ pending: false, uploaded: true });
    expect(await read(server.objects.get(server.key('user-a', p.id, 'thumb')))).toEqual([9, 8]);
  });

  it('anotherAccountsPhotosAreNotPushed', async () => {
    viewer.set('user-b');
    const theirs = await photos.addPhoto('h1', prepared(), null);
    viewer.set('user-a');
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(server.log).toEqual([]);
    expect(record(theirs.id)).toMatchObject({ pending: true, owner: 'user-b' });
  });

  it('an unowned photo is claimed when it goes up', async () => {
    viewer.set(null);
    const p = await photos.addPhoto('h1', prepared(), null);
    viewer.set('user-a');
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toMatchObject({ owner: 'user-a', pending: false });
  });

  it('a refused photo keeps its files, says why, and stops being sent', async () => {
    const p = await photos.addPhoto('h1', prepared(), null);
    await photos.applyServerPhoto(p.id, (c) => c && { ...c, description: 'x'.repeat(501) });
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(record(p.id)).toMatchObject({ pending: false, syncError: 'A description can be at most 500 characters.', hasFull: true });
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    expect(server.log.filter((l) => l.startsWith('photo:'))).toHaveLength(1);
  });

  it('pullOnANewPhoneStoresRecordsThenThumbnails', async () => {
    const p = await photos.addPhoto('h1', prepared(), pin);
    await photos.updatePhoto(p.id, { description: 'Kept' });
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    // A new phone: nothing on the device.
    await photos.resetPhotosForTests();
    await wipe('spoorsny-photos');
    await resetDbForTests();
    await wipe('kaapspoor');
    await replaceAll({ hikes: [hike('h1')], routeNotes: [] });
    server.log.length = 0;
    await pullPhotos(client(), 'user-a');
    expect(record(p.id)).toMatchObject({
      hikeId: 'h1', description: 'Kept', pin, pending: false, uploaded: true, owner: 'user-a', hasThumb: true, hasFull: false,
    });
    expect(server.log).toEqual([`file:${p.id}/thumb`, `r2get:${p.id}/thumb`]);
    expect(await read(await photos.photoBlob(p.id, 'thumb'))).toEqual([9, 8]);
    expect(await photos.photoBlob(p.id, 'full')).toBeUndefined();
    // The cursor moved: a second pull asks for nothing new and downloads nothing.
    server.log.length = 0;
    await pullPhotos(client(), 'user-a');
    expect(server.log).toEqual([]);
  });

  it('a thumbnail that fails to download is tried on the next pull', async () => {
    const p = await photos.addPhoto('h1', prepared(), null);
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    await photos.applyServerPhoto(p.id, () => null);
    server.objects.delete(server.key('user-a', p.id, 'thumb'));
    await pullPhotos(client(), 'user-a');
    expect(record(p.id)).toMatchObject({ hasThumb: false });
    server.objects.set(server.key('user-a', p.id, 'thumb'), await new Response(new Uint8Array([5])).blob());
    await pullPhotos(client(), 'user-a');
    expect(record(p.id)).toMatchObject({ hasThumb: true });
  });

  it('aPulledTombstoneRemovesThePhotoAndBlobs', async () => {
    const p = await photos.addPhoto('h1', prepared(), null);
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    await pullPhotos(client(), 'user-a');
    server.store('user-a', p.id, { ...server.puts[0], deleted: true, updatedAt: '2026-12-22T00:00:00.000Z' });
    await pullPhotos(client(), 'user-a');
    expect(record(p.id)).toBeUndefined();
    expect(await photos.photoBlob(p.id, 'full')).toBeUndefined();
  });

  it('a pull leaves a newer local edit waiting to go up', async () => {
    const p = await photos.addPhoto('h1', prepared(), null);
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    await photos.updatePhoto(p.id, { description: 'Newer here' });
    server.store('user-a', p.id, { ...server.puts[0], description: 'Older there', updatedAt: '2026-12-20T00:00:00.000Z' });
    await pullPhotos(client(), 'user-a');
    expect(record(p.id)).toMatchObject({ description: 'Newer here', pending: true });
  });

  it('fullPhotoDownloadsOnceAndKeepsIt', async () => {
    const p = await photos.addPhoto('h1', prepared(), null);
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    await photos.applyServerPhoto(p.id, (c) => c && { ...c, hasFull: false });
    server.log.length = 0;
    expect(await read(await fullPhoto(client(), 'user-a', p.id))).toEqual([1, 2, 3, 4]);
    expect(await read(await fullPhoto(client(), 'user-a', p.id))).toEqual([1, 2, 3, 4]);
    expect(server.log).toEqual([`file:${p.id}/full`, `r2get:${p.id}/full`]);
    expect(record(p.id)!.hasFull).toBe(true);
  });

  it('fullPhoto with no signal throws Offline', async () => {
    const { Offline } = await import('$lib/sync/errors');
    const p = await photos.addPhoto('h1', prepared(), null);
    await pushPhotos(client(), 'user-a', { mayUpload: always });
    await photos.applyServerPhoto(p.id, (c) => c && { ...c, hasFull: false });
    server.net.down = true;
    await expect(fullPhoto(client(), 'user-a', p.id)).rejects.toBeInstanceOf(Offline);
  });

  it('signedPhotoUrl is null on 404', async () => {
    expect(await signedPhotoUrl(client(), 'nope', 'thumb')).toBeNull();
  });
});
