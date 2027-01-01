/**
 * The hike being walked in hiking mode: its progress, landmarks and notices. It is saved on the
 * phone at every step, so a reload, or Android killing the page, comes back to the same walk.
 */
import { derived, get, writable, type Readable } from 'svelte/store';
import type { Hike, JournalPlan } from '../data/types';
import {
  activeHike, deleteHike, finishHike, HIKE_TITLE_MAX, hikes, hydrate, isLocked, startHike, updateHike, viewer, visibilityOf, visibleHikes, type Finish
} from '../journal/store';
import { beforeWrite } from '../journal/db';
import { guidance } from '../map/guidance';
import { batterySaver, liveIntervalMs } from '../map/power';
import { NATIVE } from '../native/flag';
import { markOnce } from '../perf/marks';
import { startLive, stopLive } from '../position/live';
import { ROUGH_FIX_M } from '../position/route-status';
import type { Fix } from '../position/source';
import { flushTrack, startTrack, trackReady, trackState } from '../track/recorder';
import { walkedM, type TrackPoint } from '../track/track';
import { crumbAt } from './pace';
import { aheadItems, crossedBetween, freeItems, stepNotices, type AheadItem, type Candidate, type Notice, type NoticeState, type Pass } from './ahead';
import { reversedPlan, type HikePlan } from './plan';
import { canAlert, pocketAlerts, syncPocketAlerts } from './pocket';
import { claimRecording, discardRecording, fileRecording, fromBefore, recordingOwner, recordingPaused, releaseRecording, withoutLine } from './recording';
import { stepProgress, type HikeProgress } from './progress';
import { emptyRecorder } from './unsaved-track';

export interface HikeSession {
  hikeId: string;
  plan: HikePlan;
  /** The hiker's choice at Start, or since, from the record button. Only the Android app records, whatever it says. */
  record: boolean;
  startedAt: number;
  progress: HikeProgress | null;
  items: AheadItem[];
  notices: NoticeState;
  notice: Notice | null;
  /** Where the hiker has been while this page was watching, 15 m apart (5 m on a free walk), at the line's heights. */
  crumbs: TrackPoint[];
  peek: boolean;
  /** When the newest fix heard was taken. */
  lastFixAt: number | null;
}

type Saved = HikeSession;

export const HIKE_SESSION_KEY = 'ks-hike-session';
/** A longer wait than this between fixes means the page was not watching. */
const BURST_GAP_MS = 20_000;

const store = writable<Saved | null>(null);
export const hikeSession: Readable<HikeSession | null> = { subscribe: store.subscribe };

let liveToken: symbol | undefined;
let pocketWatch: (() => void) | undefined;
let ending: Promise<{ hikeId: string; passed: Pass[] }> | null = null;

function save(s: Saved): void {
  store.set(s);
  keep(s);
}

