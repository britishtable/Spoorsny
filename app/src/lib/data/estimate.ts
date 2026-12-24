/**
 * A walking time for a route no source gives one for: the app's own reckoning over the line as
 * drawn, always marked as an estimate, never set beside a guide's or a managing body's own time.
 */
import { formatDuration } from '$lib/map/trip-progress';
import { walkS } from '$lib/map/walking-time';

const NOTE =
  'Estimated for the line as drawn, with the usual stops: about 20 minutes a km, and more for climbs, ' +
  'ways down and rough ground. No source gives a time for this route.';

/** How the estimate is reckoned; `rough` null is a route nothing grades, whose time is less sure. */
export function estimateNote(rough: number | null): string {
  return rough === null ? `${NOTE} Nothing says how rough it is, so it could take much longer.` : NOTE;
}

const TEN_MIN_S = 600;

/**
 * "≈ 2 h 10 (estimate)", up to the next ten minutes; null without a climb, which distance alone
 * would understate. A way down not measured is taken to be as much as the climb.
 */
export function estimatedTime(
  { distanceM, ascentM, descentM }: { distanceM: number; ascentM: number | null; descentM?: number | null },
  rough: number | null
): string | null {
  if (ascentM === null) return null;
  const s = walkS({ distanceM, climbM: ascentM, descentM: descentM ?? ascentM }, rough);
  return `≈ ${formatDuration(Math.ceil(s / TEN_MIN_S) * TEN_MIN_S)} (estimate)`;
}
