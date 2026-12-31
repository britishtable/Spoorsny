/**
 * Hiking mode with no route: the time and distance walked, the track, the landmarks near the
 * hiker and when to turn back for dark. Started only by asking for it.
 */
import { get } from 'svelte/store';
import { ActiveHikeError } from '../journal/store';
import type { Landmark } from '../map/landmarks';
import { currentRegion, isInRegion, regionAt, regionById } from '../map/region';
import { livePosition } from '../position/live';
import { hikeCandidates } from './notables';
import type { HikePlan } from './plan';
import { notMoved } from './not-moved';
import { beginHike } from './session.svelte';
import { UnsavedTrackError } from './unsaved-track';
import { TrackNotReadError } from '../track/recorder';

export const FREE_WALK_LABEL = 'Free walk';

/** The region the hiker is in, or the one on the map when the phone has no fix or is outside all. */
function regionId(): string {
  const fix = get(livePosition).fix;
  const found = fix ? regionAt(fix) : null;
  return found && fix && isInRegion(fix, found) ? found.id : get(currentRegion).id;
}

/**
 * Begins a free walk and gives its hike id, or the reason it could not (`unsaved`: a track of the hiker's own
 * is on the recorder, to be saved or cleared first). The region's own landmarks
 * are read first, for what is near; without signal the walk starts without them.
 */
export async function startFreeWalk(
  readLandmarks: (regionId: string) => Promise<Landmark[]>
): Promise<{ hikeId: string } | { error: string } | { unsaved: true }> {
  const region = regionId();
  // The map's landmarks and their write-ups are its region's: the walk's, then.
  if (get(currentRegion).id !== region) currentRegion.set(regionById(region));
  let own: Landmark[] = [];
  try {
    own = await readLandmarks(region);
  } catch {
    // the walk goes on without them
  }
  const plan: HikePlan = { source: 'free', routeIds: [], label: FREE_WALK_LABEL, shape: null, coords: [], regionId: region };
  try {
    const candidates = await hikeCandidates([], async () => null, own, []);
    return { hikeId: await beginHike(plan, { routeId: null, record: true, candidates }) };
  } catch (e) {
    if (e instanceof UnsavedTrackError) return { unsaved: true };
    console.error('hike: could not start a free walk', e);
    return { error: notMoved(e) ?? (e instanceof ActiveHikeError ? "You're already on a hike." : e instanceof TrackNotReadError ? e.message : "Couldn't start the walk on this device.") };
  }
}
