import { get } from 'svelte/store';
import { getAllHikes } from '$lib/journal/db';
import { adoptHike, hikes, journalLoaded, viewer } from '$lib/journal/store';
import { loadTracks, trackRecords } from '$lib/tracks/store';
import { adoptionOf, library } from './rule';

/**
 * Makes the hikes the moving rule says are missing: one for each recording without a hike, that only
 * the hiker sees. A recording that runs past the end of its hike gets one of its own too, and that
 * hike is left as it is: with the line it would show others the way home.
 *
 * Signed in, only for after a sync has read the account's hikes and tracks: until then a hike not
 * here may be there. Makes nothing before the device's own hikes have been read.
 */
export async function adoptRecordings(): Promise<{ adopted: number }> {
  const me = get(viewer);
  if (!get(journalLoaded)) return { adopted: 0 };
  await loadTracks();
  // The hikes count as loaded even when reading them failed: one on the device and not in memory would
  // be made again, over what the hiker wrote in it.
  const onDevice = await getAllHikes();
  const known = get(hikes);
  if (onDevice.some((h) => !known.has(h.id))) return { adopted: 0 };

  // Another account's recordings wait for it: made now, their hikes would be the wrong person's. Its
  // hikes are looked at all the same, for the lines they own.
  const tracks = get(trackRecords).filter((t) => t.owner === null || t.owner === me);
  const { adopt, pair } = library([...known.values()], tracks);
  const split = new Set(pair.map((p) => p.trackId));
  let adopted = 0;
  for (const a of [...adopt, ...tracks.filter((t) => split.has(t.id)).map(adoptionOf)]) {
    // Signed in or out meanwhile: the hikes would be someone else's.
    if (get(viewer) !== me) break;
    await adoptHike(a);
    adopted++;
  }
  return { adopted };
}
