import { get, writable, type Readable } from 'svelte/store';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { acceptFix, RECORD_STEP_M, type TrackPoint } from './track';

/**
 * The breadcrumb track: where the hiker has walked, recorded until they stop it.
 *
 * Every accepted point is written to IndexedDB as it arrives, and the recording flag with
 * it, so a track survives Android killing the app: on the next start initTrack() loads the
 * points and, if it was recording, starts the GPS again and carries on the same track.
 *
 * Stopping is a pause: starting again carries on the same track, in a new stretch (TrackPoint.resumed).
 *
 * Known limits. Fixes Android is still holding back at a pause are lost: up to about 20 seconds of
 * walking with the screen off, a minute with the battery saver. And the break is marked in this store
 * only: Android's own copy of the track has none, so a track read back from it alone would be one line.
 */

/** Where fixes come from: the Android background service, or the browser. */
export interface TrackSource {
  /** Starts delivering fixes; resolves to a function that stops them. */
  start(
    onFix: (f: TrackPoint) => void,
    /** `ended`: the message is why the recording ended, not something it is waiting for. */
    onError: (message: string, ended?: boolean) => void,
    stepM?: number,
    /** Called when the recording was stopped outside the page (the notification's Stop). */
    onStopped?: () => void
  ): Promise<() => Promise<void>>;
  /** A source that keeps its own copy of the track (Android's recorder) empties it. */
  clear?(): Promise<void>;
  /** Changes the step of a running recording, where the source can without restarting. */
  setStep?(m: number): Promise<void>;
  /** Whether the source is recording by itself: it, not the page's note, knows. */
  recording?(): Promise<boolean>;
  /** Hands over what a source that keeps its own copy has stored and not yet given, recording or not. */
  catchUp?(onFix: (f: TrackPoint) => void): Promise<void>;
}

/** A spot the hiker marked, with an optional note. */
export interface Waypoint {
  id: number;
  lon: number;
  lat: number;
  at: number;
  note: string;
}

interface TrackDB extends DBSchema {
  points: { key: number; value: TrackPoint };
  meta: { key: string; value: unknown };
  waypoints: { key: number; value: Omit<Waypoint, 'id'> };
}

export interface TrackState {
  recording: boolean;
  points: TrackPoint[];
  problem: string | null;
  /** False until the saved track has been read: whether it was recording is not known before. */
  ready?: boolean;
}

const state = writable<TrackState>({ recording: false, points: [], problem: null, ready: false });
export const trackState: Readable<TrackState> = { subscribe: state.subscribe };

let dbPromise: Promise<IDBPDatabase<TrackDB>> | null = null;
const db = () =>
  (dbPromise ??= openDB<TrackDB>('kaapspoor-track', 2, {
    upgrade(d, oldVersion) {
      if (oldVersion < 1) {
        d.createObjectStore('points', { autoIncrement: true });
        d.createObjectStore('meta');
      }
      if (oldVersion < 2) d.createObjectStore('waypoints', { autoIncrement: true });
    }
  }));

const wpStore = writable<Waypoint[]>([]);
export const waypoints: Readable<Waypoint[]> = { subscribe: wpStore.subscribe };

async function loadWaypoints(): Promise<void> {
  const d = await db();
  const tx = d.transaction('waypoints');
  const list: Waypoint[] = [];
  for (let c = await tx.store.openCursor(); c; c = await c.continue()) list.push({ id: c.key as number, ...c.value });
  wpStore.set(list);
}

/** Marks a spot; resolves to its id. */
export async function addWaypoint(w: { lon: number; lat: number; at: number; note?: string }): Promise<number> {
  const id = (await (await db()).add('waypoints', { lon: w.lon, lat: w.lat, at: w.at, note: w.note ?? '' })) as number;
  await loadWaypoints();
  return id;
}

export async function noteWaypoint(id: number, note: string): Promise<void> {
  const d = await db();
  const w = await d.get('waypoints', id);
  if (!w) return;
  await d.put('waypoints', { ...w, note }, id);
  await loadWaypoints();
}

export async function deleteWaypoint(id: number): Promise<void> {
  await (await db()).delete('waypoints', id);
  await loadWaypoints();
}

