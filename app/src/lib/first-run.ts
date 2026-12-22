/**
 * First run: three screens a new hiker sees once, on the home page. What Spoorsny is, their area
 * (and in the app its map), and why location is asked. A shared link opened first lands where it
 * points; first run waits until the home page is next opened.
 */
import { livePosition, startLive, stopLive } from '$lib/position/live';

export const FIRST_RUN_KEY = 'ks-first-run-done';

/**
 * On the bare home page only, and only until it has been done (or skipped) once. A shared
 * home-page link (an area, or a purpose) lands where it points, like any other shared link.
 */
export function shouldShowFirstRun(path: string, stored: string | null, search?: URLSearchParams): boolean {
  if (search?.has('area') || search?.has('for')) return false;
  return (path === '/' || path === '') && stored === null;
}

/** Marks first run done on this device, whichever way it ended. */
export function finishFirstRun(): void {
  try {
    localStorage.setItem(FIRST_RUN_KEY, '1');
  } catch {
    /* blocked storage: there is nothing to remember it in, and the layout then never shows it */
  }
}

/** How long the system prompt is given before the watch it started is let go anyway. */
const ASK_MS = 60_000;

/**
 * The system location prompt, on the hiker's tap: it starts the position watch, which is what
 * asks, and stops that watch again once the prompt is answered (a position, or a refusal). The
 * GPS then runs only when the hiker turns it on from the map, as always. If they have since
 * turned it on themselves, the watch is theirs and this stop is ignored (stopLive's token).
 */
export function askForLocation(): void {
  const token = startLive();
  let done = false;
  let unsubscribe: (() => void) | null = null;
  const end = () => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    unsubscribe?.();
    stopLive(token);
  };
  const timer = setTimeout(end, ASK_MS);
  unsubscribe = livePosition.subscribe((p) => {
    if (p.fix || (p.problem && p.problem !== 'unavailable')) end();
  });
  if (done) unsubscribe();
}
