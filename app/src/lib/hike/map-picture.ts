/**
 * The stored picture of a finished hike's map, for friends' posts. The hiker's own app draws it once and
 * sends it: from the line the server gives, exactly as friends get it, never from the phone's own track,
 * so an end the hiker hid is neither drawn nor at the centre. It goes up with the stamp that came with
 * that line, and the server shows it only while the stamp is still the hike's.
 *
 * It is the least urgent thing the app does. It runs after a sync, a few hikes at a time, only with the
 * app in front and the hiker's hands off it, never during a hike or a recording, and never on mobile
 * data when photos wait for Wi-Fi. Nothing here is ever said to the hiker: what fails is tried again later.
 */
import { get } from 'svelte/store';
import { api, session, verified } from '$lib/account/session';
import type { Hike } from '$lib/data/types';
import { ask, FriendsError } from '$lib/friends/friends';
import { getMeta, setMeta } from '$lib/journal/db';
import { activeHike, applyServerHike, hikes, journalLoaded } from '$lib/journal/store';
import { NATIVE } from '$lib/native/flag';
import { mayUploadPhotos, photosWifiOnly } from '$lib/photos/settings';
import { syncState } from '$lib/sync/sync';
import { trackState } from '$lib/track/recorder';
import { loadTracks, trackRecords } from '$lib/tracks/store';
import { hikeSession } from './session.svelte';

/** Pictures drawn for older hikes in one run of the app. A hike changed since it opened is not counted. */
export const PER_START = 5;
/** Hikes the server is asked about in one run of the app: whether each has its picture already. */
export const ASKS_PER_START = 20;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTH = 30 * DAY;
const ANSWER_MS = 15_000;

/** How the work is spread out, in ms. */
const pace = { afterSync: 8_000, between: 10_000, quiet: 4_000 };

/** A hike left for later: not before `until`, unless it has changed (`at` is the version that was tried). */
interface Later { at: string; until: number; times: number }
type Laters = Record<string, Later>;

const openedAt = { ms: Date.now() };
let drawn = 0;
let asked = 0;
/** The server has said to slow down: not before then. */
let restUntil = 0;
let lastTouch = 0;
let running: Promise<void> | null = null;

const latersKey = (me: string) => `mapPicturesLater:${me}`;
const meNow = () => get(session)?.id ?? null;
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Whether now is a time to draw at all: in front, and no hike or recording for it to take from. */
function mayDraw(): boolean {
  if (document.visibilityState !== 'visible' || navigator.onLine === false) return false;
  if (get(hikeSession) || get(activeHike)) return false;
  const track = get(trackState);
  // In the app, whether the recorder is on is not known until it has been read.
  return !track.recording && !(NATIVE && track.ready === false);
}

/** Waits until the hiker has left the screen alone for a moment. False when it is no longer a time to draw. */
async function quiet(): Promise<boolean> {
  while (mayDraw()) {
    const left = lastTouch + pace.quiet - Date.now();
    if (left <= 0) return true;
    await wait(left);
  }
  return false;
}

/** Newest first: hikes of this account, finished and synced, with a track that is on the server, and no picture known. */
function wanting(me: string): Hike[] {
  const waiting = new Set(get(trackRecords).filter((t) => t.pending || t.deleted).map((t) => t.id));
  return [...get(hikes).values()]
    .filter((h) => wants(h, me) && !waiting.has(h.trackId!))
    .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || b.updatedAt.localeCompare(a.updatedAt));
}

const wants = (h: Hike, me: string): boolean =>
  h.owner === me && !h.deleted && !h.pending && !h.syncError && h.trackId !== null &&
  !(h.startedAt !== null && h.finishedAt === null) && h.mapPictureCurrent !== true;

interface FriendsLine { line: [number, number][][]; stamp: string }

/**
 * The hike's line as its friends get it now, whole or without its ends as the hiker chose, and that line's
 * stamp; null when they are shown none of it. The one place that says where the line comes from.
 */
async function friendsLine(id: string): Promise<FriendsLine | null> {
  const { line, stamp } = (await ask((c) => c.GET('/api/v1/hikes/{id}/as-friends', {
    params: { path: { id } }, signal: AbortSignal.timeout(ANSWER_MS)
  }))) as { line: [number, number][][] | null; stamp: string | null };
  return stamp && line?.length ? { line, stamp } : null;
}

/** Whether the server has the hike's picture, for a hike that came to this phone before the server said. */
async function hasPicture(id: string): Promise<boolean> {
  const answer = (await ask((c) => c.GET('/api/v1/hikes/{id}/shared', {
    params: { path: { id } }, signal: AbortSignal.timeout(ANSWER_MS)
  }))) as { mapPicture?: unknown };
  return !!answer.mapPicture;
}

async function send(id: string, image: Blob, stamp: string): Promise<void> {
  await ask((c) => c.PUT('/api/v1/hikes/{id}/map-picture', {
    params: { path: { id } },
    // The contract says "a string" of a file, as it can say no better.
    body: { image: image as unknown as string, stamp },
    bodySerializer: () => {
      const form = new FormData();
      form.append('image', image, 'map.jpg');
      form.append('stamp', stamp);
      return form;
    }
  }));
}

/** Keeps what the server says of a hike's picture with the hike, unless the hike has changed since. */
async function note(tried: Hike, current: boolean): Promise<void> {
  const now = get(hikes).get(tried.id);
  if (now && !now.pending && now.updatedAt === tried.updatedAt && now.owner === tried.owner) {
    await applyServerHike({ ...now, mapPictureCurrent: current });
  }
}

