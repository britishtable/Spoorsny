/**
 * The viewpoints, water, peaks and named junctions along a hike, read straight from the trails
 * archive: it needs no map on screen, and on the phone it works with no signal.
 */
import { base } from '$app/paths';
import { VectorTile, type VectorTileLayer } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { kindLabel, type Landmark } from '../map/landmarks';
import { nearestOnLine, type Point3 } from '../map/profile';
import { regionById } from '../map/region';
import { haversineM } from '../map/snap';
import { tileArchiveUrl } from '../map/style';
import { openArchive, whenArchivesFound } from '../map/tiles';
import { NEAR_ROUTE_M, type Candidate } from './ahead';

/** A tile of the trails archive, unzipped; null where the archive has none. */
export type TileFetch = (z: number, x: number, y: number) => Promise<ArrayBuffer | null>;

/** The archive's deepest zoom: everything is in it, at its finest. */
const ZOOM = 14;
const POI_KINDS = ['viewpoint', 'waterfall', 'cave', 'water', 'gate'];
/** A path meets the route when it comes this close, and is a junction if it also gets this far off. */
const MEETS_M = 15;
const LEAVES_M = 40;
/** A path's line is filled in to this step: simplified tiles leave few vertices at a crossing. */
const STEP_M = 10;
/** Meeting points further apart than this are separate crossings. */
const CROSSING_M = 50;

type LonLat = [number, number];
interface PathPiece {
  name: string;
  line: LonLat[];
}

/** The tiles under the line and within `padM` of it. */
export function tilesCovering(
  coords: Point3[],
  z: number,
  padM: number = NEAR_ROUTE_M
): [number, number, number][] {
  const n = 2 ** z;
  const tileX = (lon: number) => Math.floor(((lon + 180) / 360) * n);
  const tileY = (lat: number) =>
    Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n);
  const found = new Map<string, [number, number, number]>();
  const around = (lon: number, lat: number) => {
    const dLat = padM / 111_320;
    const dLon = dLat / Math.cos((lat * Math.PI) / 180);
    for (let x = tileX(lon - dLon); x <= tileX(lon + dLon); x++) {
      for (let y = tileY(lat + dLat); y <= tileY(lat - dLat); y++) found.set(`${x}/${y}`, [z, x, y]);
    }
  };
  for (const p of densify(coords, Math.max(padM, 30))) around(p[0], p[1]);
  return [...found.values()].sort((a, b) => a[1] - b[1] || a[2] - b[2]);
}

/** The line's points, with more added so that no two are further apart than `stepM`. */
function densify(line: Point3[], stepM: number): LonLat[] {
  const out: LonLat[] = [];
  line.forEach(([lon, lat], i) => {
    if (i) {
      const [fromLon, fromLat] = line[i - 1];
      const parts = Math.ceil(haversineM([fromLon, fromLat], [lon, lat]) / stepM);
      for (let k = 1; k < parts; k++) {
        out.push([fromLon + ((lon - fromLon) * k) / parts, fromLat + ((lat - fromLat) * k) / parts]);
      }
    }
    out.push([lon, lat]);
  });
  return out;
}

function candidate(kind: string, name: string, [lon, lat]: LonLat): Candidate {
  return { id: `${kind}:${name}:${lon.toFixed(5)},${lat.toFixed(5)}`, name, kind, own: false, lon, lat };
}

/** What one tile holds: the places in it, and its named paths for the junctions. */
function readTile(buf: ArrayBuffer, z: number, x: number, y: number) {
  const { layers } = new VectorTile(new PbfReader(buf));
  const places: Candidate[] = [];
  const paths: PathPiece[] = [];

  // A layer the archive does not have (an older download) is simply not read.
  const each = (
    layer: VectorTileLayer | undefined,
    read: (props: Record<string, unknown>, lines: LonLat[][]) => void
  ) => {
    for (let i = 0; i < (layer?.length ?? 0); i++) {
      const feature = layer!.feature(i);
      const size = feature.extent * 2 ** z;
      const lines = feature.loadGeometry().map((line) =>
        line.map((p): LonLat => {
          const worldY = (y * feature.extent + p.y) / size;
          return [
            ((x * feature.extent + p.x) / size) * 360 - 180,
            (Math.atan(Math.sinh(Math.PI * (1 - 2 * worldY))) * 180) / Math.PI
          ];
        })
      );
      read(feature.properties, lines);
    }
  };
  const nameOf = (props: Record<string, unknown>) => String(props.name ?? '').trim();

  each(layers.pois, (props, lines) => {
    const kind = String(props.kind);
    if (!POI_KINDS.includes(kind)) return;
    for (const [at] of lines) places.push(candidate(kind, nameOf(props) || kindLabel(kind), at));
  });
  each(layers.peaks, (props, lines) => {
    const name = nameOf(props);
    if (name) for (const [at] of lines) places.push(candidate('peak', name, at));
  });
  each(layers.paths, (props, lines) => {
    const name = nameOf(props);
    if (name) for (const line of lines) paths.push({ name, line });
  });
  return { places, paths };
}

