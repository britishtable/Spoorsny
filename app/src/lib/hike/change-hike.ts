import { get } from 'svelte/store';
import type { Hike } from '../data/types';
import { setSummary, updateHike } from '../journal/store';
import { loadTracks, trackRecords, type SavedTrack } from '../tracks/store';
import { summaryAfterHideEnds, summaryNow, trackOf } from './summary-view';

/**
 * Saves changes to a hike, its summary with them when they hide or show its ends: hiding the ends takes them out
 * of it, and showing them puts back the line, though never a time once hidden. Worked out before anything is
 * saved, and when hiding, saved first: a failure then leaves the hike as it was, never hidden with its summary
 * still showing the ends.
 */
export async function changeHike(hike: Hike, patch: Parameters<typeof updateHike>[1], tracks?: SavedTrack[]): Promise<void> {
  // Showing them is only the hiker's own doing: the store keeps them hidden otherwise.
  const changed = patch.hideEnds !== undefined && patch.hideEnds !== hike.hideEnds && (patch.hideEnds || patch.showEndsChosen);
  if (!changed || !hike.summary) return updateHike(hike.id, patch);
  if (!tracks) await loadTracks();
  const track = trackOf(hike, tracks ?? get(trackRecords));
  const next = summaryAfterHideEnds({ ...hike, ...patch }, summaryNow(hike, track)!, track);
  if (next && patch.hideEnds) await setSummary(hike.id, next);
  await updateHike(hike.id, patch);
  if (next && !patch.hideEnds) await setSummary(hike.id, next);
}
