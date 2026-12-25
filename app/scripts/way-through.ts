/**
 * The walk in an OpenStreetMap route drawn in several pieces. A name on OSM can hold one walk cut
 * into pieces, a walk and its side paths, or a net of paths: adding the pieces up is only right for
 * the first. Here the longest piece is carried on, piece by piece, for as long as the line goes on;
 * what is left over is side paths, said apart from the walk's own length.
 */
import { LOOP_CLOSE_M } from '../src/lib/hike/shape';
import { totalDistanceM, type Point3 } from '../src/lib/map/profile';

type Coords = number[][];

/** Ends this close meet. */
export const JOIN_M = 30;
/** Ground this close to a line already counted is the same path drawn again. */
const SAME_M = 15;
/** How much of a line on each side of a junction says which way it goes there. */
const HEADING_M = 200;
const STEP_M = 10;

export const gapM = (a: number[], b: number[]) => totalDistanceM([[a[0], a[1]], [b[0], b[1]]]);
export const lengthM = (c: Coords) => totalDistanceM(c.map((x) => [x[0], x[1]] as Point3));

export interface WayThrough {
  /** One line, or one for each stretch with a gap before the next; the longest first. */
  legs: Coords[];
  /** What is drawn and is no part of a leg, for the map. */
  sides: Coords[];
  /** The side paths' length, ground drawn twice counted once. */
  sideM: number;
}

export function wayThrough(pieces: Coords[]): WayThrough {
  let left = longestFirst(pieces);
  const legs: Coords[] = [];
  const sides: Coords[] = [];
  while (left.length) {
    const group = touching(left);
    left = left.filter((p) => !group.includes(p));
    const { way, rest } = through(group);
    legs.push(way);
    sides.push(...rest);
  }
  const counted = new Ground(legs);
  let sideM = 0;
  for (const s of longestFirst(sides)) {
    sideM += counted.newM(s);
    counted.add(s);
  }
  return { legs: longestFirst(legs), sides, sideM };
}

const longestFirst = (lines: Coords[]) => [...lines].sort((a, b) => lengthM(b) - lengthM(a));

/** The first piece and every other that touches it, or touches one that does. */
function touching(pieces: Coords[]): Coords[] {
  const group = [pieces[0]];
  let left = pieces.slice(1);
  for (;;) {
    const next = left.filter((p) => group.some((g) => ends(p).some((e) => nearest(e, g) !== null) || ends(g).some((e) => nearest(e, p) !== null)));
    if (!next.length) return group;
    group.push(...next);
    left = left.filter((p) => !next.includes(p));
  }
}

const ends = (c: Coords) => [c[0], c[c.length - 1]];

/** The line's vertex nearest `at`, if one is within reach. */
function nearest(at: number[], line: Coords): number | null {
  let best: number | null = null;
  let bestM = JOIN_M;
  line.forEach((p, i) => {
    const m = gapM(at, p);
    if (m < bestM) [best, bestM] = [i, m];
  });
  return best;
}

/** The longest piece carried on at both ends as far as the others take it, still in that piece's direction. */
function through([first, ...others]: Coords[]): { way: Coords; rest: Coords[] } {
  let way = first;
  let rest = others;
  for (;;) {
    // A loop is already a whole walk: what leaves it is a side path.
    if (isLoop(way)) return { way, rest };
    const options = [...carryOns(way, rest), ...carryOns([...way].reverse(), rest).map((c) => ({ ...c, way: [...c.way].reverse() }))];
    if (!options.length) return { way, rest };
    const best = options.reduce((a, b) => (b.gainM > a.gainM ? b : a));
    way = best.way;
    rest = [...rest.filter((p) => p !== best.used), ...best.over.filter((p) => p.length > 1)];
  }
}

function isLoop(c: Coords): boolean {
  const apart = gapM(c[0], c[c.length - 1]);
  return apart <= LOOP_CLOSE_M && apart < lengthM(c) / 4;
}

interface CarryOn { way: Coords; gainM: number; used: Coords; over: Coords[] }

/** Every way the line can go on from near its last point along one more piece, and be longer for it. */
function carryOns(way: Coords, others: Coords[]): CarryOn[] {
  const out: CarryOn[] = [];
  const offer = (kept: Coords, on: Coords, used: Coords, over: Coords[], turns: boolean) => {
    const gainM = lengthM(kept) + lengthM(on) - lengthM(way);
    if (gainM <= JOIN_M || (turns && doublesBack(kept, on))) return;
    out.push({ way: [...kept, ...(gapM(kept[kept.length - 1], on[0]) < 1 ? on.slice(1) : on)], gainM, used, over });
  };
  for (const p of others) {
    const back = [...p].reverse();
    // The line's end runs into the piece: it goes on by one of the piece's two arms.
    const at = nearest(way[way.length - 1], p);
    if (at !== null) {
      const [before, after] = [back.slice(p.length - 1 - at), p.slice(at)];
      const isEnd = before.length < 2 || after.length < 2;
      offer(way, before, p, [after], !isEnd);
      offer(way, after, p, [before], !isEnd);
    }
    // The piece leaves the line short of its end: it is the way on where it is longer than what is left.
    // One that comes back to the line is only another way between two of its points.
    const [a, b] = [nearest(p[0], way), nearest(p[p.length - 1], way)];
    if ((a === null) === (b === null)) continue;
    const from = (a ?? b)!;
    offer(way.slice(0, from + 1), a !== null ? p : back, p, [way.slice(from)], true);
  }
  return out;
}

/** Whether going from one line on to the next turns back the way the walk came. */
function doublesBack(from: Coords, on: Coords): boolean {
  const [a, b] = [heading([...from].reverse()), heading(on)];
  // `from` is read backwards from the junction, so going straight on makes the two headings opposite.
  return a[0] * b[0] + a[1] * b[1] > 0.5 * Math.hypot(...a) * Math.hypot(...b);
}

/** Where a line lies from its first point, once it is a little way along. */
function heading(line: Coords): [number, number] {
  const far = line.find((p) => gapM(line[0], p) >= HEADING_M) ?? line[line.length - 1];
  return [(far[0] - line[0][0]) * Math.cos((line[0][1] * Math.PI) / 180), far[1] - line[0][1]];
}

/** The ground lines cover, for telling a path drawn again from a new one. */
class Ground {
  private points: number[][] = [];
  constructor(lines: Coords[]) {
    lines.forEach((l) => this.add(l));
  }
  add(line: Coords): void {
    this.points.push(...steps(line).map((s) => s.at));
  }
  /** The metres of a line that lie on none of it. */
  newM(line: Coords): number {
    return steps(line).reduce((sum, s) => sum + (this.points.some((p) => gapM(p, s.at) < SAME_M) ? 0 : s.m), 0);
  }
}

/** A line as short steps, each by its middle. */
function steps(line: Coords): { at: number[]; m: number }[] {
  return line.slice(1).flatMap((b, i) => {
    const a = line[i];
    const m = gapM(a, b);
    const n = Math.max(1, Math.ceil(m / STEP_M));
    return Array.from({ length: n }, (_, k) => ({ at: [0, 1].map((x) => a[x] + ((b[x] - a[x]) * (k + 0.5)) / n), m: m / n }));
  });
}