/** Whether a line's bounding box overlaps the route's, grown by `padM`. */
function overlaps(route: Point3[], padM: number): (line: LonLat[]) => boolean {
  const box = (line: Point3[]) => {
    let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [lon, lat] of line) {
      west = Math.min(west, lon);
      south = Math.min(south, lat);
      east = Math.max(east, lon);
      north = Math.max(north, lat);
    }
    return { west, south, east, north };
  };
  const r = box(route);
  const dLat = padM / 111_320;
  const dLon = dLat / Math.cos((r.south * Math.PI) / 180);
  return (line) => {
    const b = box(line);
    return (
      b.west <= r.east + dLon &&
      b.east >= r.west - dLon &&
      b.south <= r.north + dLat &&
      b.north >= r.south - dLat
    );
  };
}

/** A candidate for each place a named path, not the route's own, meets the route and leaves it. */
function junctions(pieces: PathPiece[], routeNames: string[], route: Point3[]): Candidate[] {
  if (route.length < 2) return [];
  // A line wholly outside this box stays further off than any piece touching a meeting could.
  const nearRoute = overlaps(route, LEAVES_M + STEP_M);
  const own = new Set(routeNames.map((n) => n.trim().toLowerCase()));
  const byName = new Map<string, LonLat[][]>();
  for (const { name, line } of pieces) {
    if (own.has(name.toLowerCase()) || !nearRoute(line)) continue;
    const lines = byName.get(name) ?? [];
    lines.push(densify(line, STEP_M));
    byName.set(name, lines);
  }

  const out: Candidate[] = [];
  for (const [name, lines] of byName) {
    const measured = lines.map((line) =>
      line.map((at) => ({ at, offM: nearestOnLine(route, at)!.distanceM }))
    );
    if (!measured.some((line) => line.some((p) => p.offM <= MEETS_M))) continue;

    // Tiles cut a path into pieces: those that touch are one path again.
    let whole: (typeof measured)[number][] = [];
    for (const line of measured) {
      const touches = (other: typeof line) =>
        other.some((a) => line.some((b) => haversineM(a.at, b.at) <= STEP_M));
      const joined = whole.filter(touches);
      whole = [...whole.filter((w) => !joined.includes(w)), [...joined.flat(), ...line]];
    }

    for (const path of whole) {
      if (!path.some((p) => p.offM > LEAVES_M)) continue;
      let crossings: (typeof path)[] = [];
      for (const p of path) {
        if (p.offM > MEETS_M) continue;
        const near = crossings.filter((c) => c.some((q) => haversineM(p.at, q.at) <= CROSSING_M));
        crossings = [...crossings.filter((c) => !near.includes(c)), [...near.flat(), p]];
      }
      for (const crossing of crossings) {
        const closest = crossing.reduce((a, b) => (b.offM < a.offM ? b : a));
        out.push(candidate('junction', name, closest.at));
      }
    }
  }
  return out;
}

/** One tile's candidates. Junctions are only found when the route's line is given. */
export function notablesFromTile(
  buf: ArrayBuffer,
  z: number,
  x: number,
  y: number,
  routeNames: string[],
  route: Point3[] = []
): Candidate[] {
  const { places, paths } = readTile(buf, z, x, y);
  return [...places, ...junctions(paths, routeNames, route)];
}

/**
 * The app's own landmarks and what the archive holds along the line. A tile that cannot be read
 * is left out: a hike goes on without it.
 */
export async function hikeCandidates(
  coords: Point3[],
  fetchTile: TileFetch,
  own: Landmark[],
  routeNames: string[]
): Promise<Candidate[]> {
  let failed: unknown;
  let failures = 0;
  const covering = tilesCovering(coords, ZOOM);
  const read = await Promise.all(
    covering.map(async ([z, x, y]) => {
      try {
        const buf = await fetchTile(z, x, y);
        return buf ? readTile(buf, z, x, y) : null;
      } catch (e) {
        failures++;
        failed = e;
        return null;
      }
    })
  );
  if (covering.length && failures === covering.length) {
    console.warn('Hike: no tile of the trails archive could be read', failed);
  }
  const tiles = read.filter((t) => t !== null);
  const mine = own.map(({ name, kind, lon, lat }) => ({
    ...candidate(kind, name, [lon, lat]),
    id: `own:${name}:${lon},${lat}`,
    own: true
  }));
  // A point in the margin two tiles share is in both, under the same id.
  const places = new Map(tiles.flatMap((t) => t.places).map((c) => [c.id, c]));
  const paths = tiles.flatMap((t) => t.paths);
  return [...mine, ...places.values(), ...junctions(paths, routeNames, coords)];
}

/** A region's trails tiles: the phone's copy when it is downloaded, else the site's. */
export function archiveTileFetch(regionId: string): TileFetch {
  const key = tileArchiveUrl('trails', base, regionById(regionId));
  // Opened at the first read, after start-up has looked on the phone: opened sooner, a downloaded
  // region would be bound to the site, and with no signal every tile would fail.
  let archive: Promise<ReturnType<typeof openArchive>> | undefined;
  return async (z, x, y) => {
    archive ??= whenArchivesFound().then(() => openArchive(key));
    return (await (await archive).getZxy(z, x, y))?.data ?? null;
  };
}
