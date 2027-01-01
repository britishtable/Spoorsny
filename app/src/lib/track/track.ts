import { formatDistance } from '$lib/map/profile';
import type { TrackPt } from '$lib/tracks/gpx';
import { walkedTrack } from '$lib/tracks/walked';

/** One recorded point of the breadcrumb track. `at` is the fix's own time, in ms. */
export interface TrackPoint {
  lon: number;
  lat: number;
  at: number;
  accuracy: number;
  /** Height in metres, when the GPS gave one. */
  alt?: number;
  /** How far along the line of the hike it was taken, where it was on it. */
  alongM?: number;
  /** The first point after a pause: nothing is known of the ground between the last one and it. */
  resumed?: true;
}

export const MIN_STEP_M = 15;
/**
 * The step the recorder keeps. At 15 m it cut the corners off every zigzag: an 8.3 km walk up a steep
 * path was kept as 7.3 km.
 */
export const RECORD_STEP_M = 5;
export const MAX_ACCURACY_M = 30;

function metres(a: TrackPoint, b: TrackPoint): number {
  const R = 6371008.8;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Whether a fix belongs on the track: good enough (within 30 m), far enough on from the last
 * point (`stepM`), and newer than it. Background fixes arrive in late batches, sometimes twice.
 */
export function acceptFix(track: TrackPoint[], fix: TrackPoint, stepM = MIN_STEP_M): boolean {
  if (!(fix.accuracy <= MAX_ACCURACY_M)) return false;
  const last = track[track.length - 1];
  if (!last) return true;
  return fix.at > last.at && metres(last, fix) >= stepM;
}

/** The track as the stretches between its pauses. */
export function trackSegments<P extends Pick<TrackPoint, 'resumed'>>(track: P[]): P[][] {
  const out: P[][] = [];
  for (const p of track) {
    if (p.resumed || !out.length) out.push([]);
    out[out.length - 1].push(p);
  }
  return out;
}

/** The recording as the segments of a line. A stretch of one point is no line, as in a file (gpx.ts); kept only where there is nothing else. */
export function lineSegments(track: TrackPoint[]): TrackPt[][] {
  const segments = trackSegments(track).map((s) => s.map((p): TrackPt => [p.lon, p.lat, p.alt ?? null, p.at]));
  const lines = segments.filter((s) => s.length >= 2);
  return lines.length ? lines : segments;
}

/** Whether there is anything to draw or to save: a stretch of two points or more. */
export function hasLine(track: TrackPoint[]): boolean {
  return track.some((p, i) => i > 0 && !p.resumed);
}

/** The ground recorded; what was walked during a pause is not known, so not counted. */
export function trackDistanceM(track: TrackPoint[]): number {
  let d = 0;
  for (let i = 1; i < track.length; i++) if (!track[i].resumed) d += metres(track[i - 1], track[i]);
  return d;
}

function duration(ms: number): string {
  const min = Math.round(ms / 60_000);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}

/** The ground walked, as a saved track says it. */
export const walkedM = (track: TrackPoint[]): number =>
  walkedTrack(trackSegments(track).map((s) => s.map((p) => [p.lon, p.lat, null, p.at]))).distanceM;

/** "6.2 km · 3 h 10": distance walked and time from the first point to the last, pauses and all, as its hike says it. */
export function trackSummary(track: TrackPoint[]): string {
  const span = hasLine(track) ? track[track.length - 1].at - track[0].at : 0;
  return `${formatDistance(walkedM(track))} · ${duration(span)}`;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The track as GPX 1.1, a segment for each stretch between pauses, with each point's own time. */
export function toGpx(
  track: TrackPoint[],
  name: string,
  marks: { id?: number; lon: number; lat: number; at: number; note: string }[] = []
): string {
  const wpts = marks
    .map((w) => `<wpt lat="${w.lat}" lon="${w.lon}"><time>${new Date(w.at).toISOString()}</time><name>${esc(w.note || 'Marked spot')}</name></wpt>`)
    .join('\n  ');
  const segs = trackSegments(track)
    .map((s) => {
      const pts = s
        .map((p) => `<trkpt lat="${p.lat}" lon="${p.lon}">${p.alt != null ? `<ele>${Math.round(p.alt)}</ele>` : ''}<time>${new Date(p.at).toISOString()}</time></trkpt>`)
        .join('\n      ');
      return `<trkseg>\n      ${pts}\n    </trkseg>`;
    })
    .join('\n    ');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Spoorsny" xmlns="http://www.topografix.com/GPX/1/1">
  ${wpts}
  <trk>
    <name>${esc(name)}</name>
    ${segs}
  </trk>
</gpx>
`;
}
