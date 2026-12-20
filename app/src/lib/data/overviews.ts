/**
 * What a purpose is like in a region, and how to go about it: written by hand from the pages each
 * one lists (data/overviews-<region>.json), and shown above the purpose's list.
 */
import type { PurposeId } from './purposes';

export interface OverviewNote {
  title: string;
  text: string;
}
/** Somewhere to begin: a route by its id, or a written-up place by its name. */
export type OverviewPick = { why: string } & ({ route: string; place?: undefined } | { place: string; route?: undefined });

export interface Overview {
  intro: string;
  /** What is there: the kinds of landmark, or the terrain and the scenery. */
  find: OverviewNote[];
  picks: OverviewPick[];
  /** Grades, season, gear, permits. */
  how: OverviewNote[];
  sources: { title: string; url: string }[];
}
export type RegionOverviews = Partial<Record<PurposeId, Overview>>;

/** A region's overviews; none when it has none or they cannot be read: the lists work without them. */
export async function loadOverviews(fetchFn: typeof fetch, base: string, regionId: string): Promise<RegionOverviews> {
  try {
    const res = await fetchFn(`${base}/data/overviews-${regionId}.json`);
    return res.ok ? (((await res.json()).overviews ?? {}) as RegionOverviews) : {};
  } catch {
    return {};
  }
}
