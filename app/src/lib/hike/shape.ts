/** Whether a walk comes back to where it started. */
import { haversineM } from '../map/snap';
import type { Point3 } from '../map/profile';

export type RouteShape = 'loop' | 'out-and-back' | 'one-way';

export const ROUTE_SHAPES: readonly RouteShape[] = ['loop', 'out-and-back', 'one-way'];

/** A line ending this close to its start is a loop. */
export const LOOP_CLOSE_M = 200;

/**
 * The shape of a route data/route-shapes.json says nothing about, read from its line. A line cannot
 * say it is one-way: an end away from the start is as often where the walker turns round.
 */
export function inferShape(coords: Point3[]): RouteShape {
  if (coords.length < 2) return 'out-and-back';
  const [a, b] = [coords[0], coords[coords.length - 1]];
  return haversineM([a[0], a[1]], [b[0], b[1]]) <= LOOP_CLOSE_M ? 'loop' : 'out-and-back';
}
