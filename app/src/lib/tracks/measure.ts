import type { Hike, OwnRoute } from '$lib/data/types';
import type { Points } from '$lib/library/move';
import type { ParsedTrack } from './gpx';
import { walkedTrack } from './walked';

const whole = (n: number | null) => (n === null ? null : Math.round(n));

export interface Measured {
  /** Along the segments; a gap between two is not walked. */
  distanceM: number;
  /** Null with no heights. */
  ascentM: number | null;
  /** Null with no times. ms. */
  startedAt: number | null;
  endedAt: number | null;
  /** [west, south, east, north] */
  bbox: [number, number, number, number];
  /** Null with no times. */
  movingS: number | null;
}

/** When the first and the last point were taken; null where none says. */
export function timesOf(segments: ParsedTrack['segments']): Pick<Measured, 'startedAt' | 'endedAt'> {
  let startedAt: number | null = null;
  let endedAt: number | null = null;
  for (const segment of segments) {
    for (const [, , , time] of segment) {
      if (time === null) continue;
      startedAt = startedAt === null ? time : Math.min(startedAt, time);
      endedAt = endedAt === null ? time : Math.max(endedAt, time);
    }
  }
  return { startedAt, endedAt };
}

/** What a line comes to, worked out from its points. */
export function measure(t: Pick<ParsedTrack, 'segments'> & { mapHeights?: (number | null)[][] }): Measured {
  const { distanceM, ascentM, movingS } = walkedTrack(t.segments, t.mapHeights);
  const bbox: Measured['bbox'] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const segment of t.segments) {
    for (const [lon, lat] of segment) {
      bbox[0] = Math.min(bbox[0], lon);
      bbox[1] = Math.min(bbox[1], lat);
      bbox[2] = Math.max(bbox[2], lon);
      bbox[3] = Math.max(bbox[3], lat);
    }
  }
  return { distanceM, ascentM: whole(ascentM), ...timesOf(t.segments), bbox, movingS: whole(movingS) };
}

/** A line as a hike takes it: the hike's own fields for it, and what is written in the same transaction. */
export interface TakenLine {
  fields: Pick<Hike, 'line' | 'distanceM' | 'ascentM' | 'movingS' | 'measuredOn' | 'visible'>;
  points?: Points;
  routes?: OwnRoute[];
  routesGone?: string[];
}

/** A line new to this device, for a hike to take: on the map, and still to go up. `fileId` is that hike's id. */
export function newLine(fileId: string, t: ParsedTrack, source: 'recorded' | 'imported'): TakenLine {
  const { distanceM, ascentM, movingS, startedAt, endedAt, bbox } = measure(t);
  return {
    fields: { line: { fileId, source, startedAt, endedAt, bbox, uploaded: false }, distanceM, ascentM, movingS, visible: true },
    points: { id: fileId, segments: t.segments, marks: t.marks }
  };
}
