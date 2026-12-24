/**
 * The places a hiker has been, counted by area: what the "Places you've been" page says. Only
 * landmarks in the published index count, which already leaves out trailheads and gates.
 */

export interface AreaCount {
  region: string;
  name: string;
  been: number;
  of: number;
  /** Ticked ones first, then by name. */
  landmarks: { id: string; name: string; kind: string; been: boolean }[];
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'en');

/** One row per region that has landmarks, regions with a tick first (most ticked first), then by name. */
export function byArea(
  index: { id: string; region: string; name: string; kind: string }[],
  been: Set<string>,
  regionNames: Record<string, string>,
): AreaCount[] {
  const areas = new Map<string, AreaCount>();
  for (const l of index) {
    let area = areas.get(l.region);
    if (!area) areas.set(l.region, (area = { region: l.region, name: regionNames[l.region] ?? l.region, been: 0, of: 0, landmarks: [] }));
    const ticked = been.has(l.id);
    area.of++;
    if (ticked) area.been++;
    area.landmarks.push({ id: l.id, name: l.name, kind: l.kind, been: ticked });
  }
  const out = [...areas.values()];
  for (const a of out) a.landmarks.sort((x, y) => Number(y.been) - Number(x.been) || byName(x, y));
  return out.sort((a, b) => b.been - a.been || byName(a, b));
}

/** "Cape Town: 23 of 131". */
export const areaLine = (a: Pick<AreaCount, 'name' | 'been' | 'of'>) => `${a.name}: ${a.been} of ${a.of}`;

/**
 * "23 places in all, 7 this year." `thisYear` counts places with a visit dated in the current year
 * (a hike's date, or a by-hand date); a visit with no date counts in the total only.
 */
export function totalsLine(total: number, thisYear: number): string {
  return `${total} ${total === 1 ? 'place' : 'places'} in all, ${thisYear === 0 ? 'none' : thisYear} this year.`;
}
