import type { RouteShape } from '../hike/shape';

export interface WalkStats {
  distanceM: number;
  ascentM: number | null;
  descentM?: number | null;
}

/**
 * What a walk over a line comes to. A route data/route-shapes.json gives as there and back is its line
 * twice: the way back climbs what the way out dropped. Any other walk is its line.
 */
export function wholeWalk<T extends WalkStats>(line: T, shape: RouteShape | undefined): T {
  if (shape !== 'out-and-back') return line;
  const { distanceM, ascentM, descentM } = line;
  const climb = ascentM === null || descentM == null ? null : ascentM + descentM;
  return { ...line, distanceM: distanceM * 2, ascentM: climb, descentM: climb };
}
