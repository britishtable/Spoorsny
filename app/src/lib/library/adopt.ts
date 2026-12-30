import { get, writable, type Readable } from 'svelte/store';
import { session } from '$lib/account/session';
import { getAllHikes, getMeta, setMeta } from '$lib/journal/db';
import { adoptHike, hikes, journalLoaded, viewer } from '$lib/journal/store';
import { beingSaved } from '$lib/tracks/being-saved';
import { loadTracks, trackRecords } from '$lib/tracks/store';
import { adoptionOf, library, type Adoption } from './rule';

/**
 * How long a recording is left, from when this device first saw it with no hike, before it is given
 * one. The phone that saved it sends the track before the hike that points at it, so this one can pull
 * the one without the other; and when it was saved says nothing, as it may have waited for signal.
 */
const GRACE_MS = 10 * 60_000;
/** When this device first saw each recording that has no hike, by its id. Kept on the device, never sent. */
const SINCE_KEY = 'unownedSince';
type Since = Record<string, number>;

const next = writable<number | null>(null);
/** When (ms) the first of the recordings still in that wait has waited long enough; null when none is. The sync runs again then (sync/sync.ts). */
export const nextAdoption: Readable<number | null> = { subscribe: next.subscribe };

/** The hikes the rule says are missing, for recordings of `me` or of no account. */
function missing(me: string | null): Adoption[] {
  // Another account's recordings wait for it: made now, their hikes would be the wrong person's. Its
  // hikes are looked at all the same, for the lines they own.
  const tracks = get(trackRecords).filter((t) => (t.owner === null || t.owner === me) && !beingSaved(t.id));
  const { adopt, pair } = library([...get(hikes).values()], tracks);
  const split = new Set(pair.map((p) => p.trackId));
  return [...adopt, ...tracks.filter((t) => split.has(t.id)).map(adoptionOf)];
}

/** Those seen without a hike for long enough. Notes the ones new here, and forgets those that are no longer without. */
async function waited(me: string | null, now: number): Promise<Adoption[]> {
  const before = (await getMeta<Since>(SINCE_KEY)) ?? {};
  const found = missing(me);
  // Never later than now, or a clock put back would keep it waiting.
  const since: Since = Object.fromEntries(found.map(({ id }) => [id, Math.min(before[id] ?? now, now)]));
  const ids = Object.keys(since);
  if (ids.length !== Object.keys(before).length || ids.some((id) => since[id] !== before[id])) await setMeta(SINCE_KEY, since);
  const waiting = ids.map((id) => since[id]).filter((at) => now - at <= GRACE_MS);
  next.set(waiting.length ? Math.min(...waiting) + GRACE_MS : null);
  return found.filter(({ id }) => now - since[id] > GRACE_MS);
}

/**
 * Makes the hikes the moving rule says are missing: one for each recording without a hike, that only
 * the hiker sees. A recording that runs past the end of its hike gets one of its own too, and that
 * hike is left as it is: with the line it would show others the way home.
 *
 * Signed in, only for after a sync has read the account's hikes and tracks: until then a hike not
 * here may be there. Makes nothing before the device's own hikes have been read. A recording first
 * seen just now (unless told not to `wait`), or still being saved, is left for a later run.
 */
export async function adoptRecordings(now = Date.now(), wait = true): Promise<{ adopted: number }> {
  const me = get(viewer);
  if (!get(journalLoaded)) return { adopted: 0 };
  await loadTracks();
  const due = wait ? await waited(me, now) : missing(me);
  if (!due.length) return { adopted: 0 };
  // The hikes count as loaded even when reading them failed: one on the device and not in memory would
  // be made again, over what the hiker wrote in it.
  const onDevice = await getAllHikes();
  if (onDevice.some((h) => !get(hikes).has(h.id))) return { adopted: 0 };

  let adopted = 0;
  for (const a of due) {
    // Signed in or out meanwhile: the hikes would be someone else's.
    if (get(viewer) !== me) break;
    // Given a hike meanwhile.
    if ([...get(hikes).values()].some((h) => !h.deleted && h.trackId === a.trackId)) continue;
    await adoptHike(a);
    adopted++;
  }
  return { adopted };
}

/**
 * At app start, once the sign-in and the hikes have been read, and after what may leave a recording without a hike:
 * an import, or a save whose hike could not be written. With a session it does nothing: the sync
 * adopts, once it has pulled. Without one there is no wait: no other device can send a hike.
 */
export async function adoptWhenSignedOut(): Promise<void> {
  if (!get(session)) await adoptRecordings(Date.now(), false);
}