/** Draws, stopping at once when the app goes out of sight or a hike or recording begins. */
async function draw(line: FriendsLine['line']): Promise<Blob | null> {
  const { drawMapPicture } = await import('$lib/map/snapshot');
  const stop = new AbortController();
  const check = () => { if (!mayDraw()) stop.abort(); };
  document.addEventListener('visibilitychange', check);
  const offs = [hikeSession.subscribe(check), activeHike.subscribe(check), trackState.subscribe(check)];
  try {
    return await drawMapPicture(line, { signal: stop.signal });
  } finally {
    document.removeEventListener('visibilitychange', check);
    for (const off of offs) off();
  }
}

async function run(): Promise<void> {
  const me = meNow();
  if (me === null || api() === null || get(verified) === false || Date.now() < restUntil) return;
  if (!get(journalLoaded) || !mayDraw() || !(await mayUploadPhotos())) return;
  await loadTracks();
  const laters = (await getMeta<Laters>(latersKey(me))) ?? {};
  const later = async (h: Hike, ms: number) => {
    const times = laters[h.id]?.at === h.updatedAt ? laters[h.id].times : 0;
    laters[h.id] = { at: h.updatedAt, until: Date.now() + Math.min(ms * 2 ** times, MONTH), times: times + 1 };
    await setMeta(latersKey(me), laters);
  };

  let first = true;
  for (const { id } of wanting(me)) {
    const isNew = (h: Hike) => Date.parse(h.updatedAt) >= openedAt.ms;
    const ready = (h: Hike | undefined): h is Hike =>
      !!h && wants(h, me) && !(laters[id]?.at === h.updatedAt && laters[id].until > Date.now()) && (isNew(h) || drawn < PER_START);
    if (!ready(get(hikes).get(id))) continue;
    if (!first) await wait(pace.between);
    first = false;
    // Everything may have changed in the wait: the hiker's hands, the hike, the network, the account.
    if (!(await quiet()) || !(await mayUploadPhotos()) || meNow() !== me) return;
    const hike = get(hikes).get(id);
    if (!ready(hike)) continue;

    let image: Blob | null = null;
    try {
      if (hike.mapPictureCurrent === undefined) {
        if (!isNew(hike) && asked >= ASKS_PER_START) continue;
        asked++;
        const has = await hasPicture(id);
        if (meNow() !== me) return;
        await note(hike, has);
        if (has) continue;
      }
      const from = await friendsLine(id);
      if (meNow() !== me) return;
      if (from === null) {
        // All of it is hidden. Another hike's hidden ends may be what covers it, so it is asked again, seldom.
        await later(hike, DAY);
        continue;
      }
      if (!isNew(hike)) drawn++;
      image = await draw(from.line);
      // Stopped, not failed: the hiker put the phone away or set off. Next time.
      if (!mayDraw() || meNow() !== me) return;
      if (!image) {
        await later(hike, HOUR);
        continue;
      }
      if (!(await mayUploadPhotos())) return;
      await send(id, image, from.stamp);
      if (meNow() === me) await note(hike, true);
      if (laters[id]) {
        delete laters[id];
        await setMeta(latersKey(me), laters);
      }
    } catch (e) {
      if (meNow() !== me) return;
      const status = e instanceof FriendsError ? e.status : undefined;
      // Not this hike's fault: no signal, or signed out. One already drawn is not drawn again at the very next sync.
      if (status === undefined || status === 401) {
        if (image) await later(hike, 10 * MINUTE);
        return;
      }
      // An email address not proven yet, or too much asked: nothing else would get through either.
      if (status === 403 || status === 429) {
        restUntil = Date.now() + HOUR;
        return;
      }
      if (status === 503) {
        // Busy: it asks for a little time, and no hike is to blame.
        restUntil = Date.now() + 10 * MINUTE;
        return;
      }
      // 409: its line changed while it was drawn. 404: the server does not have the hike, or is from before map
      // pictures and about to be replaced. Others: it will not take this one.
      await later(hike, status === 409 || status >= 500 ? 10 * MINUTE : status === 404 ? HOUR : DAY);
      if (status >= 500) return;
    }
  }
}

/** Draws and sends the pictures that this account's hikes lack, a few of them. Never throws, and one run at a time. */
export function refreshMapPictures(): Promise<void> {
  running ??= run()
    .catch((e) => console.warn('hike: map pictures', e))
    .finally(() => (running = null));
  return running;
}

/** Looks for pictures to make a while after each sync, which follows a saved hike, a sign-in and coming back to the app. */
export function startMapPictures(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void refreshMapPictures(), pace.afterSync);
  };
  let was: string | null = null;
  const offSync = syncState.subscribe((s) => {
    // 'error' too: a photo that will not go up is no reason to leave the hikes without theirs.
    if (was === 'syncing' && (s.status === 'idle' || s.status === 'error')) soon();
    was = s.status;
  });
  if (get(syncState).lastSyncedAt) soon();
  let wifiOnly = get(photosWifiOnly);
  const offWifi = photosWifiOnly.subscribe((on) => {
    if (wifiOnly && !on) soon();
    wifiOnly = on;
  });
  const touched = () => (lastTouch = Date.now());
  const touches = ['pointerdown', 'pointermove', 'wheel', 'keydown'] as const;
  for (const t of touches) window.addEventListener(t, touched, { passive: true, capture: true });
  return () => {
    clearTimeout(timer);
    offSync();
    offWifi();
    for (const t of touches) window.removeEventListener(t, touched, { capture: true });
  };
}

/** A fresh start of the app, with waits a test can sit through. */
export function resetMapPicturesForTests(over: Partial<typeof pace> = {}): void {
  Object.assign(pace, { afterSync: 0, between: 0, quiet: 0 }, over);
  openedAt.ms = Date.now();
  drawn = asked = lastTouch = restUntil = 0;
}