let source: TrackSource | null = null;
let stop: (() => Promise<void>) | null = null;
let points: TrackPoint[] = [];
// Recording was started again after a pause, and no point has come since. Kept on disk too.
let resumed = false;
// Writes in arrival order; flushTrack() waits for the queue.
let writes: Promise<unknown> = Promise.resolve();

// Metres between recorded points: 5, or 40 with the battery saver on.
let stepM = RECORD_STEP_M;

function onFix(fix: TrackPoint): void {
  if (!acceptFix(points, fix, stepM)) return;
  const point: TrackPoint = resumed && points.length ? { ...fix, resumed: true } : fix;
  resumed = false;
  why = null;
  points = [...points, point];
  state.update((s) => ({ ...s, points, problem: null }));
  writes = writes.then(async () => {
    const tx = (await db()).transaction(['points', 'meta'], 'readwrite');
    await Promise.all([
      tx.objectStore('points').add(point),
      ...(point.resumed ? [tx.objectStore('meta').put(false, 'resumed')] : []),
      tx.done
    ]);
  }).catch(() => {});
}

// Why the recording ended, if its source said.
let why: string | null = null;

function onError(message: string, ended = false): void {
  if (ended) why = message;
  state.update((s) => ({ ...s, problem: message }));
}

/**
 * The recording was stopped outside the page: there is no watch left to stop. Why it stopped goes on being
 * said; what it was waiting for does not.
 */
function onStopped(): void {
  stop = null;
  state.update((s) => ({ ...s, recording: false, problem: why }));
  writes = writes.then(async () => (await db()).put('meta', false, 'recording')).catch(() => {});
}

// The GPS start in flight: a second start while Android's permission dialog is open must
// not open a second watch.
let starting: Promise<void> | null = null;

function beginWatch(): Promise<void> {
  if (!source || stop) return Promise.resolve();
  const s = source;
  // Refused, or stopped, before it had started: there is no watch to stop, and the next start opens one.
  let over = false;
  starting ??= s.start(onFix, onError, stepM, () => {
    over = true;
    onStopped();
  }).then((stopFn) => {
    if (!over) stop = stopFn;
    starting = null;
  }, (e) => {
    starting = null;
    throw e;
  });
  return starting;
}

/** Changes the recording step; a running recording restarts its GPS watch with it. */
export async function setTrackStep(m: number): Promise<void> {
  if (m === stepM) return;
  stepM = m;
  // A watch still starting was asked for the old step: wait for it, then restart it.
  if (starting) await starting.catch(() => {});
  if (!stop) return;
  if (source?.setStep) {
    // The Android recorder changes its step as it runs: no gap, and one log for the walk.
    await source.setStep(m).catch(() => {});
    return;
  }
  const s = stop;
  stop = null;
  try {
    await s();
  } catch {
    // The old watch may linger; the step filter on each fix still applies the new step.
  }
  if (get(state).recording) await beginWatch();
}

/** Loads the saved track and, if it was recording when the app last ran, resumes it. */
export function initTrack(s: TrackSource): Promise<void> {
  // Where pages are built there is no recorder, and it would be said to have been read in every page built after.
  if (typeof window === 'undefined') return Promise.resolve();
  if (source) return Promise.resolve(); // once per app run: the Android start-up, or the web map's first mount
  source = s;
  // Read or not, there is then nothing more to wait for.
  const reading = loadTrack(s).finally(() => state.update((st) => ({ ...st, ready: true })));
  connected(reading.catch(() => {}));
  return reading;
}

/** What is on the recorder is not known, so nothing may be recorded over it. */
export class TrackNotReadError extends Error {
  constructor() {
    super("Spoorsny couldn't read its recorder, so nothing has started. Close the app and open it again.");
    this.name = 'TrackNotReadError';
  }
}

/** The app connects the recorder a moment after its page shows, later on a slow phone; this long is never. */
export const CONNECT_MS = 10_000;
let connected: (reading: Promise<void>) => void;
const connection = new Promise<{ reading: Promise<void> }>((done) => (connected = (reading) => done({ reading })));
// The saved track has been read, whatever came of starting it again.
let known = false;

