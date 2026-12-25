/** How a drawn line's length is said, so that a card, a list and a page say one thing of it. */
import type { RouteShape } from '../hike/shape';
import type { LinePieces, PublishedLength, RouteLineStats } from './types';

/** What a length is of, where it is not simply the line walked once. */
export type LengthOf = LinePieces | 'out-and-back';

/** What the figure is of, after it: '8.4 km mapped', '7.6 km main line', '5.4 km there and back'. Nothing for a line that is the walk. */
export const LENGTH_WORDS: Record<LengthOf, string> = { apart: 'mapped', joined: 'main line', 'out-and-back': 'there and back' };

/** What a route's length is of; a walk there and back has its line in one piece (the data build sees to it). */
export const lengthOf = (r: { pieces?: LinePieces; shape?: RouteShape }): LengthOf | undefined =>
  r.pieces ?? (r.shape === 'out-and-back' ? r.shape : undefined);

/** '8.4 km mapped'; just '8.4 km' for a line that is the walk. */
export const kmOf = (m: number, of?: LengthOf) => `${(m / 1000).toFixed(1)} km${of ? ` ${LENGTH_WORDS[of]}` : ''}`;

/** A published length as its source gives it: '17 km', '4.6 km'. */
export const publishedKm = (p: PublishedLength) => `${Number((p.distanceM / 1000).toFixed(1))} km`;

/** What the plan's figures and profile are of, when they are not of the whole walk. */
export function planNote(stats: RouteLineStats | null, published?: PublishedLength): string | null {
  if (!stats?.pieces) return null;
  const drawn = stats.pieces === 'apart'
    ? 'This route is drawn in more than one piece. The figures and the profile below are for the longest piece only.'
    : `The figures and the profile below are for the main line. Another ${kmOf(stats.sideM ?? 0)} of ${published ? 'the route' : 'side paths'} is drawn on the map and not counted in them.`;
  return published ? `${drawn} The whole walk is ${publishedKm(published)}, from ${published.by}.` : drawn;
}

/** What hiking mode's line and distance left are of, when that is not all the route's card counts. */
export function hikeNote(stats: RouteLineStats | null): string | null {
  if (!stats?.pieces) return null;
  return stats.pieces === 'apart'
    ? 'This route is drawn with gaps. Hiking mode follows its longest piece only, and the distance left is to the end of that.'
    : 'Hiking mode follows the main line, without the side paths.';
}
