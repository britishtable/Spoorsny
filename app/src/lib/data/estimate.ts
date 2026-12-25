/**
 * A walking time for a route no source gives one for: the app's own reckoning over the line as
 * drawn, always marked as an estimate, never set beside a guide's or a managing body's own time.
 */
import { formatDuration } from '$lib/map/trip-progress';
import { walkS } from '$lib/map/walking-time';
import { DAY_HIKE_MAX_M } from './purposes';

const note = (walk: string) =>
  `Estimated for the line ${walk}, with the usual stops: about 20 minutes a km, and more for climbs, ` +
  'ways down and rough ground. No source gives a time for this route.';

/**
 * How the estimate is reckoned; `rough` null is a route nothing grades, whose time is less sure.
 * `thereAndBack`: the figures it was reckoned from are of the line walked both ways.
 */
export function estimateNote(rough: number | null, thereAndBack = false): string {
  const said = note(thereAndBack ? 'walked there and back' : 'as drawn');
  return rough === null ? `${said} Nothing says how rough it is, so it could take much longer.` : said;
}

const TEN_MIN_S = 600;

/** About the daylight of a winter's day: a walk that takes longer is not a day's, and hours say nothing useful of it. */
const FULL_DAY_S = 10 * 3600;

/**
 * "≈ 2 h 10 (estimate)", up to the next ten minutes; null without a climb, which distance alone
 * would understate, and for a line no one walks in a day: past Day hikes' own limit, or ten hours. A way down not measured is taken to be as much as the climb.
 */
export function estimatedTime(
  { distanceM, ascentM, descentM }: { distanceM: number; ascentM: number | null; descentM?: number | null },
  rough: number | null
): string | null {
  if (ascentM === null || distanceM > DAY_HIKE_MAX_M) return null;
  const s = walkS({ distanceM, climbM: ascentM, descentM: descentM ?? ascentM }, rough);
  if (s > FULL_DAY_S) return null;
  return `≈ ${formatDuration(Math.ceil(s / TEN_MIN_S) * TEN_MIN_S)} (estimate)`;
}
