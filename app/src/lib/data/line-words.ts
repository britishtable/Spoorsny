/** How a drawn line's length is said, so that a card, a list and a page say one thing of it. */
import type { LinePieces, PublishedLength, RouteLineStats } from './types';

/** What the figure is of, after it: '8.4 km mapped', '7.6 km main line'. Nothing for a line that is the walk. */
export const PIECE_WORDS: Record<LinePieces, string> = { apart: 'mapped', joined: 'main line' };

/** '8.4 km mapped'; just '8.4 km' for a line that is the walk. */
export const kmOf = (m: number, pieces?: LinePieces) => `${(m / 1000).toFixed(1)} km${pieces ? ` ${PIECE_WORDS[pieces]}` : ''}`;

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
