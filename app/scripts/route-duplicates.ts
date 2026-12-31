/**
 * Map routes that lie on a written route's line: the same walk listed twice, unless someone has said
 * which it is. data/route-same-as.json holds both answers (the same route, or a different one that
 * shares the ground); this finds the pairs it has no answer for.
 */
type Line = { properties: Record<string, unknown>; geometry: { type: string; coordinates: number[][] | number[][][] } };

const STEP_M = 20;
/** A point of a map route this near a written line is on it: the two are drawn from different surveys of one path. */
export const NEAR_M = 30;
/** A map route with this share of its length on one written route is asked about. */
export const SHARE = 0.5;
const CELL = 0.0003;

const metres = (a: number[], b: number[]) =>
  Math.hypot((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) * 111320;

function points(g: Line['geometry']): number[][] {
  const lines = (g.type === 'LineString' ? [g.coordinates] : g.coordinates) as number[][][];
  return lines.flatMap((line) => line.slice(1).flatMap((b, i) => {
    const a = line[i];
    const n = Math.max(1, Math.floor(metres(a, b) / STEP_M));
    return Array.from({ length: n }, (_, k) => [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }));
}

export interface Overlap { osm: string; name: string; guide: string; share: number }

/** Each map route with its share on the written route it lies on most, where that is at least SHARE. */
export function overlaps(network: Line[], written: Line[]): Overlap[] {
  const grid = new Map<string, { p: number[]; id: string }[]>();
  for (const f of written) {
    for (const p of points(f.geometry)) {
      const key = `${Math.floor(p[0] / CELL)},${Math.floor(p[1] / CELL)}`;
      grid.set(key, [...(grid.get(key) ?? []), { p, id: String(f.properties.routeId) }]);
    }
  }
  const routes = new Map<string, { name: string; pts: number[][] }>();
  for (const f of network) {
    const id = String(f.properties.route ?? f.properties.id);
    const r = routes.get(id) ?? { name: String(f.properties.name ?? id), pts: [] };
    r.pts.push(...points(f.geometry));
    routes.set(id, r);
  }
  const found: Overlap[] = [];
  for (const [osm, { name, pts }] of routes) {
    const on = new Map<string, number>();
    for (const p of pts) {
      const [x, y] = [Math.floor(p[0] / CELL), Math.floor(p[1] / CELL)];
      const hit = new Set<string>();
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const q of grid.get(`${x + dx},${y + dy}`) ?? []) if (metres(p, q.p) <= NEAR_M) hit.add(q.id);
      }
      for (const id of hit) on.set(id, (on.get(id) ?? 0) + 1);
    }
    const best = [...on].sort((a, b) => b[1] - a[1])[0];
    if (best && pts.length && best[1] / pts.length >= SHARE) found.push({ osm, name, guide: best[0], share: best[1] / pts.length });
  }
  return found;
}
