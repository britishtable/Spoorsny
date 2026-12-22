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
  const take = (fixes: Fix[]) => {
    const s = get(hikeSession);
    if (!s) return;
    const fresh = fixes.filter((f) => f.at > lastAt && f.at >= s.startedAt);
    if (!fresh.length) return;
    lastAt = Math.max(...fresh.map((f) => f.at));
    onFixes(fresh, Date.now());
  };
  const recorded = () => take(get(trackState).points);

  recorded();
  const offLive = livePosition.subscribe((p) => {
    if (p.fix) take([p.fix]);
  });
  const onVisibility = () => {
    if (document.visibilityState === 'visible') recorded();
  };
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    offLive();
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
