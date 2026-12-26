/**
 * Whether the hike under way looks forgotten, as time passes: the banner then asks about it, and the
 * map no longer counts it as a hike that is on. One answer for both.
 */
import { derived, get, readable, writable, type Readable } from 'svelte/store';
import { activeHike, isForgotten, now } from './store';

/** The time, to the minute. */
export const clock: Readable<string> = readable(now(), (set) => {
  set(now());
  const t = setInterval(() => set(now()), 60_000);
  return () => clearInterval(t);
});

const STILL_ON = 'spoorsny.stillOn.';
function stillOnAt(id: string): string | null {
  try { return globalThis.localStorage?.getItem(STILL_ON + id) ?? null; } catch { return null; }
}
const said = writable(0); // bumped when the hiker says they're still on it

export const forgotten: Readable<boolean> = derived([activeHike, clock, said], ([$hike, $clock]) =>
  $hike !== null && isForgotten($hike, $clock, stillOnAt($hike.id))
);

/** The hiker says they're still on this hike: it is not asked about again for as long. */
export function sayStillOn(id: string): void {
  try { globalThis.localStorage?.setItem(STILL_ON + id, get(clock)); } catch { /* asked again sooner */ }
  said.update((n) => n + 1);
}
