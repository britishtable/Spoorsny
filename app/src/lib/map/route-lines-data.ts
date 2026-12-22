import { base } from '$app/paths';
import type { FeatureCollection, LineString } from 'geojson';

/** One drawn segment of a route, as the build writes route-lines.geojson. */
export type RouteLinesCollection = FeatureCollection<LineString, { routeId: string; segmentId: string; role: string; [k: string]: unknown }>;

let loading: Promise<RouteLinesCollection> | null = null;

/**
 * Every route's drawn line, fetched and parsed once for the session (2.5 MB and growing with the
 * regions): the route page, its locator map and the main map all share the one copy. A failed
 * fetch is forgotten, so the next caller tries again rather than sharing the failure.
 */
export function loadRouteLines(fetchFn: typeof fetch = fetch): Promise<RouteLinesCollection> {
  loading ??= (async () => {
    const res = await fetchFn(`${base}/data/route-lines.geojson`);
    if (!res.ok) throw new Error(`HTTP ${res.status} for route lines`);
    return (await res.json()) as RouteLinesCollection;
  })();
  const mine = loading;
  mine.catch(() => { if (loading === mine) loading = null; });
  return mine;
}

export function resetRouteLinesForTests(): void {
  loading = null;
}