/**
 * Waits until what is on the recorder is known: a page is there to be tapped before that, and an empty
 * recorder and one not read yet look the same. Throws TrackNotReadError when it cannot be known.
 */
export async function trackReady(): Promise<void> {
  let timer: ReturnType<typeof setTimeout>;
  const never = new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new TrackNotReadError()), CONNECT_MS)));
  const { reading } = await Promise.race([connection, never]).finally(() => clearTimeout(timer));
  // To its end: a recording that was on is started again after it has been read, and must not be half way.
  await reading;
  if (!known) throw new TrackNotReadError();
}

async function loadTrack(s: TrackSource): Promise<void> {
  const d = await db();
  points = await d.getAll('points');
  resumed = (await d.get('meta', 'resumed')) === true;
  let recording = (await d.get('meta', 'recording')) === true;
  if (s.recording) {
    // A source that records by itself knows better than the page's note: it may have been
    // stopped from its notification, or be running still, while the page was not.
    const really = await s.recording().catch(() => recording);
    if (really !== recording) await d.put('meta', really, 'recording');
    recording = really;
  }
  // Paused from outside the page while it was gone: what was recorded until then.
  if (!recording) await s.catchUp?.(onFix).catch(() => {});
  state.set({ recording, points, problem: null, ready: true });
  known = true;
  await loadWaypoints();
  if (recording) await beginWatch();
}

/** Says why nothing is being recorded, wherever the recorder's problem is shown. */
export function sayNotStarted(e: unknown): void {
  const problem = e instanceof TrackNotReadError ? e.message : "Recording couldn't start. Try again.";
  state.update((s) => ({ ...s, problem }));
}

export function clearProblem(): void {
  state.update((s) => ({ ...s, problem: null }));
}

/**
 * Starts recording, or carries a paused track on in a new stretch. Never before what is on the recorder is
 * known. Throws when it could not, and has then said so: every start there is comes through here.
 */
export async function startTrack(): Promise<void> {
  const before = get(state).recording;
  try {
    await start();
  } catch (e) {
    if (!before && get(state).recording) {
      state.update((s) => ({ ...s, recording: false }));
      await db().then((d) => d.put('meta', false, 'recording')).catch(() => {});
    }
    sayNotStarted(e);
    throw e;
  }
}

async function start(): Promise<void> {
  await trackReady();
  const d = await db();
  if (!get(state).recording) {
    // Whatever is still to come from before the pause goes before the break.
    await source?.catchUp?.(onFix).catch(() => {});
    if (points.length) {
      resumed = true;
      await d.put('meta', true, 'resumed');
    }
  }
  await d.put('meta', true, 'recording');
  why = null;
  state.update((s) => ({ ...s, recording: true, problem: null }));
  await beginWatch();
}

/** Stops recording and keeps the track: starting again carries it on. Throws when it could not, and has then said that it goes on. */
export async function stopTrack(): Promise<void> {
  try {
    await (await db()).put('meta', false, 'recording');
    // Asked while the GPS is still starting: wait for it, or it would run on with nothing to stop it.
    if (starting) await starting.catch(() => {});
    const s = stop;
    stop = null;
    await s?.().catch((e) => {
      // Still there to be stopped at the next try.
      stop = s;
      throw e;
    });
  } catch (e) {
    if (get(state).recording) {
      state.update((s) => ({ ...s, problem: "Recording couldn't pause, so it is still on. Try again." }));
      await db().then((d) => d.put('meta', true, 'recording')).catch(() => {});
    }
    throw e;
  }
  await source?.catchUp?.(onFix).catch(() => {});
  state.update((st) => ({ ...st, recording: false, problem: null }));
}

/** Empties the track. Recording, if on, carries on into the empty track. */
export async function clearTrack(): Promise<void> {
  await writes;
  await source?.clear?.().catch(() => {});
  const d = await db();
  await d.clear('points');
  await d.put('meta', false, 'resumed');
  resumed = false;
  points = [];
  state.update((s) => ({ ...s, points }));
}

/** Waits until every accepted point is on disk. */
export async function flushTrack(): Promise<void> {
  await writes;
}
