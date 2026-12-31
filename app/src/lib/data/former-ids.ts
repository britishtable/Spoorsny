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
 *
 * The named OSM paths at the end are guide routes under another name (`samePath` in
 * data/route-same-as.json, 2026-12-31): each left the list for the guide's route, and its readable
 * address ('nordhoek-west-ridge') is forwarded with its id.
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
  'osm-21444266': 'west-coast--strandveld',
  'osm-way-950052007': 'peninsula--chapmans-peak-drive-noordhoek--noordhoek-ridge-1',
  'nordhoek-west-ridge': 'peninsula--chapmans-peak-drive-noordhoek--noordhoek-ridge-1',
  'osm-way-949998939': 'peninsula--chapmans-peak-drive-noordhoek--noordhoek-minor',
  'nordhoek-minor': 'peninsula--chapmans-peak-drive-noordhoek--noordhoek-minor',
  'osm-way-450637629': 'table-mountain--atlantic-west--woody-buttress',
  'woody-buttress': 'table-mountain--atlantic-west--woody-buttress',
  'osm-way-491418828': 'table-mountain--atlantic-west--kasteels-buttress',
  'kasteels-buttress-b': 'table-mountain--atlantic-west--kasteels-buttress',
  'osm-way-950045107': 'peninsula--silvermine--steenberg-buttress',
  'steenberg-buttress': 'peninsula--silvermine--steenberg-buttress',
  'osm-way-453269183': 'table-mountain--front-face-north--left-face-b',
  'left-face-b': 'table-mountain--front-face-north--left-face-b',
  'osm-way-453270577': 'table-mountain--front-face-north--silverstream-ledges',
  'silverstream-ledges-traverse': 'table-mountain--front-face-north--silverstream-ledges',
  'osm-way-456199366': 'table-mountain--atlantic-west--grotto-fountain-cairn',
  'grotto-fountain-cairn-traverse': 'table-mountain--atlantic-west--grotto-fountain-cairn',
  'osm-way-1283889642': 'table-mountain--atlantic-west--7-buttresses-apostles-traverse',
  '7-buttresses-traverse': 'table-mountain--atlantic-west--7-buttresses-apostles-traverse',
  'osm-way-220457899': 'peninsula--simonstown--swartkops-traverse',
  'simonstown-to-smitswinkel-via-swartkop': 'peninsula--simonstown--swartkops-traverse',
  'osm-way-948391241': 'peninsula--simonstown--redhill-direct-from-the-sea',
  'red-hill-direct': 'peninsula--simonstown--redhill-direct-from-the-sea'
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

/**
 * Addresses of routes that were taken off the list and have no route in their place: what stood there
 * was no trail (`notATrail`, scripts/trails.ts). Each is the route's id and its readable address, with the
 * area whose page a link to it opens, so a search result or a saved link is never a dead end.
 */
export const GONE_ROUTES: Readonly<Record<string, string>> = {
  'osm-way-468814000': 'overberg',
  'parkrun-parkrun': 'overberg',
  'osm-way-468834885': 'overberg',
  'parkrun-overberg': 'overberg',
  'osm-way-839931111': 'overberg',
  'parkrun-benguela-cove': 'overberg',
  'osm-way-534816404': 'magaliesberg',
  'parkrun-magaliesberg': 'magaliesberg',
  'osm-way-67050372': 'garden-route',
  'forest-buzzard-caution': 'garden-route'
};

/**
 * What is wrong with GONE_ROUTES (scripts/transform.ts throws on any): `dropped` are the ids the build
 * left out, `addresses` every listed route's id and readable address, `areaIds` the areas with a page.
 */
export function goneRouteProblems(dropped: string[], addresses: Set<string>, areaIds: Set<string>): string[] {
  return [
    ...dropped.filter((id) => !Object.hasOwn(GONE_ROUTES, id)).map((id) => `${id} is left off the list: give its id and its old address an area in GONE_ROUTES`),
    ...Object.entries(GONE_ROUTES).flatMap(([address, area]) => [
      ...(addresses.has(address) ? [`${address} is listed again: drop it from GONE_ROUTES`] : []),
      ...(areaIds.has(area) ? [] : [`${address} now opens the area ${area}, which has no page`])
    ])
  ];
}
