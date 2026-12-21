import type { TrackPt } from './gpx';

const M_PER_DEG = 111_320;

/** Distance in metres from p to the segment a–b, all on a flat plane. */
function offLine(p: [number, number], a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Douglas–Peucker on one segment, without recursion: a 50,000-point walk would blow the stack. */
function keep(flat: [number, number][], toleranceM: number): boolean[] {
  const kept = new Array<boolean>(flat.length).fill(false);
  kept[0] = kept[flat.length - 1] = true;
  const stack: [number, number][] = [[0, flat.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop()!;
    let worst = -1;
    let at = -1;
    for (let i = from + 1; i < to; i++) {
      const d = offLine(flat[i], flat[from], flat[to]);
      if (d > worst) { worst = d; at = i; }
    }
    if (at !== -1 && worst > toleranceM) {
      kept[at] = true;
      stack.push([from, at], [at, to]);
    }
  }
  return kept;
}

/**
 * The track's shape for the server's map: Douglas–Peucker per segment in metres, on a plane
 * around the track's mean latitude. Segments under two points are dropped; the tolerance
 * doubles until the whole line fits in `maxPoints`.
 */
export function simplify(segments: TrackPt[][], toleranceM = 5, maxPoints = 2000): [number, number][][] {
  const usable = segments.filter((s) => s.length >= 2);
  const all = usable.flat();
  if (all.length === 0) return [];
  const meanLat = all.reduce((sum, p) => sum + p[1], 0) / all.length;
  const kx = M_PER_DEG * Math.cos((meanLat * Math.PI) / 180);
  const flat = usable.map((s) => s.map((p): [number, number] => [p[0] * kx, p[1] * M_PER_DEG]));

  let tolerance = toleranceM;
  for (;;) {
    const out = usable.map((s, i) => {
      const kept = keep(flat[i], tolerance);
      return s.filter((_, j) => kept[j]).map((p): [number, number] => [p[0], p[1]]);
    });
    const total = out.reduce((n, s) => n + s.length, 0);
    if (total <= maxPoints) return out;
    // Every segment is down to its two ends and it still doesn't fit: keep what fits, in order.
    if (out.every((s) => s.length === 2)) return out.slice(0, Math.floor(maxPoints / 2));
    tolerance *= 2;
  }
}
