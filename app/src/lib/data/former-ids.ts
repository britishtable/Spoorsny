/**
 * Route ids that were retired for another route: a phone's saved hikes and plans on one, and links to
 * /route/<id>, open the route that took its place. The server moves its own rows the same way
 * (server Flyway migration V10__nursery_ravine_route_id.sql).
 *
 * osm-7057849 was OSM's "Nursery Ravine" relation, listed on its own until the guide's Skeleton Gorge
 * page was split into two routes (data/route-splits.json); the guide's Nursery Ravine has the same
 * title, so the OSM route joined it and its id went.
 *
 * The others are OSM day relations (and one second relation) of a multi-day hike, folded into the
 * hike so it is listed once (`folds` in data/multi-day-<region>.json).
 */
export const FORMER_IDS: Readonly<Record<string, string>> = {
  'osm-7057849': 'table-mountain--newlands-east--nursery-ravine',
  'osm-22110373': 'cape-country--garden-route-little-karoo--otter-trail',
  'osm-22110374': 'cape-country--garden-route-little-karoo--otter-trail',
  'osm-22110375': 'cape-country--garden-route-little-karoo--otter-trail',
  'osm-22110376': 'cape-country--garden-route-little-karoo--otter-trail',
  'osm-22110377': 'cape-country--garden-route-little-karoo--otter-trail',
  'osm-22075563': 'garden-route--tsitsikamma-trail',
  'osm-22075564': 'garden-route--tsitsikamma-trail',
  'osm-22075565': 'garden-route--tsitsikamma-trail',
  'osm-22075566': 'garden-route--tsitsikamma-trail',
  'osm-22075567': 'garden-route--tsitsikamma-trail',
  'osm-22075568': 'garden-route--tsitsikamma-trail',
  'osm-way-101560371': 'osm-2616770',
  'osm-21444265': 'west-coast--strandveld',
  'osm-21444266': 'west-coast--strandveld'
};

/** The id a route has now: a former id's new one, else the id as given. */
export const currentRouteId = (id: string): string => FORMER_IDS[id] ?? id;

/** What is wrong with FORMER_IDS against the built route list (scripts/transform.ts throws on any). */
export function formerIdProblems(routeIds: Set<string>): string[] {
  const problems: string[] = [];
  for (const [from, to] of Object.entries(FORMER_IDS)) {
    if (routeIds.has(from)) problems.push(`${from} is listed again: drop it from FORMER_IDS`);
    if (!routeIds.has(to)) problems.push(`${from} now opens ${to}, which is not in the route list`);
  }
  return problems;
}
