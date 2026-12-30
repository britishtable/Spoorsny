import { writable } from 'svelte/store';

import type { PlaceEntry } from './places';
import { regionContaining } from './region';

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

/**
 * A place asked for by the address, `?place=<name>&kind=<kind>&at=<lat>,<lon>`: a link from outside the
 * app to a spot on the map (the games link each hole's flag). Null unless the address names a place and
 * a position inside one of the regions. The name is only ever shown as text.
 */
export function placeFromUrl(url: URL): PlaceRequest | null {
  const name = (url.searchParams.get('place') ?? '').trim();
  const at = /^(-?\d{1,2}(?:\.\d{1,7})?),(-?\d{1,3}(?:\.\d{1,7})?)$/.exec(url.searchParams.get('at') ?? '');
  if (!name || name.length > 80 || !at) return null;
  const lat = Number(at[1]), lon = Number(at[2]);
  const region = regionContaining(lon, lat);
  if (!region) return null;
  const kind = url.searchParams.get('kind') ?? '';
  return { name, kind: /^[a-z_]{1,24}$/.test(kind) ? kind : 'place', lon, lat, regionId: region.id };
}
