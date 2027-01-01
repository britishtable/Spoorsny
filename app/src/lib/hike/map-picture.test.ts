import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { get, writable, type Writable } from 'svelte/store';
import 'fake-indexeddb/auto';
import type { Hike } from '$lib/data/types';

const at = vi.hoisted(() => ({
  native: false, conn: 'wifi', region: { id: 'cape-town' } as object | null, listeners: new Set<() => void>(),
  draw: null as unknown as ReturnType<typeof import('vitest')['vi']['fn']>
}));
vi.mock('$lib/native/flag', () => ({ get NATIVE() { return at.native; } }));
vi.mock('$lib/native/connection', () => ({
  connection: async () => at.conn,
  onConnectionChange: (then: () => void) => { at.listeners.add(then); return () => at.listeners.delete(then); }
}));
vi.mock('$lib/map/snapshot', () => ({ drawMapPicture: (...a: unknown[]) => at.draw(...a), regionFor: () => at.region }));
vi.mock('$lib/track/recorder', async (original) => {
  const { writable } = await import('svelte/store');
  return { ...(await original<object>()), trackState: writable({ recording: false, points: [], problem: null, ready: true }) };
});
vi.mock('./session.svelte', async () => {
  const { writable } = await import('svelte/store');
  return { hikeSession: writable(null) };
});

import { configureSession, signIn } from '$lib/account/session';
import { hikes, replaceAll, journalLoaded } from '$lib/journal/store';
import { getMeta, resetDbForTests, setMeta } from '$lib/journal/db';
import { photosWifiOnly } from '$lib/photos/settings';
import { trackState as realTrackState } from '$lib/track/recorder';
import { hikeSession as realHikeSession } from './session.svelte';
import { ASKS_PER_START, PER_START, refreshMapPictures, resetMapPicturesForTests } from './map-picture';

const trackState = realTrackState as unknown as Writable<{ recording: boolean; points: unknown[]; problem: null; ready: boolean }>;
const hikeSession = realHikeSession as unknown as Writable<unknown>;

const CUT: [number, number][][] = [[[18.41, -33.96], [18.42, -33.95]]];
const image = new Blob(['picture'], { type: 'image/jpeg' });
const OLD = '2020-01-01T10:00:00.000Z';

