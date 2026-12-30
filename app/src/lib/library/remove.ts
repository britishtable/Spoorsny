import { derived, get, type Readable } from 'svelte/store';
import type { Hike } from '$lib/data/types';
import { deleteHike, isLocked, LockedHikeError, viewer, visibleHikes } from '$lib/journal/store';
import { deleteTrack, loadTracks, trackRecords } from '$lib/tracks/store';
import { ownHikes } from './store';

/** The hike's line was deleted and the hike was not: asked again, the rest of it goes. */
export class OnlyLineDeletedError extends Error {
  constructor(cause: unknown) {
    super("The line is deleted, but the hike couldn't be.", { cause });
    this.name = 'OnlyLineDeletedError';
  }
}

/**
 * The viewer's other hike made for the same recording, under the recording's id: the lists hide it beside
 * this one, and would show it once this one is gone. A line already deleted, by a try that failed halfway, is
 * known by the id the hike still has of it, unless another hike has it too.
 */
function madeForSameLine(hike: Hike, lineId: string | null): Hike | null {
  const others = get(visibleHikes).filter((h) => h.id !== hike.id);
  const id = lineId ?? (others.some((h) => h.id !== hike.trackId && h.trackId === hike.trackId) ? null : hike.trackId);
  return others.find((h) => h.id === id) ?? null;
}

/**
 * The id of the line that goes with a hike when it is deleted; null when none does. That is the line it owns,
 * or the one it points at where that has not come down from the account yet: left, it would arrive as a walk
 * without a hike, or a route to follow. Never one that another of the viewer's hikes points at, which has it
 * from then on; a hidden one made for the recording is no reason to keep it.
 */
export const lineToGo: Readable<(hike: Hike) => string | null> = derived(
  [ownHikes, visibleHikes, trackRecords, viewer],
  ([$own, $visible, $records, $viewer]) => (hike: Hike) => {
    let id = $own.find((o) => o.hike.id === hike.id)?.line?.id ?? null;
    // Only an account has a line this device has not seen.
    if (id === null && (hike.owner ?? $viewer) !== null && !$records.some((t) => t.id === hike.trackId)) id = hike.trackId;
    return $visible.some((h) => h.id !== hike.id && h.id !== id && h.trackId === id) ? null : id;
  }
);

/**
 * Deletes a hike with the line it owns: the line first, so that one left behind is never taken for a route to
 * follow or a walk still without a hike. Safe to ask again after a failure.
 */
export async function deleteHikeAndLine(hike: Hike): Promise<void> {
  // Until they are read, a hike with a line is not known to have one.
  await loadTracks();
  const line = get(lineToGo)(hike);
  const twin = madeForSameLine(hike, get(ownHikes).find((o) => o.hike.id === hike.id)?.line?.id ?? null);
  const going = twin ? [twin, hike] : [hike];
  if (going.some((h) => isLocked(h, get(viewer)))) throw new LockedHikeError();
  if (line !== null) await deleteTrack(line, hike.owner ?? get(viewer));
  try {
    for (const h of going) await deleteHike(h.id);
  } catch (e) {
    throw line !== null ? new OnlyLineDeletedError(e) : e;
  }
}
