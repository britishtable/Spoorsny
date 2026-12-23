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

export function feedHike(): () => void {
  let lastAt = -Infinity;
  let stopped = false;
  const take = (fixes: Fix[]) => {
    const s = get(hikeSession);
    if (!s || stopped) return;
    const fresh = fixes.filter((f) => f.at > lastAt && f.at >= s.startedAt);
    if (!fresh.length) return;
    for (const f of fresh) lastAt = Math.max(lastAt, f.at);
    onFixes(fresh, Date.now());
  };
  const recorded = () => take(get(trackState).points);
  const visible = () => document.visibilityState === 'visible';

  recorded();
  const offLive = livePosition.subscribe((p) => {
    if (p.fix) take([p.fix]);
  });
  // The recorder's late batch may land after the screen came on: points that arrive together are
  // read once they have all arrived, as one batch.
  let queued = false;
  const offTrack = trackState.subscribe(() => {
    if (queued || !visible()) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      recorded();
    });
  });
  const onVisibility = () => {
    if (visible()) recorded();
  };
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    stopped = true;
    offLive();
    offTrack();
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