function hike(id: string, over: Partial<Hike> = {}): Hike {
  return {
    id, routeId: null, title: id, description: '', hideEnds: true, line: { fileId: `t-${id}`, source: 'recorded', startedAt: null, endedAt: null, bbox: [18.4, -34, 18.41, -33.9], uploaded: true },
    distanceM: 1000, ascentM: 100, movingS: 600, visible: false, date: '2020-01-01', notes: '',
    visibility: 'FRIENDS', notesVisibility: 'PRIVATE', startedAt: OLD, finishedAt: OLD, updatedAt: OLD, deleted: false,
    owner: 'me', pending: false, mapPictureCurrent: false, ...over
  };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let calls: string[];
let answers: Record<string, () => Response>;
/** The server takes an upload and never answers. */
let hang = false;
let sent: { id: string; stamp: string; type: string; size: number }[];

const server = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const req = input instanceof Request ? input : new Request(input, init);
  const p = new URL(req.url).pathname;
  if (p === '/api/v1/auth/login') {
    return json({ accessToken: 'tok', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r' });
  }
  if (p === '/api/v1/me') return json({ id: 'me', displayName: 'Me', initials: 'M', role: 'USER', verified: true });
  const [, id, what] = p.match(/^\/api\/v1\/hikes\/([^/]+)\/(.+)$/) ?? [];
  calls.push(`${req.method} ${id} ${what}`);
  if (hang && req.method === 'PUT') {
    return new Promise<Response>((_, no) => req.signal.addEventListener('abort', () => no(req.signal.reason)));
  }
  const own = answers[`${id} ${what}`] ?? answers[what];
  if (own) return own();
  if (what === 'as-friends') return json({ line: CUT, stamp: `stamp-${id}` });
  if (what === 'shared') return json({ mapPicture: null });
  return new Response(null, { status: 204 });
}) as typeof fetch;

const stored = (id: string) => get(hikes).get(id)!;
const have = (...list: Hike[]) => replaceAll({ hikes: list, routeNotes: [] });
const puts = () => calls.filter((c) => c.startsWith('PUT'));

beforeEach(async () => {
  await resetDbForTests();
  await setMeta('mapPicturesFull:me', 0);
  calls = []; answers = {}; sent = []; hang = false;
  at.native = false; at.conn = 'wifi'; at.region = { id: 'cape-town' }; at.listeners.clear();
  at.draw = vi.fn(async () => image);
  photosWifiOnly.set(false);
  hikeSession.set(null);
  trackState.set({ recording: false, points: [], problem: null, ready: true });
  journalLoaded.set(true);
  resetMapPicturesForTests();
  // What the form holds, seen as it is made: a Request keeps it only as bytes.
  const append = FormData.prototype.append;
  let form: Record<string, unknown> = {};
  vi.spyOn(FormData.prototype, 'append').mockImplementation(function (this: FormData, ...a: unknown[]) {
    form[a[0] as string] = a[1];
    if (a[0] === 'stamp') {
      const b = form.image as Blob;
      sent.push({ id: '', stamp: a[1] as string, type: b.type, size: b.size });
      form = {};
    }
    (append as (...x: unknown[]) => void).apply(this, a);
  } as typeof append);
  configureSession({ storage: { load: () => null, save() {}, clear() {} }, fetch: server, baseUrl: 'http://srv' });
  await signIn('me@example.org', 'password');
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('what is drawn and sent', () => {
  it("draws the server's line, sends it with that line's stamp, and remembers the hike has its picture", async () => {
    await have(hike('a'));
    await refreshMapPictures();
    expect(at.draw.mock.calls[0][0]).toEqual(CUT);
    expect(sent).toMatchObject([{ stamp: 'stamp-a', type: 'image/jpeg', size: image.size }]);
    expect(puts()).toEqual(['PUT a map-picture']);
    expect(stored('a').mapPictureCurrent).toBe(true);
    await refreshMapPictures();
    expect(puts()).toHaveLength(1);
  });

  it('a hike put off is drawn again once its ends are moved, which makes it no later', async () => {
    await have(hike('a'));
    at.draw = vi.fn(async () => null);
    await refreshMapPictures();
    await refreshMapPictures();
    expect(at.draw).toHaveBeenCalledTimes(1);
    at.draw = vi.fn(async () => image);
    const moved = (movedAt: number) => hike('a', { line: { ...hike('a').line!, part: { from: null, to: 5, movedAt } } });
    await have(moved(7));
    await refreshMapPictures();
    expect(puts()).toEqual(['PUT a map-picture']);
  });

  it('a hike trimmed since the app opened is not counted among the older ones', async () => {
    const older = Array.from({ length: PER_START }, (_, i) => hike(`o${i}`, { date: '2020-02-01' }));
    await have(...older);
    await refreshMapPictures();
    const part = { from: null, to: 5, movedAt: Date.now() + 1000 };
    await have(hike('a', { line: { ...hike('a').line!, part } }), hike('b'));
    await refreshMapPictures();
    expect(puts().slice(PER_START)).toEqual(['PUT a map-picture']);
  });

  it('what is said of a picture drawn before the ends were moved is not kept', async () => {
    await have(hike('a'));
    answers['map-picture'] = () => {
      hikes.update((m) => new Map(m).set('a', hike('a', { line: { ...hike('a').line!, part: { from: null, to: 5, movedAt: 7 } } })));
      return new Response(null, { status: 204 });
    };
    await refreshMapPictures();
    expect(stored('a').mapPictureCurrent).toBe(false);
  });

  it('leaves alone a hike with no track, one under way, one not synced, one of another account, and one that has its picture', async () => {
    await have(
      hike('none', { line: null, distanceM: null, ascentM: null, movingS: null, visible: false }), hike('pending', { pending: true }), hike('refused', { syncError: 'No' }),
      hike('other', { owner: 'you' }), hike('gone', { deleted: true }), hike('done', { mapPictureCurrent: true })
    );
    await refreshMapPictures();
    expect(calls).toEqual([]);
  });

  it('asks once about a hike the server has said nothing of, and draws it only when it has none', async () => {
    await have(hike('has', { mapPictureCurrent: undefined }), hike('lacks', { mapPictureCurrent: undefined }));
    answers['has shared'] = () => json({ mapPicture: { url: 'x', width: 1, height: 1 } });
    await refreshMapPictures();
    expect(puts()).toEqual(['PUT lacks map-picture']);
    expect(stored('has').mapPictureCurrent).toBe(true);
    await refreshMapPictures();
    expect(calls.filter((c) => c.endsWith('shared'))).toHaveLength(2);
  });

  it('draws a few older hikes in one run of the app, and always one changed since it opened', async () => {
    const old = Array.from({ length: PER_START + 3 }, (_, i) => hike(`h${i}`));
    await have(...old);
    await refreshMapPictures();
    await refreshMapPictures();
    expect(puts()).toHaveLength(PER_START);
    await have(...old.map((h) => stored(h.id)), hike('new', { updatedAt: new Date(Date.now() + 1000).toISOString() }));
    await refreshMapPictures();
    expect(puts().at(-1)).toBe('PUT new map-picture');
    expect(puts()).toHaveLength(PER_START + 1);
  });

  it('asks about no more than so many hikes in one run of the app', async () => {
    await have(...Array.from({ length: ASKS_PER_START + 5 }, (_, i) => hike(`h${i}`, { mapPictureCurrent: undefined })));
    answers.shared = () => json({ mapPicture: { url: 'x', width: 1, height: 1 } });
    const waits = vi.spyOn(globalThis, 'setTimeout');
    resetMapPicturesForTests({ between: 7 });
    await refreshMapPictures();
    expect(calls).toHaveLength(ASKS_PER_START);
    // Those past the limit are passed over at once, not after a wait each.
    expect(waits.mock.calls.filter(([, ms]) => ms === 7)).toHaveLength(ASKS_PER_START - 1);
  });

  it('looks again when asked during a run: a hike changed meanwhile gets its picture without another sync', async () => {
    await have(hike('a'));
    let first = true;
    at.draw = vi.fn(async () => {
      if (first) {
        first = false;
        // Changed, and sent to the account, while the old one was drawn.
        await have({ ...stored('a'), updatedAt: new Date(Date.now() + 1000).toISOString() });
        void refreshMapPictures();
      }
      return image;
    });
    await refreshMapPictures();
    expect(at.draw).toHaveBeenCalledTimes(2);
    expect(puts()).toHaveLength(1);
    expect(stored('a').mapPictureCurrent).toBe(true);
  });
});

describe('when it is not the time', () => {
  it.each([
    ['a hike is in hiking mode', () => hikeSession.set({ hikeId: 'x' })],
    ['the recorder is running', () => trackState.set({ recording: true, points: [], problem: null, ready: true })],
    ['the app is out of sight', () => vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')],
    ['there is no signal', () => vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)],
    ['the phone has not said whether it is recording', () => {
      at.native = true;
      trackState.set({ recording: false, points: [], problem: null, ready: false });
    }],
    ['photos wait for Wi-Fi and the phone is on mobile data', () => { at.native = true; at.conn = 'cellular'; photosWifiOnly.set(true); }]
  ])('asks and draws nothing while %s', async (_name, set) => {
    await have(hike('a'));
    set();
    await refreshMapPictures();
    expect(calls).toEqual([]);
    expect(at.draw).not.toHaveBeenCalled();
  });

  it('draws nothing while a hike started elsewhere is under way', async () => {
    await have(hike('a'), hike('going', { finishedAt: null }));
    await refreshMapPictures();
    expect(calls).toEqual([]);
  });

  it('draws on mobile data when photos may use it, and on Wi-Fi when they may not', async () => {
    at.native = true;
    at.conn = 'cellular';
    await have(hike('a'));
    await refreshMapPictures();
    expect(puts()).toHaveLength(1);
    await have(hike('b'));
    photosWifiOnly.set(true);
    at.conn = 'wifi';
    await refreshMapPictures();
    expect(puts()).toHaveLength(2);
  });

  it('stops a drawing when a recording starts, sends nothing, and does it next time', async () => {
    await have(hike('a'));
    at.draw = vi.fn((_line: unknown, { signal }: { signal: AbortSignal }) => new Promise((resolve) => {
      signal.addEventListener('abort', () => resolve(null));
      trackState.set({ recording: true, points: [], problem: null, ready: true });
    }));
    await refreshMapPictures();
    expect(puts()).toEqual([]);
    trackState.set({ recording: false, points: [], problem: null, ready: true });
    at.draw = vi.fn(async () => image);
    await refreshMapPictures();
    expect(puts()).toHaveLength(1);
  });
});

describe('on Wi-Fi only, when the phone goes over to mobile data', () => {
  beforeEach(async () => {
    at.native = true;
    photosWifiOnly.set(true);
    await have(hike('a'));
  });

  it('stops the drawing, sends nothing, and does it another time', async () => {
    at.draw = vi.fn((_line: unknown, { signal }: { signal: AbortSignal }) => new Promise((resolve) => {
      signal.addEventListener('abort', () => resolve(null));
      void vi.waitFor(() => expect(at.listeners.size).toBe(1)).then(() => {
        at.conn = 'cellular';
        for (const told of at.listeners) told();
      });
    }));
    await refreshMapPictures();
    expect(puts()).toEqual([]);
    expect(at.listeners.size).toBe(0);
    at.conn = 'wifi';
    at.draw = vi.fn(async () => image);
    await refreshMapPictures();
    expect(puts()).toHaveLength(1);
  });

  it('asks again once it is drawn, for a phone that did not say so', async () => {
    at.draw = vi.fn(async () => { at.conn = 'cellular'; return image; });
    await refreshMapPictures();
    expect(puts()).toEqual([]);
  });
});

describe('what goes wrong', () => {
  /** Runs again as if `ms` had gone by. */
  async function after(ms: number) {
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + ms);
    await refreshMapPictures();
    clock.mockRestore();
  }

  it('sends nothing when the map did not load, and tries again an hour later', async () => {
    await have(hike('a'));
    at.draw = vi.fn(async () => null);
    await refreshMapPictures();
    await refreshMapPictures();
    expect(at.draw).toHaveBeenCalledTimes(1);
    expect(puts()).toEqual([]);
    at.draw = vi.fn(async () => image);
    await after(61 * 60_000);
    expect(puts()).toHaveLength(1);
  });

  it('makes no picture of a hike that is all hidden, and does not keep asking', async () => {
    await have(hike('a'));
    answers['as-friends'] = () => json({ line: null, stamp: null });
    await refreshMapPictures();
    await refreshMapPictures();
    expect(calls).toEqual(['GET a as-friends']);
    expect(at.draw).not.toHaveBeenCalled();
    // The hiker shows the ends again: a new version of the hike, asked about at once.
    await have({ ...stored('a'), updatedAt: '2020-01-02T00:00:00.000Z' });
    delete answers['as-friends'];
    await refreshMapPictures();
    expect(puts()).toHaveLength(1);
  });

  it('leaves a 409 for another time and goes on to the next hike', async () => {
    await have(hike('a', { date: '2020-02-02' }), hike('b'));
    answers['a map-picture'] = () => json({ detail: 'Changed' }, 409);
    await refreshMapPictures();
    expect(puts()).toEqual(['PUT a map-picture', 'PUT b map-picture']);
    expect(stored('a').mapPictureCurrent).toBe(false);
    await refreshMapPictures();
    expect(puts()).toHaveLength(2);
    delete answers['a map-picture'];
    await after(11 * 60_000);
    expect(stored('a').mapPictureCurrent).toBe(true);
  });

  it('draws nothing more for a day once the account is full of pictures, even after the app starts again', async () => {
    await have(hike('a'), hike('b'));
    answers['map-picture'] = () => json({ type: 'urn:spoorsny:map-pictures-full', detail: 'Full' }, 409);
    await refreshMapPictures();
    expect(puts()).toHaveLength(1);
    delete answers['map-picture'];
    const asked = calls.length;
    resetMapPicturesForTests();
    await after(23 * 3_600_000);
    expect(calls).toHaveLength(asked);
    expect(at.draw).toHaveBeenCalledTimes(1);
    await after(25 * 3_600_000);
    expect(stored('a').mapPictureCurrent).toBe(true);
    expect(stored('b').mapPictureCurrent).toBe(true);
  });

  it.each([429, 403])('stops for an hour at a %i', async (status) => {
    await have(hike('a'), hike('b'));
    answers['map-picture'] = () => json({ detail: 'No' }, status);
    await refreshMapPictures();
    await refreshMapPictures();
    expect(puts()).toHaveLength(1);
  });

  it.each(['as-friends', 'map-picture'])('waits ten minutes when the server is away (%s), and blames no hike', async (what) => {
    await have(hike('a'));
    answers[what] = () => json({ detail: 'Away' }, 503);
    await refreshMapPictures();
    const asked = calls.length;
    await refreshMapPictures();
    expect(calls).toHaveLength(asked);
    delete answers[what];
    await after(11 * 60_000);
    expect(stored('a').mapPictureCurrent).toBe(true);
  });

  it('stops at a server that fails', async () => {
    await have(hike('a'), hike('b'));
    answers['as-friends'] = () => json({ detail: 'Down' }, 500);
    await refreshMapPictures();
    expect(calls).toHaveLength(1);
  });

  it('draws nothing for a server from before map pictures, and tries again in an hour', async () => {
    await have(hike('c'));
    calls = [];
    answers['as-friends'] = () => json({ detail: 'Not found' }, 404);
    await refreshMapPictures();
    await refreshMapPictures();
    expect(calls).toHaveLength(1);
    expect(at.draw).not.toHaveBeenCalled();
    delete answers['as-friends'];
    await after(61 * 60_000);
    expect(puts()).toHaveLength(1);
  });

  it('never throws, whatever the drawing does', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await have(hike('a'));
    at.draw = vi.fn(async () => { throw new Error('No WebGL'); });
    await expect(refreshMapPictures()).resolves.toBeUndefined();
    expect(puts()).toEqual([]);
  });

  it.each([
    ['and it waits to be sent', { updatedAt: '2020-03-03T00:00:00.000Z', pending: true, hideEnds: false }],
    ['and it is on the account already', { updatedAt: '2020-03-03T00:00:00.000Z' }],
    ['it is deleted', { deleted: true, updatedAt: '2020-03-03T00:00:00.000Z', pending: true }]
  ])('sends no picture of a hike that changed while it was drawn: %s', async (_how, change) => {
    await have(hike('a'));
    at.draw = vi.fn(async () => {
      await have({ ...stored('a'), ...change });
      return image;
    });
    await refreshMapPictures();
    expect(at.draw).toHaveBeenCalledTimes(1);
    expect(puts()).toEqual([]);
    expect(stored('a').mapPictureCurrent).toBe(false);
  });

  it('draws no walk that is not all on one detailed map, and seldom asks again', async () => {
    await have(hike('a'));
    at.region = null;
    await refreshMapPictures();
    expect(at.draw).not.toHaveBeenCalled();
    expect(puts()).toEqual([]);
    at.region = { id: 'cape-town' };
    await after(2 * 60 * 60_000);
    expect(puts()).toEqual([]);
    await after(25 * 60 * 60_000);
    expect(puts()).toHaveLength(1);
  });

  it('gives up an upload that hangs, and is free for the next run', async () => {
    await have(hike('a'));
    const real = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => real(ms === 60_000 ? 20 : ms));
    hang = true;
    await refreshMapPictures();
    expect(puts()).toHaveLength(1);
    hang = false;
    await after(11 * 60_000);
    expect(stored('a').mapPictureCurrent).toBe(true);
  });

  it('forgets what it was to try later for a hike that is no longer there', async () => {
    await have(hike('a'), hike('b'));
    at.draw = vi.fn(async () => null);
    await refreshMapPictures();
    const laters = async () => Object.keys((await getMeta<object>('mapPicturesLater:me')) ?? {});
    expect((await laters()).sort()).toEqual(['a', 'b']);
    await have(stored('b'));
    await refreshMapPictures();
    expect(await laters()).toEqual(['b']);
  });
});
