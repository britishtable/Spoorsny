/**
 * Feeds the hike session its fixes: each live fix as it comes, and, when the screen comes back on,
 * the recorder's points from while it was off, all at once, so the session sees one burst and
 * never replays the notices one by one. Live position stops while the page is hidden (live.ts);
 * the Android recorder does not.
 */
import { get } from 'svelte/store';
import { livePosition } from '../position/live';
import type { Fix } from '../position/source';
import { trackState } from '../track/recorder';
import { hikeSession, onFixes } from './session.svelte';

/**
 * After the screen comes on, live fixes wait this long for the recorder's late batch. Live position
 * restarts on the flip, so its first fix is stamped now: fed first, it would leave the whole batch
 * behind it, already too old to count.
 */
export const SCREEN_ON_HOLD_MS = 3000;

export function feedHike(): () => void {
  let lastAt = -Infinity;
  let stopped = false;
  // How far into the recorder's points has been read: they only grow, until a new track.
  let cursor = 0;
  // Live fixes held since the screen came on; null when not holding.
  let held: Fix[] | null = null;
  let holdTimer: ReturnType<typeof setTimeout> | undefined;

  const take = (fixes: Fix[]) => {
    const s = get(hikeSession);
    if (!s || stopped) return;
    const fresh = fixes.filter((f) => f.at > lastAt && f.at >= s.startedAt).sort((a, b) => a.at - b.at);
    if (!fresh.length) return;
    lastAt = fresh[fresh.length - 1].at;
    onFixes(fresh, Date.now());
  };
  /** The recorder's points not read yet. */
  const unread = (): Fix[] => {
    const points = get(trackState).points;
    if (points.length < cursor) cursor = 0;
    const out = points.slice(cursor);
    cursor = points.length;
    return out;
  };
  const hasNewer = () => {
    const points = get(trackState).points;
    if (points.length < cursor) cursor = 0;
    for (let i = cursor; i < points.length; i++) if (points[i].at > lastAt) return true;
    return false;
  };
  /** The recorder's new points and any held live fixes, in one go. */
  const release = () => {
    clearTimeout(holdTimer);
    const live = held ?? [];
    held = null;
    take([...unread(), ...live]);
  };
  const visible = () => document.visibilityState === 'visible';

  take(unread());
  const offLive = livePosition.subscribe((p) => {
    if (!p.fix) return;
    if (held) held.push(p.fix);
    else take([p.fix]);
  });
  // The recorder's late batch may land after the screen came on: points that arrive together are
  // read once they have all arrived, as one batch.
  let queued = false;
  const offTrack = trackState.subscribe(() => {
    if (queued || !visible()) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      if (!held) take(unread());
      else if (hasNewer()) release();
    });
  });
  const onVisibility = () => {
    if (!visible()) {
      if (held) release();
      return;
    }
    if (hasNewer()) return release();
    held = [];
    clearTimeout(holdTimer);
    holdTimer = setTimeout(release, SCREEN_ON_HOLD_MS);
  };
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    stopped = true;
    clearTimeout(holdTimer);
    offLive();
    offTrack();
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
