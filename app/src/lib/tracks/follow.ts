import type { Point3 } from '$lib/map/profile';
import { profileStretches, type SavedTrack } from './store';

type Segments = Pick<SavedTrack, 'segments' | 'mapHeights' | 'whole'>;

/** The line to follow: the track's segments in order, end to end, or all of it backwards. */
export function followCoords(t: Segments, reverse: boolean): Point3[] {
  const line = profileStretches(t).flat();
  return reverse ? line.reverse() : line;
}

/**
 * The gaps between a track's segments, each a straight hop from one segment's end to the
 * next one's start in the direction walked. Nobody recorded what lies between: the map draws
 * these dashed.
 */
export function hops(t: Segments, reverse: boolean): [[number, number], [number, number]][] {
  const out: [[number, number], [number, number]][] = [];
  for (let i = 1; i < t.segments.length; i++) {
    const from = t.segments[i - 1][t.segments[i - 1].length - 1];
    const to = t.segments[i][0];
    out.push(reverse ? [[to[0], to[1]], [from[0], from[1]]] : [[from[0], from[1]], [to[0], to[1]]]);
  }
  return reverse ? out.reverse() : out;
}
