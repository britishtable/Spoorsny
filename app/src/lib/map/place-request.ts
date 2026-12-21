import { writable } from 'svelte/store';

import type { PlaceEntry } from './places';

/**
 * A place the map has been asked to show: the search's pick of a landmark, a name on the map or a park. MapView goes
 * there and opens the place's card once the map for that region is up, then clears the request.
 */
export interface PlaceRequest {
  name: string;
  kind: string;
  lon: number;
  lat: number;
  /** Height in metres, where the map has one. */
  ele?: number;
  regionId: string;
  /** A park, forest or garden: the whole of it is shown, with its card. */
  park?: PlaceEntry;
}

export const placeRequest = writable<PlaceRequest | null>(null);

/**
 * What to do with a pending request: go there, wait for the region's landmarks, or drop it because the
 * region it was for has been left (it must not open on some later return to that region).
 */
export function placeFate(req: PlaceRequest, regionId: string, landmarksOf: string | null): 'go' | 'wait' | 'drop' {
  if (req.regionId !== regionId) return 'drop';
  return landmarksOf === req.regionId ? 'go' : 'wait';
}
