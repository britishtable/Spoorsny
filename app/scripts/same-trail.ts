/**
 * One trail that OpenStreetMap holds in parts. Ways of one name are joined into one route when they lie
 * within 150 m of each other (tools/network/osm_named_paths.py); across a wider gap, or between a route
 * relation and a loose way, each part became a route and a page of its own, at an address with a number
 * in it, and search engines were left to choose between them. Each part keeps its page, its figures and
 * whatever hikers have logged on it; here the parts are told to name the longest as the one to list.
 *
 * Two trails that only share a name must never be told so, or one would vanish from search. A name is
 * one trail's only when every route that carries it, in the whole country, is reached from the others
 * part by part, and when it says more than what kind of path it is.
 */
import type { RouteContent } from '../src/lib/data/types';
import { sameRouteName } from '../src/lib/map/network';
import { gapM } from './way-through';

type Line = { properties: { routeId: string }; geometry: { coordinates: number[][] } };

/**
 * Parts of a trail no farther apart than this. The Molweni Trail's two, in one gorge, are 2.3 km apart, and one part of
 * Kgaswane Trail Day 2 is 2.5 km from the next; the closest two places that share a name are 8.5 km apart (Highlands Trail).
 */
const PART_M = 3000;

/** Words that say what kind of path it is, not which: "Contour Path", "Red Trail", "Waterfall Day Trail". */
const KIND = new Set((
  'trail path walk route hike hiking footpath loop circuit circle circular link pass day nature ' +
  'contour cliff coast coastal beach sea forest river stream lake lakeside waterfall waterfalls falls gorge kloof ridge valley mountain summit ' +
  'pipe old new short long upper lower main north south east west ' +
  'red blue green yellow orange white black purple pink'
).split(' '));
const words = (name: string) => name.toLowerCase().split(/[^\p{L}\p{N}']+/u).filter(Boolean);
const saysOnlyItsKind = (name: string) => words(name).every((w) => KIND.has(w) || /^(\p{L}|\p{N}+)$/u.test(w));

const near = (a: number[][], b: number[][]) => a.some((p) => b.some((q) => Math.abs(p[1] - q[1]) * 110_000 <= PART_M && gapM(p, q) <= PART_M));

/** Route id → the id of the route it is a part of the same trail as: the longest, which is not in the map. */
export function sameTrails(routes: RouteContent[], lines: Line[]): Map<string, string> {
  const points = new Map<string, number[][]>();
  for (const l of lines) points.set(l.properties.routeId, [...(points.get(l.properties.routeId) ?? []), ...l.geometry.coordinates]);
  const out = new Map<string, string>();
  const names: RouteContent[][] = [];
  for (const r of routes) {
    const group = names.find((g) => sameRouteName(g[0].title, r.title));
    if (group) group.push(r);
    else names.push([r]);
  }
  for (const group of names) {
    if (group.length < 2 || saysOnlyItsKind(group[0].title)) continue;
    if (group.some((r) => r.source !== 'openstreetmap' || r.multiDay || !r.lineStats || !points.has(r.id))) continue;
    const reached = [group[0]];
    for (const at of reached) {
      for (const r of group) if (!reached.includes(r) && near(points.get(at.id)!, points.get(r.id)!)) reached.push(r);
    }
    if (reached.length < group.length) continue;
    const length = (r: RouteContent) => r.lineStats!.distanceM + (r.lineStats!.sideM ?? 0);
    const [longest, ...rest] = [...group].sort((a, b) => length(b) - length(a) || a.id.localeCompare(b.id));
    for (const r of rest) out.set(r.id, longest.id);
  }
  return out;
}
