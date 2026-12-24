import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { haversineM } from '../src/lib/map/snap';

/**
 * Ways out and shelters for the emergency sheet: data/exits-<region>.json, hand-kept.
 *
 * What may be a shelter: somewhere a hiker in trouble can get under cover without a key. Its managing
 * body, or the route guide that describes the walk, says people shelter or sleep there, and nothing
 * read says it is locked, booked out behind a key, closed, broken, hidden or unsafe to approach. A
 * club's or a booked hut is not one, and nor is a name on a list with a number of sleepers.
 *
 * What may be a way out: a place where a path reaches a road a car can use, or a staffed gate, office
 * or camp. Either a source says so, or OpenStreetMap shows it: a car park or trailhead on a route, or
 * a route meeting a public road that has a name or number (tools/exits/find_map_exits.py). A path
 * that just ends is not one, nor a farm's own road, nor a gate its managing body says is closed.
 */
export type ExitBasis = 'landmark' | 'page' | 'map';
export interface ExitPlace {
  name: string;
  lon: number;
  lat: number;
  note?: string;
  /** Where the shortest walks to it leave the path network, and the metres still to walk from there: tools/exits/join_network.py. */
  joins?: [lon: number, lat: number, metres: number][];
  /** landmark: a sourced landmark's facts. page: a page that was read. map: OpenStreetMap alone. */
  basis?: ExitBasis;
  landmark?: string;
  sources?: { title: string; url: string }[];
  checked?: string;
}
export interface ExitsFile { exits: ExitPlace[]; shelters: ExitPlace[] }

/** How the note of a place known from the map alone begins, so a hiker is told. */
export const MAP_ONLY = 'From OpenStreetMap, not checked: ';

/** Its first places were made for the Hex River release, before a source was kept beside each. */
const BEFORE_SOURCES = new Set(['hex-river']);

export function readExits(dataDir: string, regionId: string): ExitsFile {
  const path = join(dataDir, `exits-${regionId}.json`);
  if (!existsSync(path)) return { exits: [], shelters: [] };
  return JSON.parse(readFileSync(path, 'utf-8')) as ExitsFile;
}

type Box = { west: number; south: number; east: number; north: number };
export function validateExits(
  regionId: string, file: ExitsFile, bbox: Box, landmarks: { id: string; lon: number; lat: number }[]
): string[] {
  const wrong: string[] = [];
  const byId = new Map(landmarks.map((l) => [l.id, l]));
  for (const [list, places] of [['exits', file.exits], ['shelters', file.shelters]] as const) {
    const names = new Set<string>();
    for (const p of places) {
      const say = (what: string) => wrong.push(`${regionId} ${list}: ${p.name}: ${what}`);
      if (names.has(p.name)) say('named twice');
      names.add(p.name);
      if (!(p.lon >= bbox.west && p.lon <= bbox.east && p.lat >= bbox.south && p.lat <= bbox.north)) say('outside the region');
      // A walk is never shorter than its straight line; ten metres for rounding.
      if (p.joins?.some(([lon, lat, m]) => haversineM([p.lon, p.lat], [lon, lat]) > m * 1.002 + 10)) say('joined to the network by a walk that cannot be right');
      if (BEFORE_SOURCES.has(regionId) && !p.basis) continue;
      if (!p.basis) say('no basis');
      if (!p.sources?.length || p.sources.some((s) => !s.title || !/^https?:\/\//.test(s.url))) say('no source');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(p.checked ?? '')) say('no checked date');
      if ((p.basis === 'map') !== !!p.note?.startsWith(MAP_ONLY)) say('a place from the map alone says so in its note, and no other does');
      if (p.basis === 'map' && list === 'shelters') say('a shelter needs a source, not only the map');
      if (p.basis === 'landmark') {
        const l = byId.get(p.landmark ?? '');
        if (!l) say(`no landmark ${p.landmark}`);
        else if (l.lon !== p.lon || l.lat !== p.lat) say('not where its landmark is');
      }
    }
  }
  return wrong;
}
