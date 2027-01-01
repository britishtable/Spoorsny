import { derived, type Readable } from 'svelte/store';
import type { Hike } from '../data/types';
import { visibleHikes } from '../journal/store';
import { haversineM } from '../map/snap';
import { HIDDEN_END_M, type OthersHide } from '../tracks/hide-ends';
import { trackRecords, type SavedTrack } from '../tracks/store';
import { trackOf } from './summary-view';

type LonLat = [number, number];
/** Where a line starts and where it ends. */
export type Ends = [LonLat, LonLat];

/** Null when the track's points are not on this device. */
export function endsOf(track: Pick<SavedTrack, 'segments' | 'whole'> | null | undefined): Ends | null {
  const live = track?.segments.filter((s) => s.length > 0) ?? [];
  if (!live.length) return null;
  const [first, last] = [live[0][0], live[live.length - 1].at(-1)!];
  return [[first[0], first[1]], [last[0], last[1]]];
}

/**
 * Whether other hikes hide a place where the hike `self` (null: a new one) starts or ends, so that showing it here
 * gives it away. Only tracks on this device can be compared: 'unknown' when one that may matter is not.
 */
export function othersHide(ends: Ends | null, self: string | null, hikes: Hike[], tracks: SavedTrack[]): OthersHide {
  const hiding = hikes.filter((h) => h.id !== self && !h.deleted && h.hideEnds && h.line !== null);
  if (!hiding.length) return 'no';
  if (!ends) return 'unknown';
  let unsure = false;
  for (const h of hiding) {
    const theirs = endsOf(trackOf(h, tracks));
    if (!theirs) unsure = true;
    else if (theirs.some((t) => ends.some((e) => haversineM(e, t) <= HIDDEN_END_M))) return 'yes';
  }
  return unsure ? 'unknown' : 'no';
}

/** The same, of the hikes and tracks on this device. */
export const othersHideNow: Readable<(ends: Ends | null, self: string | null) => OthersHide> = derived(
  [visibleHikes, trackRecords], ([$hikes, $tracks]) => (ends: Ends | null, self: string | null) => othersHide(ends, self, $hikes, $tracks)
);
