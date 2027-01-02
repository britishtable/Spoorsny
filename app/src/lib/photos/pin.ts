import type { TrackPt } from '$lib/tracks/gpx';
import { haversineM } from '$lib/map/snap';

/** Where a photo sits on its hike's line, and how far along the line that is. */
export interface Pin {
  lon: number;
  lat: number;
  alongM: number;
}

/**
 * A photo taken this long before the first point, or after the last, still pins at that end: where the end is the
 * recording's own. At an end the hiker moved, what was taken outside it is not of the hike (Marks).
 */
export const PIN_TIME_SLACK_MS = 10 * 60_000;
/** Where the hiker set the hike to start and end on its recording, in ms; null at an end that is the recording's own. */
export interface Marks {
  from: number | null;
  to: number | null;
}
/** A photo's own position pins it only when it's this close to the line. */
export const PIN_PLACE_MAX_M = 100;

const M_PER_DEG = 111_320;

const round1 = (m: number) => Math.round(m * 10) / 10;

/** Metres walked to each point, counted along the segments only: the gap between two segments isn't walked. */
function alongs(segments: TrackPt[][]): number[][] {
  let total = 0;
  return segments.map((seg) =>
    seg.map((p, i) => {
      if (i > 0) total += haversineM([seg[i - 1][0], seg[i - 1][1]], [p[0], p[1]]);
      return total;
    }),
  );
}

interface Timed {
  s: number;
  i: number;
  t: number;
}

/**
 * The point the hiker was at when the photo was taken, interpolated between the two points either side. `segments` are
 * the hike's part of its recording and `marks` what cut them so: a photo from outside a mark has no place on the hike.
 */
export function pinByTime(segments: TrackPt[][], takenAtMs: number, marks?: Marks | null): Pin | null {
  const timed: Timed[] = [];
  segments.forEach((seg, s) =>
    seg.forEach((p, i) => {
      if (p[3] != null) timed.push({ s, i, t: p[3] });
    }),
  );
  if (timed.length === 0) return null;
  timed.sort((a, b) => a.t - b.t);
  const along = alongs(segments);
  const pinAt = ({ s, i }: { s: number; i: number }): Pin => ({
    lon: segments[s][i][0],
    lat: segments[s][i][1],
    alongM: round1(along[s][i]),
  });

  const first = timed[0];
  const last = timed[timed.length - 1];
  const from = marks?.from ?? null;
  const to = marks?.to ?? null;
  if (takenAtMs < (from ?? first.t - PIN_TIME_SLACK_MS) || takenAtMs > (to ?? last.t + PIN_TIME_SLACK_MS)) return null;
  if (takenAtMs <= first.t) return pinAt(first);
  if (takenAtMs >= last.t) return pinAt(last);

  let k = 0;
  while (timed[k + 1].t < takenAtMs) k++;
  const a = timed[k];
  const b = timed[k + 1];
  if (b.t === takenAtMs) return pinAt(b);
  if (a.s !== b.s) {
    // In a gap between two segments (a pause in recording): the nearer end, in time.
    return takenAtMs - a.t <= b.t - takenAtMs ? pinAt(a) : pinAt(b);
  }
  const f = b.t === a.t ? 0 : (takenAtMs - a.t) / (b.t - a.t);
  const target = along[a.s][a.i] + f * (along[b.s][b.i] - along[a.s][a.i]);
  return positionAt(segments[a.s], along[a.s], Math.min(a.i, b.i), Math.max(a.i, b.i), target);
}

/** The point `target` metres along, between points `from` and `to` of one segment. */
function positionAt(seg: TrackPt[], along: number[], from: number, to: number, target: number): Pin {
  for (let j = from; j < to; j++) {
    if (along[j + 1] >= target) {
      const len = along[j + 1] - along[j];
      const f = len === 0 ? 0 : (target - along[j]) / len;
      return {
        lon: seg[j][0] + f * (seg[j + 1][0] - seg[j][0]),
        lat: seg[j][1] + f * (seg[j + 1][1] - seg[j][1]),
        alongM: round1(target),
      };
    }
  }
  return { lon: seg[to][0], lat: seg[to][1], alongM: round1(along[to]) };
}

/** The nearest point on the line, when it's within PIN_PLACE_MAX_M. */
export function pinByPlace(segments: TrackPt[][], lon: number, lat: number): Pin | null {
  const kx = M_PER_DEG * Math.cos((lat * Math.PI) / 180);
  const ky = M_PER_DEG;
  const along = alongs(segments);
  let best: { d: number; pin: Pin } | null = null;
  segments.forEach((seg, s) => {
    seg.forEach((p, i) => {
      const q = i + 1 < seg.length ? seg[i + 1] : p;
      if (i + 1 >= seg.length && seg.length > 1) return;
      const ax = (p[0] - lon) * kx;
      const ay = (p[1] - lat) * ky;
      const dx = (q[0] - p[0]) * kx;
      const dy = (q[1] - p[1]) * ky;
      const len2 = dx * dx + dy * dy;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
      const d = Math.hypot(ax + t * dx, ay + t * dy);
      if (!best || d < best.d) {
        const next = i + 1 < seg.length ? along[s][i + 1] : along[s][i];
        best = {
          d,
          pin: {
            lon: p[0] + t * (q[0] - p[0]),
            lat: p[1] + t * (q[1] - p[1]),
            alongM: round1(along[s][i] + t * (next - along[s][i])),
          },
        };
      }
    });
  });
  const found = best as { d: number; pin: Pin } | null;
  return found && found.d <= PIN_PLACE_MAX_M ? found.pin : null;
}

/**
 * By time first, then by place; null when neither works. One with a time outside an end that the hiker moved has no
 * place on the hike, wherever it was: the account gives others none for it either (SharedHikeService).
 */
export function pinFor(
  segments: TrackPt[][],
  takenAtMs: number | null,
  place: { lon: number; lat: number } | null,
  marks?: Marks | null,
): Pin | null {
  if (!segments.some((s) => s.length > 0)) return null;
  if (takenAtMs != null) {
    const pin = pinByTime(segments, takenAtMs, marks);
    if (pin) return pin;
    if ((marks?.from != null && takenAtMs < marks.from) || (marks?.to != null && takenAtMs > marks.to)) return null;
  }
  return place ? pinByPlace(segments, place.lon, place.lat) : null;
}
