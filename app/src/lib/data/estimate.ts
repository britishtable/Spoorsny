/**
 * A walking time for a route no source gives one for: Naismith's rule over the line as drawn,
 * always marked as an estimate, never set beside a guide's or a managing body's own time.
 */
import { formatDuration, naismithS } from '$lib/map/trip-progress';

export const ESTIMATE_NOTE =
  "Estimated by Naismith's rule for the line as drawn: an hour per 5 km plus an hour per 600 m of climb, " +
  'with no stops. No source gives a time for this route; scrambles and rough ground take longer.';

/** "≈ 2 h 10 (estimate)"; null without a climb, which distance alone would understate. */
export function estimatedTime(distanceM: number, ascentM: number | null): string | null {
  if (ascentM === null) return null;
  return `≈ ${formatDuration(naismithS(distanceM, ascentM))} (estimate)`;
}
