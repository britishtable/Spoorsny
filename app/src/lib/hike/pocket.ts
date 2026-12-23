/**
 * Alerts in your pocket: the Android recorder vibrates and notifies near a landmark or off the
 * route, from its own fixes, with the screen off. The page only hands it the hike; it never
 * vibrates or notifies itself.
 */
import { get, writable, type Writable } from 'svelte/store';
import { NATIVE } from '../native/flag';
import { TrackRecorder, type AlertsPayload } from '../native/track-recorder-plugin';
import { BACK_ON_M, OFF_ROUTE_M } from '../position/route-status';
import { NOTICE_FAR_M, NOTICE_NEAR_M, NOTICE_SPACING_M, noticeRank, type AheadItem } from './ahead';
import type { HikePlan } from './plan';
import { TURN_END_M, TURN_FALL_M } from './progress';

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

/** What the recorder needs for this hike's alerts, with hiking mode's own distances and ranks. */
export function alertPayload(hikeId: string, plan: HikePlan, items: AheadItem[]): AlertsPayload {
  return {
    hikeId,
    line: plan.coords.map(([lon, lat]) => [lon, lat] as [number, number]),
    outAndBack: plan.shape === 'out-and-back',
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

/**
 * Sets the recorder's alerts for a recorded hike with a line when `on`; otherwise clears them.
 * Only in the Android app. Never throws: an alert must never stop a hike.
 */
export async function syncPocketAlerts(
  session: { hikeId: string; plan: HikePlan; items: AheadItem[]; record: boolean } | null,
  on: boolean
): Promise<void> {
  if (!NATIVE) return;
  try {
    if (on && session?.record && session.plan.coords.length >= 2) {
      await TrackRecorder.setAlerts(alertPayload(session.hikeId, session.plan, session.items));
    } else {
      await TrackRecorder.clearAlerts();
    }
  } catch (e) {
    console.warn('hike: pocket alerts', e);
  }
}
