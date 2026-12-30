import { simplify } from '$lib/tracks/simplify';

/** A place on a line, as [lon, lat]; a track's points, with their height and time after it, are read as they are. */
type Place = readonly [number, number, ...unknown[]];

const MARGIN = 5;
const M_PER_DEG = 111_320;
/** The most points of a walk that are looked at: many more than a small drawing shows, and a list may have hundreds of walks. */
const LOOKED_AT = 300;

const lengthOf = (stretch: [number, number][]): number =>
  stretch.reduce((sum, p, i) => (i === 0 ? 0 : sum + Math.hypot(p[0] - stretch[i - 1][0], p[1] - stretch[i - 1][1])), 0);

/** Every so many points of a stretch, and always its last. */
function thin(stretch: readonly Place[], step: number): [number, number][] {
  return stretch.filter((_, i) => i % step === 0 || i === stretch.length - 1).map((p): [number, number] => [p[0], p[1]]);
}

/**
 * A walk's shape as the path of a small drawing: an SVG path in a box of `size` by `size`, north up, its aspect
 * kept, in the middle of the box with a margin round it. Each stretch is drawn on its own, so a gap in the
 * walk is not drawn across. Never more than `maxPoints` points. Null when no stretch has two.
 */
export function shapePath(line: readonly (readonly Place[])[], size = 54, maxPoints = 40): string | null {
  const usable = line.filter((s) => s.length >= 2);
  const step = Math.max(1, Math.ceil(usable.reduce((n, s) => n + s.length, 0) / LOOKED_AT));
  let stretches = usable.map((s) => thin(s, step));
  // A stretch takes two points at least. With too many of them the longest are the walk's shape.
  const most = Math.floor(maxPoints / 2);
  if (stretches.length > most) {
    const longest = new Set([...stretches].sort((a, b) => lengthOf(b) - lengthOf(a)).slice(0, most));
    stretches = stretches.filter((s) => longest.has(s));
  }
  const all = stretches.flat();
  if (all.length === 0) return null;

  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of all) {
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, lat);
    north = Math.max(north, lat);
  }
  // A degree east is shorter than a degree north by this much.
  const squeeze = Math.cos((((south + north) / 2) * Math.PI) / 180);
  const span = Math.max((east - west) * squeeze, north - south);
  const inner = size - 2 * MARGIN;
  const scale = span > 0 ? inner / span : 0;
  const at = ([lon, lat]: [number, number]): string => {
    const x = size / 2 + (lon - (west + east) / 2) * squeeze * scale;
    const y = size / 2 - (lat - (south + north) / 2) * scale;
    return `${Number(x.toFixed(1))} ${Number(y.toFixed(1))}`;
  };

  // What is under half a unit of the drawing off the line cannot be seen. Past that, only as much more goes as it
  // takes: `simplify` left to fit the points itself doubles what it lets go, and can leave far fewer than it may.
  let tolerance = Math.max(1, (span * M_PER_DEG) / inner / 2);
  const simpler = (of: [number, number][][]) => simplify(of.map((s) => s.map(([lon, lat]) => [lon, lat, null, null])), tolerance, Infinity);
  let drawn = simpler(stretches);
  while (drawn.reduce((n, s) => n + s.length, 0) > maxPoints) {
    tolerance *= 1.2;
    drawn = simpler(drawn);
  }
  return drawn.map((s) => `M${s.map(at).join('L')}`).join('');
}