function keep(s: Saved): void {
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

/** Hands the live hike's alerts to the recorder, or clears them. Never throws, never waits. */
function syncPocket(on = get(pocketAlerts)): void {
  void syncPocketAlerts(get(store), on);
}

/** While a hike is on, turning the switch sets or clears its alerts. */
function watchPocket(): void {
  pocketWatch?.();
  let first = true;
  pocketWatch = pocketAlerts.subscribe((on) => {
    if (first) first = false;
    else syncPocket(on);
  });
}

/** The hike whose session is saved on the phone, live or not. Reads only; changes nothing. */
export function savedHikeId(): string | null {
  return saved()?.hikeId ?? null;
}

/** The way chosen for that hike when it was started in hiking mode, kept on the phone through a restart. */
export function savedPlan(hikeId: string): HikePlan | null {
  const s = saved();
  return s?.hikeId === hikeId ? s.plan : null;
}

/**
 * Starts the journal hike, live position and, in the Android app, the recording. With a hike still
 * open the journal refuses (ActiveHikeError); with a track of the hiker's own on the recorder, a hike that
 * records does not start (UnsavedTrackError).
 */
export async function beginHike(
  plan: HikePlan,
  opts: {
    routeId: string | null;
    record: boolean;
    candidates: Candidate[];
    journalPlan?: JournalPlan;
  }
): Promise<string> {
  const { routeId, record } = opts;
  const records = record && NATIVE;
  // Before anything has begun: a track of the hiker's own is theirs to save or clear first.
  if (records) await emptyRecorder();
  const hike = await startHike(routeId, opts.journalPlan, {
    // A hike with no route must have a name, or the account refuses it.
    title: routeId === null ? (plan.label.trim() || 'Hike').slice(0, HIKE_TITLE_MAX) : undefined
  });
  save({
    hikeId: hike.id,
    plan,
    record,
    // The journal's own, so that all who say how long it has been agree.
    startedAt: Date.parse(hike.startedAt ?? '') || Date.now(),
    progress: null,
    items: plan.source === 'free' ? freeItems(opts.candidates) : aheadItems(plan.coords, opts.candidates),
    notices: { shownIds: [], lastNoticeAtWalkedM: null, passed: [] },
    notice: null,
    crumbs: [],
    peek: false,
    lastFixAt: null
  });
  // Hiking mode's strip and line take the place of Navigate here's (or a followed line's).
  guidance.set(null);
  liveToken = startLive();
  if (NATIVE) watchPocket();
  try {
    if (records) {
      // Not started, it is still this hike's: paused, for Resume to try again.
      await startTrack().finally(() => claimRecording(hike.id));
      // Only now: the recorder raises the alerts from the recording's own fixes.
      syncPocket();
      // For the recorder log: how long from opening the page until a hike is recording.
      void markOnce('hiking-mode-ready');
    } else if (NATIVE) {
      // Nothing to alert from: clears what an earlier hike may have left armed.
      syncPocket();
    }
  } catch (e) {
    // The hike is under way either way; the recorder has said what went wrong.
    console.warn('hike: recording', e);
  }
  return hike.id;
}

/**
 * Carries on the paused recording of the hike under way. The Android recorder drops a hike's alerts as
 * it pauses, so hiking mode hands them over again.
 */
export async function resumeRecording(): Promise<void> {
  await startTrack();
  const s = onRecorder();
  if (NATIVE && s) void syncPocketAlerts(s, get(pocketAlerts));
}

/** The hike under way on this phone: the one in hiking mode, or else the journal's, which can hold one from the website too. */
function hikeHere(): Hike | null {
  const id = (get(store) ?? saved())?.hikeId;
  const own = get(visibleHikes).find((h) => h.id === id && h.startedAt !== null && h.finishedAt === null);
  return own ?? get(activeHike);
}

/**
 * Starts recording from the record button. During a hike under way the recording is that hike's from then on,
 * as if the hike had started it; with points from before the hike it stays the hiker's own.
 */
export async function startFromButton(): Promise<void> {
  await startTrack();
  const hike = hikeHere();
  if (!hike || fromBefore(hike, get(trackState).points)) return;
  claimRecording(hike.id);
  const s = onRecorder();
  if (!s) return;
  const recorded = { ...s, record: true };
  // Only saved on the phone, it is not opened by this.
  if (get(store)) save(recorded);
  else keep(recorded);
  void syncPocketAlerts(recorded, get(pocketAlerts));
}

/** The session of the hike on the recorder: live, or after a reload only saved on the phone. */
function onRecorder(): Saved | null {
  const s = get(store) ?? saved();
  return s && s.hikeId === recordingOwner() ? s : null;
}

/** What a pause has switched off, or null when nothing is paused. The alerts come from the recording's own fixes. */
export const pausedWords: Readable<string | null> = derived([recordingPaused, pocketAlerts, store], ([$paused, $alerts]) =>
  !$paused ? null : $alerts && canAlert(onRecorder()) ? 'Recording and pocket alerts paused' : 'Recording paused'
);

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
  let { plan, items } = s;
  let turned = false;
  // When each landmark was gone by: the fix that went past it, not the batch's arrival.
  const crossedAt = new Map<string, number>();
  // On a free walk how far is read from the crumbs: as close as the recorder's, and measured once for the batch.
  const freely = plan.source === 'free';
  for (const fix of [...fixes].sort((a, b) => a.at - b.at)) {
    if (fix.accuracy > ROUGH_FIX_M || (lastFixAt !== null && fix.at <= lastFixAt)) continue;
    lastFixAt = fix.at;
    const point = { lon: fix.lon, lat: fix.lat, at: fix.at, accuracy: fix.accuracy };
    let before = progress;
    progress = stepProgress(progress, fix, plan, now, s.progress?.doneM ?? 0);
    if (progress.reversedNow) {
      // A loop walked against its drawing: from here on the line and its landmarks go the way walked.
      plan = reversedPlan(plan);
      items = aheadItems(plan.coords, items);
      // Said once: kept, a later step that hands it back unchanged would turn the plan again.
      progress = { ...progress, reversedNow: false };
      before = { ...progress, alongM: progress.joinedAtM, furthestM: progress.joinedAtM ?? 0 };
    }
    // Along the line as it now runs.
    crumbs = crumbAt(crumbs, point, progress, plan);
    turned ||= progress.turnedNow;
    for (const item of crossedBetween(items, before, progress)) if (!crossedAt.has(item.id)) crossedAt.set(item.id, fix.at);
  }
  if (lastFixAt === s.lastFixAt || !progress) return;
  progress = { ...progress, turnedNow: turned };
  if (freely && crumbs !== s.crumbs) progress = { ...progress, doneM: walkedM(crumbs) };

  // The battery saver's fixes are further apart than a gap, with the screen on all along.
  const gap = Math.max(BURST_GAP_MS, 2 * liveIntervalMs(get(batterySaver)));
  const burst = s.lastFixAt !== null && lastFixAt! - s.lastFixAt > gap;
  // Turned round, the progress before the batch is along the line the other way.
  const from = plan === s.plan ? s.progress : { ...progress, alongM: progress.joinedAtM, furthestM: progress.joinedAtM ?? 0 };
  let step = stepNotices(s.notices, items, from, progress, now, { burst, crossedAt: (id) => crossedAt.get(id) });
  // Nothing was missed worth naming: what is close ahead of the newest fix is still news.
  if (burst && !step.notice) step = stepNotices(step.state, items, progress, progress, now, { burst: false });

  save({
    ...s,
    plan,
    items,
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

/** Takes the session off the screen and off the phone, if it is this hike's. */
function forget(hikeId: string): void {
  const live = get(store);
  // The recorder keeps the alerts even with nothing recording, and they would arm the next
  // recording. Another hike's, still on or only saved on the phone, are left alone.
  const kept = live === null ? saved() : null;
  if (NATIVE && (live === null ? kept === null || kept.hikeId === hikeId : live.hikeId === hikeId)) {
    pocketWatch?.();
    pocketWatch = undefined;
    void syncPocketAlerts(null, false);
  }
  if (live?.hikeId === hikeId) {
    store.set(null);
    stopLive(liveToken);
    liveToken = undefined;
  }
  if (saved()?.hikeId !== hikeId) return;
  try {
    globalThis.localStorage?.removeItem(HIKE_SESSION_KEY);
  } catch {
    /* blocked: nothing was saved */
  }
}

/** Back into the saved hike after a reload. False when what is saved is not this hike, or is over. */
export function restoreHike(hikeId: string): boolean {
  const hike = get(hikes).get(hikeId);
  if (hike && (hike.deleted || hike.finishedAt !== null)) {
    forget(hikeId);
    void releaseRecording(hikeId);
    return false;
  }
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
  // The recorder keeps its place in the hike when the hike id is the same.
  if (NATIVE) {
    watchPocket();
    syncPocket();
  }
  return true;
}

/** The hike is finished in the journal, but something that goes with it could not be saved. */
export class HikeFinishedError extends Error {
  constructor(readonly unsaved: 'recording' | 'answer', cause: unknown) {
    super(`The hike is finished, but its ${unsaved} was not saved.`, { cause });
    this.name = 'HikeFinishedError';
  }
}

/** What a finished hike leaves. */
export interface Finished { passed: Pass[]; plan: HikePlan | null }

const finishing = new Map<string, Promise<Finished>>();

async function finish(hikeId: string, answer: Finish): Promise<Finished> {
  // Until the hikes can be read it is not known to be over: it stays under way, to be tried again.
  await beforeWrite();
  // Just after a reload the journal may not have been read from the phone yet.
  if (!get(hikes).has(hikeId)) await hydrate();
  const hike = get(hikes).get(hikeId);
  // The journal first, so that a failed save leaves the hike running, to be tried again. A hike
  // already finished, deleted or gone altogether has nothing to finish: the session still ends,
  // so that it never holds the hiker in hiking mode.
  let open = !!hike && !hike.deleted && hike.finishedAt === null;
  const changed = {
    ...(hike && visibilityOf(hike) !== answer.visibility ? { visibility: answer.visibility } : {}),
    ...(answer.routeFirst !== undefined && answer.routeFirst !== (hike?.routeFirst ?? false) ? { routeFirst: answer.routeFirst } : {}),
    ...(answer.hideEnds !== undefined && answer.hideEnds !== hike?.hideEnds
      ? { hideEnds: answer.hideEnds, ...(answer.showEndsChosen ? { showEndsChosen: answer.showEndsChosen } : {}) } : {})
  };
  if (hike && !open && !hike.deleted && !isLocked(hike, get(viewer)) && Object.keys(changed).length) {
    // Finished by an earlier try, or on another phone, while this was being asked: the answer still counts.
    try {
      await updateHike(hikeId, changed);
    } catch (e) {
      throw new HikeFinishedError('answer', e);
    }
  }
  if (hike && !hike.deleted && recordingOwner() === hikeId) {
    // Just after the app opens its recording may not have been read yet, and would look like none.
    try {
      await trackReady();
    } catch (e) {
      throw open ? e : new HikeFinishedError('recording', e);
    }
  }
  const at = answer.at === undefined ? null : Date.parse(answer.at);
  if (open && at !== null) {
    await flushTrack();
    if (withoutLine(hike!, get(trackState), { at, locked: isLocked(hike!, get(viewer)) }) === 'apart') {
      // None of its recording can be its line: that is saved as a hike of its own, for the hiker alone to see.
      await finishHike(hikeId, answer);
      open = false;
    }
  }
  // The recording this hike started is saved as its line, which also finishes it, then or now; a failed
  // filing keeps the points and the hike running, to be tried again.
  try {
    await fileRecording(hikeId, open ? { routeId: hike!.routeId ?? null, visibility: answer.visibility, routeFirst: answer.routeFirst,
      hideEnds: answer.hideEnds ?? hike!.hideEnds, showEndsChosen: answer.showEndsChosen, at: answer.at } : null);
  } catch (e) {
    throw open ? e : new HikeFinishedError('recording', e);
  }
  const after = get(hikes).get(hikeId);
  if (open && after && !after.deleted && after.finishedAt === null) await finishHike(hikeId, answer);
  const live = get(store);
  const session = live?.hikeId === hikeId ? live : saved();
  // What was passed after it ended is no part of it, whether or not it has a line to say so.
  const passed = session?.hikeId === hikeId ? session.notices.passed.filter((p) => at === null || p.at <= at) : [];
  const plan = session?.hikeId === hikeId ? session.plan : null;
  await leaveHike(hikeId);
  return { passed, plan };
}

/** Ends hiking mode for a hike that is over, and stops the recording it started. What was recorded stays on the recorder. */
export async function leaveHike(hikeId: string): Promise<void> {
  forget(hikeId);
  await releaseRecording(hikeId);
}

/**
 * Finishes a hike however it was started: the journal hike, its session (on screen or only saved
 * on the phone) and the recording it switched on, shared as the hiker answered. Never starts live position.
 * Throws HikeFinishedError when the hike is finished but not all of it saved; anything else leaves it going.
 */
export function finishAnyHike(hikeId: string, answer: Finish): Promise<Finished> {
  let going = finishing.get(hikeId);
  if (!going) {
    going = finish(hikeId, answer).finally(() => finishing.delete(hikeId));
    finishing.set(hikeId, going);
  }
  return going;
}

/**
 * Throws away a hike under way, with its session and the line recorded for it. A failed save leaves it going,
 * and throws. One finished meanwhile (on another phone) is 'kept': this is not the way to delete that.
 */
export async function discardHike(hikeId: string): Promise<'discarded' | 'kept'> {
  await beforeWrite();
  if (!get(hikes).has(hikeId)) await hydrate();
  const hike = get(hikes).get(hikeId);
  if (hike && !hike.deleted && hike.finishedAt !== null) {
    await leaveHike(hikeId);
    return 'kept';
  }
  if (hike && !hike.deleted) await deleteHike(hikeId);
  forget(hikeId);
  try {
    // As it stood before it was deleted, which takes its times.
    await discardRecording(hike ?? { id: hikeId, startedAt: null });
  } catch (e) {
    console.warn('hike: recording', e);
  }
  return 'discarded';
}

/** Finishes the hike on screen. */
export function endHike(answer: Finish): Promise<{ hikeId: string; passed: Pass[] }> {
  if (ending) return ending;
  const s = get(store);
  if (!s) return Promise.reject(new Error('No hike to end.'));
  ending = finishAnyHike(s.hikeId, answer)
    .then(({ passed }) => ({ hikeId: s.hikeId, passed }))
    .finally(() => (ending = null));
  return ending;
}
