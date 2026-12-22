/**
 * The hike being walked in hiking mode: its progress, landmarks and notices. It is saved on the
 * phone at every step, so a reload, or Android killing the page, comes back to the same walk.
 */
import { get, writable, type Readable } from 'svelte/store';
import type { JournalPlan } from '../data/types';
import { activeHike, finishHike, HIKE_TITLE_MAX, hikes, hydrate, startHike } from '../journal/store';
import { batterySaver, liveIntervalMs } from '../map/power';
import { NATIVE } from '../native/flag';
import { startLive, stopLive } from '../position/live';
import { ROUGH_FIX_M } from '../position/route-status';
import type { Fix } from '../position/source';
import { startTrack, stopTrack, trackState } from '../track/recorder';
import { acceptFix, trackDistanceM, type TrackPoint } from '../track/track';
import { aheadItems, stepNotices, type AheadItem, type Candidate, type Notice, type NoticeState, type Pass } from './ahead';
import type { HikePlan } from './plan';
import { stepProgress, type HikeProgress } from './progress';

export interface HikeSession {
  hikeId: string;
  plan: HikePlan;
  /** The hiker's choice at Start. Only the Android app records, whatever it says. */
  record: boolean;
  startedAt: number;
  progress: HikeProgress | null;
  items: AheadItem[];
  notices: NoticeState;
  notice: Notice | null;
  /** Where the hiker has been while this page was watching, 15 m apart. */
  crumbs: TrackPoint[];
  peek: boolean;
}

interface Saved extends HikeSession {
  lastFixAt: number | null;
  /** This session started the recording, so ending it stops the recording. */
  startedRecording: boolean;
}

export const HIKE_SESSION_KEY = 'ks-hike-session';
/** A longer wait than this between fixes means the page was not watching. */
const BURST_GAP_MS = 20_000;

const store = writable<Saved | null>(null);
export const hikeSession: Readable<HikeSession | null> = { subscribe: store.subscribe };

let liveToken: symbol | undefined;
let ending: Promise<{ hikeId: string; passed: Pass[] }> | null = null;

function save(s: Saved): void {
  store.set(s);
  try {
    globalThis.localStorage?.setItem(HIKE_SESSION_KEY, JSON.stringify(s));
  } catch {
    // Full or blocked: the hike goes on, it just would not survive a reload.
  }
}

function saved(): Saved | null {
  try {
    const s = JSON.parse(globalThis.localStorage?.getItem(HIKE_SESSION_KEY) ?? 'null') as Saved | null;
    const whole = s && typeof s.hikeId === 'string' &&
      [s.plan?.coords, s.items, s.crumbs, s.notices?.shownIds, s.notices?.passed].every(Array.isArray);
    return whole ? s : null;
  } catch {
    return null;
  }
}

/**
 * Starts the journal hike, live position and, in the Android app, the recording. With a hike still
 * open the journal refuses (ActiveHikeError) unless `endOpen`.
 */
export async function beginHike(
  plan: HikePlan,
  opts: {
    routeId: string | null;
    record: boolean;
    candidates: Candidate[];
    journalPlan?: JournalPlan;
    endOpen?: boolean;
  }
): Promise<string> {
  const { routeId, record } = opts;
  const before = get(store) ?? saved();
  const closing = opts.endOpen ? get(activeHike)?.id : undefined;
  const hike = await startHike(routeId, opts.journalPlan, {
    endOpen: opts.endOpen,
    // A hike with no route must have a name, or the account refuses it.
    title: routeId === null ? (plan.label.trim() || 'Hike').slice(0, HIKE_TITLE_MAX) : undefined
  });
  const records = record && NATIVE;
  // A recording started by the hike being closed is this one's to stop; the hiker's own is not.
  const inherited = !!before && before.hikeId === closing && before.startedRecording;
  save({
    hikeId: hike.id,
    plan,
    record,
    startedAt: Date.now(),
    progress: null,
    items: aheadItems(plan.coords, opts.candidates),
    notices: { shownIds: [], lastNoticeAtWalkedM: null, passed: [] },
    notice: null,
    crumbs: [],
    peek: false,
    lastFixAt: null,
    startedRecording: records && (inherited || !get(trackState).recording)
  });
  liveToken = startLive();
  try {
    if (records) await startTrack();
    else if (inherited) await stopTrack();
  } catch (e) {
    // The hike is under way either way; the recorder shows its own problem.
    console.warn('hike: recording', e);
  }
  return hike.id;
}

