/**
 * Where each route starts, as its page and its search description say it: "Starts at Upper Tokai
 * parking". Said only where our own data names the place, never worked out from the line's position:
 *
 *   1. the trailheads the route starts from (data/trailheads-<region>.json);
 *   2. the first drawn approach ("From Theresa Avenue"): the one the route's distance counts from;
 *   3. a multi-day hike's first day, or the first leg of one of the app's own routes;
 *   4. data/route-starts.json, whose words must stand in the route's own sourced note or map summary.
 *
 * The guide's own words about getting there are its text, shown whole on the page, and are not read here.
 */
import type { RouteContent } from '../src/lib/data/types';

/** A first stop that names no place to go to: 'Trail start', 'Past Madonna and Child Falls'. */
const NO_PLACE = /^(?:(?:trail |the )?start|past\b.*)$/i;
/** A first stop that is a thing, not a name: 'Bridge on the P345' is said as 'the bridge on the P345'. */
const THING = /^(?:parking area|main entrance|bridge|trailhead)\b/i;
const inWords = (place: string) => (THING.test(place) ? `the ${place[0].toLowerCase()}${place.slice(1)}` : place);
const WHERE = /^(?:at|on|near|opposite|next to|across) /;

export function withStarts(
  content: RouteContent[], written: Record<string, string>, trailheadNames: Map<string, string>, summaries: Map<string, string>
): void {
  const byId = new Map(content.map((c) => [c.id, c]));
  const problems = Object.entries(written).flatMap(([id, words]) => {
    const r = byId.get(id);
    if (!r) return [`${id}: no such route`];
    const said = [...(r.trail?.notes ?? []).map((n) => n.text), summaries.get(id) ?? ''].join('\n');
    // The place's words, without the first small word and its 'the', which join them to "Starts".
    return WHERE.test(words) && said.includes(words.replace(WHERE, '').replace(/^the /, '')) ? [] : [`${id}: neither its note nor its map summary says "${words}"`];
  });
  if (problems.length) throw new Error(`Route starts are inconsistent:\n${problems.join('\n')}`);
  for (const r of content) {
    const heads = (r.trailheads ?? []).map((id) => trailheadNames.get(id)).filter((n) => n !== undefined);
    const approach = /^From (.+)$/.exec(r.segments.find((s) => s.role === 'approach')?.name ?? '')?.[1];
    const first = r.multiDay?.dayList[0]?.from ?? (r.source === 'kaapspoor' ? r.trail?.legs[0]?.from : null);
    const place = heads.length ? heads.join(' or ') : (approach ?? (first && !NO_PLACE.test(first) ? first : null));
    const start = place ? `at ${inWords(place)}` : written[r.id];
    if (start) r.start = start;
  }
}
