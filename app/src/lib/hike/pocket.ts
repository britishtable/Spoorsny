/**
 * Alerts in your pocket: the Android recorder vibrates and notifies near a landmark or off the
 * route, from its own fixes, with the screen off. The page only hands it the hike; it never
 * vibrates or notifies itself.
 */
import { get, writable, type Writable } from 'svelte/store';
import { NATIVE } from '../native/flag';
import type { AlertSeed, AlertsPayload } from '../native/track-recorder-plugin';
import { BACK_ON_M, OFF_ROUTE_M } from '../position/route-status';
import { NOTICE_FAR_M, NOTICE_NEAR_M, NOTICE_SPACING_M, noticeRank, type AheadItem, type NoticeState } from './ahead';
import type { HikePlan } from './plan';
import { TURN_END_M, TURN_FALL_M, type HikeProgress } from './progress';

/** What of hiking mode's notices the recorder starts from. */
type Shown = Pick<NoticeState, 'shownIds' | 'lastNoticeAtWalkedM'>;

const KEY = 'ks-pocket-alerts';

function initial(): boolean {
  try {
    return globalThis.localStorage?.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

const chosen = writable<boolean>(initial());

/** Off until the hiker turns it on. Saved only when set, so the default is never stored as their choice. */
export const pocketAlerts: Writable<boolean> = {
  subscribe: chosen.subscribe,
  set(on) {
    try {
      globalThis.localStorage?.setItem(KEY, on ? '1' : '0');
    } catch {
      /* not remembered */
    }
    chosen.set(on);
  },
  update(change) {
    pocketAlerts.set(change(get(chosen)));
  }
};

/**
 * Where hiking mode is, for the recorder to start from when the alerts are turned on mid-hike.
 * Null before the hiker is on the line (or on a free walk): the recorder then starts afresh.
 */
export function alertSeed(progress: HikeProgress | null | undefined, notices: Shown | null | undefined): AlertSeed | null {
  if (!progress || (progress.phase !== 'out' && progress.phase !== 'back')) return null;
  if (progress.alongM === null || progress.joinedAtM === null) return null;
  return {
    phase: progress.phase,
    alongM: progress.alongM,
    furthestM: progress.furthestM,
    joinedAtM: progress.joinedAtM,
    off: progress.off,
    shownIds: [...(notices?.shownIds ?? [])],
    lastNoticeAtWalkedM: notices?.lastNoticeAtWalkedM ?? null,
    ...(progress.netM != null ? { netM: progress.netM } : {}),
    ...(progress.phase === 'back' && progress.backM != null ? { backM: progress.backM } : {})
  };
}

/**
 * What the recorder needs for this hike's alerts, with hiking mode's own distances and ranks, and
 * where hiking mode already is when it has started.
 */
export function alertPayload(
  hikeId: string,
  plan: HikePlan,
  items: AheadItem[],
  progress?: HikeProgress | null,
  notices?: Shown | null
): AlertsPayload {
  const seed = alertSeed(progress, notices);
  return {
    ...(seed ? { seed } : {}),
    hikeId,
    line: plan.coords.map(([lon, lat]) => [lon, lat] as [number, number]),
    outAndBack: plan.shape === 'out-and-back',
    loop: plan.shape === 'loop',
    items: items.map((i) => ({ id: i.id, name: i.name, alongM: i.alongM, side: i.side, rank: noticeRank(i) })),
    settings: {
      noticeNearM: NOTICE_NEAR_M,
      noticeFarM: NOTICE_FAR_M,
      spacingM: NOTICE_SPACING_M,
      offRouteM: OFF_ROUTE_M,
      backOnM: BACK_ON_M,
      turnEndM: TURN_END_M,
      turnFallM: TURN_FALL_M
    }
  };
}

/** The plugin is loaded only in the app, so that the web build has no Capacitor in it. */
async function recorderPlugin() {
  if (NATIVE) return import('../native/track-recorder-plugin');
  throw new Error('no recorder on the web');
}

/** Whether a hike can have alerts: one that is recorded, along a line. A free walk has none of its own. */
export function canAlert(session: { plan: HikePlan; record: boolean } | null | undefined): boolean {
  return !!session?.record && session.plan.source !== 'free' && session.plan.coords.length >= 2;
}

/**
 * Sets the recorder's alerts for a recorded hike along a line when `on`; otherwise clears them.
 * Only in the Android app. Never throws: an alert must never stop a hike.
 */
export async function syncPocketAlerts(
  session: {
    hikeId: string;
    plan: HikePlan;
    items: AheadItem[];
    record: boolean;
    progress?: HikeProgress | null;
    notices?: Shown;
  } | null,
  on: boolean
): Promise<void> {
  if (!NATIVE) return;
  try {
    // The module is awaited, never the plugin itself, as that answers to `then`.
    const { TrackRecorder } = await recorderPlugin();
    if (on && session && canAlert(session)) {
      await TrackRecorder.setAlerts(
        alertPayload(session.hikeId, session.plan, session.items, session.progress, session.notices)
      );
    } else {
      await TrackRecorder.clearAlerts();
    }
  } catch (e) {
    console.warn('hike: pocket alerts', e);
  }
}