/** The notice to show when a step brought no new one. */
function stillShown(notice: Notice | null, notices: NoticeState, now: number): Notice | null {
  if (notice?.kind === 'passed' && now >= notice.until) return null;
  if (notice?.kind === 'close' && notices.passed.some((p) => p.id === notice.item.id)) return null;
  return notice;
}

/**
 * Fixes that arrived together: each moves the progress on, then there is at most one notice, for
 * the whole way from before them to after. Rough and already seen fixes change nothing.
 */
export function onFixes(fixes: Fix[], now: number): void {
  const s = get(store);
  if (!s) return;
  let lastFixAt = s.lastFixAt;
  let progress = s.progress;
  let crumbs = s.crumbs;
  let turned = false;
  for (const fix of [...fixes].sort((a, b) => a.at - b.at)) {
    if (fix.accuracy > ROUGH_FIX_M || (lastFixAt !== null && fix.at <= lastFixAt)) continue;
    lastFixAt = fix.at;
    const point = { lon: fix.lon, lat: fix.lat, at: fix.at, accuracy: fix.accuracy };
    if (acceptFix(crumbs, point)) crumbs = [...crumbs, point];
    progress = stepProgress(progress, fix, s.plan, now, s.plan.source === 'free' ? trackDistanceM(crumbs) : 0);
    turned ||= progress.turnedNow;
  }
  if (lastFixAt === s.lastFixAt || !progress) return;
  progress = { ...progress, turnedNow: turned };

  // The battery saver's fixes are further apart than a gap, with the screen on all along.
  const gap = Math.max(BURST_GAP_MS, 2 * liveIntervalMs(get(batterySaver)));
  const burst = s.lastFixAt !== null && lastFixAt! - s.lastFixAt > gap;
  let step = stepNotices(s.notices, s.items, s.progress, progress, now, { burst });
  // Nothing was missed worth naming: what is close ahead of the newest fix is still news.
  if (burst && !step.notice) step = stepNotices(step.state, s.items, progress, progress, now, { burst: false });

  save({
    ...s,
    progress,
    crumbs,
    lastFixAt,
    notices: step.state,
    notice: step.notice ?? stillShown(s.notice, step.state, now)
  });
}

/** Called for every live fix. */
export function onFix(fix: Fix, now: number): void {
  onFixes([fix], now);
}

export function setPeek(on: boolean): void {
  const s = get(store);
  if (s) save({ ...s, peek: on });
}

export function dismissNotice(): void {
  const s = get(store);
  if (s) save({ ...s, notice: null });
}

/** Back into the saved hike after a reload. False when what is saved is not this hike. */
export function restoreHike(hikeId: string): boolean {
  let s = get(store);
  if (s?.hikeId !== hikeId) {
    s = saved();
    if (s?.hikeId !== hikeId) return false;
    save({
      ...s,
      // Said when it happened; not again.
      progress: s.progress && { ...s.progress, turnedNow: false },
      notice: stillShown(s.notice, s.notices, Date.now())
    });
  }
  // The recording is not started again: the Android recorder never stopped.
  liveToken = startLive();
  return true;
}

async function finish(s: Saved): Promise<{ hikeId: string; passed: Pass[] }> {
  // Just after a reload the journal may not have been read from the phone yet.
  if (!get(hikes).has(s.hikeId)) await hydrate();
  const hike = get(hikes).get(s.hikeId);
  // The journal first, so that a failed save leaves the hike running, to be tried again. A hike
  // finished from the banner, deleted or gone altogether has nothing to finish: the session still
  // ends, so that it never holds the hiker in hiking mode.
  if (hike && !hike.deleted && hike.finishedAt === null) await finishHike(s.hikeId);
  const last = get(store) ?? s;
  store.set(null);
  try {
    globalThis.localStorage?.removeItem(HIKE_SESSION_KEY);
  } catch {
    /* blocked: nothing was saved */
  }
  stopLive(liveToken);
  liveToken = undefined;
  if (s.startedRecording) await stopTrack().catch((e) => console.warn('hike: recording', e));
  return { hikeId: s.hikeId, passed: last.notices.passed };
}

/** Finishes the journal hike and stops live position and any recording this session started. */
export function endHike(): Promise<{ hikeId: string; passed: Pass[] }> {
  if (ending) return ending;
  const s = get(store);
  if (!s) return Promise.reject(new Error('No hike to end.'));
  ending = finish(s).finally(() => (ending = null));
  return ending;
}
