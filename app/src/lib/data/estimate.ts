/**
 * A walking time for a route no source gives one for: the app's own reckoning over the line as
 * drawn, always marked as an estimate, never set beside a guide's or a managing body's own time.
 */
import { formatDuration } from '$lib/map/trip-progress';
import { typicalS, walkS } from '$lib/map/walking-time';
import { DAY_HIKE_MAX_M } from './purposes';

const note = (walk: string) =>
  `Estimated for the line ${walk}, with the usual stops, from the times guides give for other South African ` +
  'walks. A quick hiker can take less, and a slow or large party more. No source gives a time for this route.';

/**
 * How the estimate is reckoned; `rough` null is a route nothing grades, whose time is less sure.
 * `thereAndBack`: the figures it was reckoned from are of the line walked both ways.
 */
export function estimateNote(rough: number | null, thereAndBack = false): string {
  const said = note(thereAndBack ? 'walked there and back' : 'as drawn');
  return rough === null ? `${said} Nothing says how rough it is, so it could take much longer.` : said;
}

/** About the daylight of a winter's day: a walk to allow more than this for is not a day's, and hours say nothing useful of it. */
const FULL_DAY_S = 10 * 3600;

/** To five minutes under an hour, a quarter of an hour under three, half an hour from there. */
function rounded(s: number): number {
  const step = s < 3600 ? 300 : s < 3 * 3600 ? 900 : 1800;
  return Math.max(1, Math.round(s / step)) * step;
}

/**
 * "About 6 h (estimate)", about what a guide would give; null without a climb, which
 * distance alone would understate, and for a line no one walks in a day: past Day hikes' own limit, or ten hours
 * to allow. A way down not measured is taken to be as much as the climb.
 */
export function estimatedTime(
  { distanceM, ascentM, descentM }: { distanceM: number; ascentM: number | null; descentM?: number | null },
  rough: number | null
): string | null {
  if (ascentM === null || distanceM > DAY_HIKE_MAX_M) return null;
  const ground = { distanceM, climbM: ascentM, descentM: descentM ?? ascentM };
  if (walkS(ground, rough) > FULL_DAY_S) return null;
  return `About ${formatDuration(rounded(typicalS(ground, rough)))} (estimate)`;
}
