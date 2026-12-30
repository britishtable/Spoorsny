import { get } from 'svelte/store';
import type { Hike } from '$lib/data/types';
import { deleteHike, isLocked, LockedHikeError, viewer, visibleHikes } from '$lib/journal/store';
import { deleteTrack, loadTracks } from '$lib/tracks/store';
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
 * Deletes a hike with the line it owns: the line first, so that one left behind is never taken for a route to
 * follow or a walk still without a hike. Safe to ask again after a failure.
 */
export async function deleteHikeAndLine(hike: Hike): Promise<void> {
  // Until they are read, a hike with a line is not known to have one.
  await loadTracks();
  const line = get(ownHikes).find((o) => o.hike.id === hike.id)?.line ?? null;
  const twin = madeForSameLine(hike, line?.id ?? null);
  const going = twin ? [twin, hike] : [hike];
  if (going.some((h) => isLocked(h, get(viewer)))) throw new LockedHikeError();
  if (line) await deleteTrack(line.id);
  try {
    for (const h of going) await deleteHike(h.id);
  } catch (e) {
    throw line ? new OnlyLineDeletedError(e) : e;
  }
}
