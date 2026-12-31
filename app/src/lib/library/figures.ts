import type { Hike } from '$lib/data/types';
import type { HikeSummary, MeasuredSummary } from '$lib/hike/summary';

/** A hike's one set of figures, and its summary with them in it. Pure. */

export interface Figures {
  distanceM: number | null; ascentM: number | null; movingS: number | null;
  /** What they were measured on and how (figuresMark in tracks/walked.ts); undefined where not known, the least. */
  mark: number | undefined;
}

export const figuresOf = (h: Hike): Figures => ({ distanceM: h.distanceM, ascentM: h.ascentM, movingS: h.movingS, mark: h.measuredOn });

/** The same to the hiker: whole metres and seconds, whatever was rounded on the way. */
export const same = (a: number | null | undefined, b: number | null | undefined, off = 1): boolean =>
  a == null || b == null ? (a ?? null) === (b ?? null) : Math.abs(a - b) <= off;

type Three = Pick<Figures, 'distanceM' | 'ascentM' | 'movingS'>;
export const sameFigures = (a: Three, b: Three): boolean => (['distanceM', 'ascentM', 'movingS'] as const).every((k) => same(a[k], b[k]));

const measured = new WeakMap<Hike, MeasuredSummary>();
/**
 * The hike's summary with its figures in it, made once for each record; null for a hike with none. It may be of another
 * part of the recording than the hike is now: what draws it asks summaryNow (hike/summary-view.ts).
 */
export function measuredSummary(h: Hike): MeasuredSummary | null {
  if (!h.summary) return null;
  let s = measured.get(h);
  if (!s) {
    const { distanceM, ascentM, movingS, mark } = figuresOf(h);
    measured.set(h, (s = { ...h.summary, actual: { ...h.summary.actual, distanceM, ascentM, movingS, terrain: mark } }));
  }
  return s;
}

/** What is kept of a summary with its hike. */
export const keptSummary = (s: MeasuredSummary): HikeSummary =>
  ({ ...s, actual: { elapsedS: s.actual.elapsedS, stoppedS: s.actual.stoppedS } });

/** The hike with this summary, and with the figures in it where they are measured as well as its own, or better. */
export function withSummary(h: Hike, s: MeasuredSummary): Hike {
  const { distanceM, ascentM, movingS, terrain } = s.actual;
  const better = distanceM !== null && (h.distanceM === null || (terrain ?? -1) >= (h.measuredOn ?? -1));
  return { ...h, summary: keptSummary(s), ...(better ? { distanceM, ascentM, movingS, measuredOn: terrain } : {}) };
}
