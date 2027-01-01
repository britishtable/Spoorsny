/**
 * What the hike summary page needs beyond the summary itself: its figures as chips, its times and
 * day as the hiker reads them, its line and profile as the map and the profile draw them, a
 * summary made afterwards for a hike that has none, and one put right when its ends are moved,
 * hidden or shown again.
 */
import { get } from 'svelte/store';
import { base } from '$app/paths';
import { currentRouteId } from '../data/former-ids';
import { assemble, planSegments, resolvePlan } from '../data/plan';
import type { Coords, Hike, PartEnds, RouteIndexEntry } from '../data/types';
import { hikes, setSummary } from '../journal/store';
import { measuredSummary } from '../library/figures';
import type { Chip } from '../map/info-card';
import { formatDistance, type Point3 } from '../map/profile';
import { regionAt } from '../map/region';
import { loadRouteLines } from '../map/route-lines-data';
import { formatDuration } from '../map/trip-progress';
import { samePart } from '../tracks/part';
import { figuresMark, loadTracks, trackRecords, type SavedTrack } from '../tracks/store';
import type { Pass } from './ahead';
import { planFor, type HikePlan } from './plan';
import { inferShape } from './shape';
import { buildSummary, paceOf, walkedFigures, type HikeSummary, type MeasuredSummary } from './summary';

/** The time moving against a steady walking pace, Naismith's rule: 5 km an hour and an hour more for each 600 m up. */
function paceWords(pace: number): string {
  const off = Math.round(Math.abs(pace - 1) * 20) * 5;
  return off === 0 ? 'About a steady walking pace' : `${pace < 1 ? 'Faster' : 'Slower'} than a steady walking pace by about ${off}%`;
}

/** Distance, climb, time and pace, as chips. A figure there is nothing to say of is left out. */
export function summaryChips(s: MeasuredSummary): Chip[] {
  const chips: Chip[] = [];
  const { planned, actual } = s;
  const of = (walked: string | null, plan: string | null) =>
    walked !== null ? (plan !== null ? `${walked} of ${plan} planned` : walked) : plan !== null ? `${plan} planned` : null;
  const distance = of(
    actual.distanceM === null ? null : formatDistance(actual.distanceM),
    planned ? formatDistance(planned.distanceM) : null
  );
  if (distance) chips.push({ label: 'Distance', value: distance });
  const climb = of(actual.ascentM === null ? null : `${actual.ascentM} m`, planned ? `${planned.ascentM} m` : null);
  if (climb) chips.push({ label: 'Climb', value: climb });
  if (actual.elapsedS > 0) {
    chips.push({ label: 'Time', value: formatDuration(actual.elapsedS) });
    // In whole minutes, so the two add up to the time above them as it is read.
    const minutes = (s: number) => Math.round(s / 60);
    const stoppedMin = actual.movingS === null ? 0 : minutes(actual.elapsedS) - minutes(actual.movingS);
    if (stoppedMin > 0) chips.push({ label: 'Moving', value: `${formatDuration(actual.movingS!)} · ${formatDuration(stoppedMin * 60)} stopped` });
  }
  if (s.pace !== null) chips.push({ label: 'Pace', value: paceWords(s.pace) });
  return chips;
}

/** A time of day, local, as 24-hour HH:MM. */
export function clockTime(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const dayFmt = new Intl.DateTimeFormat('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' });
/** A hike's day ("2026-12-21") as the journal says it ("21 Dec 2026"), read as a local date. */
export function hikeDay(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const date = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
  return date && !Number.isNaN(date.getTime()) ? dayFmt.format(date) : iso;
}

const EARTH_RADIUS_M = 6_371_008.8;
/**
 * The summary's profile as a line RouteProfile can draw: up a meridian from 0°, where a degree is
 * the same length everywhere, so the line's own distances are the profile's.
 */
export function profileLine(profile: NonNullable<HikeSummary['profile']>): Point3[] {
  return profile.map((p): Point3 => [0, ((p.distanceM / EARTH_RADIUS_M) * 180) / Math.PI, p.elevationM]);
}

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;
/**
 * What the small map draws: the track's runs and the route line, and the middle of them to open
 * on (never an end). Null when there is nothing to draw.
 */
export function mapLines(
  s: HikeSummary
): { track: [number, number][][]; route: [number, number][] | null; coords: Coords } | null {
  const all = [...s.shape.flat(), ...(s.routeLine ?? [])];
  if (all.length === 0) return null;
  const lons = all.map((p) => p[0]);
  const lats = all.map((p) => p[1]);
  return {
    track: s.shape,
    route: s.routeLine,
    coords: {
      lon: round5((Math.min(...lons) + Math.max(...lons)) / 2),
      lat: round5((Math.min(...lats) + Math.max(...lats)) / 2),
      zoom: 13
    }
  };
}

/** The summary page of a hike: one page, reading the hike from ?id=. */
export function hikeSummaryHref(base: string, id: string): string {
  return `${base}/hike?id=${encodeURIComponent(id)}`;
}

/** The hike's track when its points are on this device, else null. */
export function trackOf(hike: Hike, tracks: SavedTrack[]): SavedTrack | null {
  const t = hike.line ? tracks.find((x) => x.id === hike.line!.fileId) : undefined;
  if (!t || t.deleted || t.needsFile) return null;
  return t.segments.reduce((n, s) => n + s.length, 0) >= 2 ? t : null;
}

type TrackTimes = Pick<SavedTrack, 'segments' | 'startedAt' | 'endedAt' | 'whole'> & Partial<Pick<SavedTrack, 'mapHeights' | 'heightsFrom' | 'terrain'>>;

/** When the hike started and finished, else when its track did. */
function timesOf(hike: Hike, track: Pick<TrackTimes, 'startedAt' | 'endedAt'> | null): { startedAt: number; finishedAt: number } {
  const ms = (iso: string | null, fallback: number | null) => {
    const t = iso === null ? NaN : Date.parse(iso);
    return Number.isNaN(t) ? (fallback ?? 0) : t;
  };
  return { startedAt: ms(hike.startedAt, track?.startedAt ?? null), finishedAt: ms(hike.finishedAt, track?.endedAt ?? null) };
}

/** A route's name from the route list, or null when it cannot be had. */
export async function routeTitle(routeId: string): Promise<string | null> {
  try {
    const res = await fetch(`${base}/data/routes-index.json`);
    if (!res.ok) return null;
    const id = currentRouteId(routeId);
    return ((await res.json()) as RouteIndexEntry[]).find((r) => r.id === id)?.title ?? null;
  } catch {
    return null;
  }
}

/**
 * A route's own drawn line, as its page assembles it with nothing chosen: for a hike on the route that
 * has no track to show. Null when the route has no line, or it cannot be had.
 */
export async function routeLine(routeId: string): Promise<[number, number][] | null> {
  try {
    const lines = await loadRouteLines();
    const coords = assemble(resolvePlan(planSegments(lines, currentRouteId(routeId), []), { reversed: false }).chosen, false);
    return coords.length < 2 ? null : coords.map((p) => [p[0], p[1]] as [number, number]);
  } catch {
    return null;
  }
}

/**
 * The plan of a hike on a route, from the route's drawn line the way its page assembles it, with
 * the hike's own choice of segments. Walked back the same way unless the write-up says it is
 * one-way, as Start hike offers. Null when the route or its line cannot be had.
 */
export async function routePlan(hike: Hike): Promise<HikePlan | null> {
  if (hike.routeId === null) return null;
  try {
    const id = currentRouteId(hike.routeId);
    const [lines, res] = await Promise.all([loadRouteLines(), fetch(`${base}/data/routes-index.json`)]);
    if (!res.ok) return null;
    const route = ((await res.json()) as RouteIndexEntry[]).find((r) => r.id === id);
    if (!route) return null;
    const choice = hike.plan ?? { reversed: false };
    const coords = assemble(resolvePlan(planSegments(lines, id, []), choice).chosen, choice.reversed);
    if (coords.length < 2) return null;
    const oneWay = route.shape === 'one-way';
    const plan = planFor(route, coords, oneWay ? 'finish-elsewhere' : 'back-same-way', regionAt({ lon: coords[0][0], lat: coords[0][1] }).id);
    if (!oneWay && inferShape(coords) === 'loop') plan.shape = route.shape === 'out-and-back' ? 'out-and-back' : 'loop';
    return plan;
  } catch {
    return null;
  }
}

/** Whether a summary's figures are as good as any this app would make of the track, or better. */
export const asGood = (s: MeasuredSummary, track: TrackTimes): boolean => (s.actual.terrain ?? 0) >= figuresMark(track);

/**
 * The summary with its figures and profile read afresh from the hike's own track, where that is here: they
 * may have been kept before the map's heights were read, or by a build that measured them wrongly.
 * Those measured as well or better stay: every device then says the same. The figures are the hike's own, and may
 * have been measured better since its summary was kept: its pace and profile are then of the line as it is here.
 */
export function withWalked(s: MeasuredSummary, track: TrackTimes): MeasuredSummary {
  const [has, would] = [s.actual.terrain ?? 0, figuresMark(track)];
  if (has > would) return s;
  const fresh = walkedFigures(track, s.actual.elapsedS);
  if (has < would) return { ...s, ...fresh };
  return { ...s, actual: { ...s.actual, stoppedS: fresh.actual.stoppedS }, pace: fresh.pace, profile: fresh.profile };
}

/** The summary, saying which part of the recording it is of. */
function ofPart(s: MeasuredSummary, part: PartEnds | undefined): MeasuredSummary {
  const { part: _, ...rest } = s;
  return samePart(part, null) ? rest : { ...rest, part: { from: part!.from, to: part!.to } };
}

/** Whether something at this time was in the part. */
const during = (at: number, part: PartEnds | undefined): boolean => at >= (part?.from ?? -Infinity) && at <= (part?.to ?? Infinity);

/** A summary for a hike finished without one, from its track: no places passed are known. */
export async function makeSummary(hike: Hike, track: TrackTimes): Promise<MeasuredSummary> {
  return ofPart(buildSummary({
    plan: await routePlan(hike),
    track,
    passes: [],
    ...timesOf(hike, track),
    hideEnds: hike.hideEnds
  }), hike.line?.part);
}

/**
 * The hike's summary for the part it is now; made again from `track` (the part) or, where that is null, without shape,
 * profile and places passed. The very same one when it is of this part. A place passed outside the part goes, and one
 * whose time was hidden, as nothing says where it was passed. The figures are the hike's own, which are the part's already.
 * A line of the hiker's own that was followed goes where the track is not here: it may be of the very walk that was cut.
 */
export function summaryNow(hike: Hike, track: TrackTimes | null): MeasuredSummary | null {
  const s = measuredSummary(hike);
  const part = hike.line?.part;
  if (!s || samePart(s.part, part)) return s;
  if (!track || track.segments.reduce((n, x) => n + x.length, 0) < 2) {
    const { startedAt, finishedAt } = timesOf(hike, hike.line);
    const elapsedS = Math.max(0, Math.round((finishedAt - startedAt) / 1000));
    const { distanceM, ascentM } = s.actual;
    const movingS = s.actual.movingS === null ? null : Math.min(elapsedS, s.actual.movingS);
    return ofPart({
      ...s, shape: [], profile: null, passed: [], routeLine: hike.routeId === null ? null : s.routeLine,
      actual: { ...s.actual, elapsedS, movingS, stoppedS: movingS === null ? null : elapsedS - movingS },
      pace: distanceM === null ? null : paceOf(distanceM, ascentM, movingS ?? elapsedS)
    }, part);
  }
  const passed = s.passed.filter((p): p is typeof p & { at: number } => p.at !== null && during(p.at, part));
  const fresh = buildSummary({
    plan: null,
    track,
    passes: passed.map((p, i) => ({ id: String(i), name: p.name, kind: p.kind, at: p.at, alongM: 0 })),
    ...timesOf(hike, track),
    hideEnds: hike.hideEnds
  });
  return ofPart({
    ...fresh,
    planned: s.planned,
    // Those measured as well as they would be now, or better, stay (withWalked).
    ...(asGood(s, track) ? { actual: { ...s.actual, elapsedS: fresh.actual.elapsedS, stoppedS: fresh.actual.stoppedS } } : {}),
    routeLine: hike.hideEnds && hike.routeId === null ? null : s.routeLine
  }, part);
}

/**
 * Builds and stores the summary of a hike just finished, from what finishing it handed back and
 * its recording, if it has one. Never throws: the hike is finished either way, and its summary
 * page can make one later.
 */
export async function summariseFinished(hikeId: string, done: { passed: Pass[]; plan: HikePlan | null }): Promise<void> {
  try {
    const hike = get(hikes).get(hikeId);
    if (!hike || hike.deleted) return;
    await loadTracks();
    const track = trackOf(hike, get(trackRecords));
    const part = hike.line?.part;
    await setSummary(hikeId, ofPart(buildSummary({
      plan: done.plan ?? (await routePlan(hike)),
      track,
      passes: part ? done.passed.filter((p) => during(p.at, part)) : done.passed,
      ...timesOf(hike, track),
      hideEnds: hike.hideEnds
    }), part));
  } catch (e) {
    console.warn('hike: summary', e);
  }
}

/**
 * The summary of `hike`, whose hideEnds has just changed, made right for it; null to leave it as
 * it is. With the track here the line and profile are built again; the plan and its line stay as
 * they were made, but a line of the hiker's own (a hike on no route) goes when the ends are hidden.
 * A place's time hidden once stays hidden: only one hidden now is taken away. Without the track,
 * hiding the ends clears everything that could show them; showing them again changes nothing. It is of the part that
 * `old` is of: give it one that is of the hike's part now (summaryNow).
 */
export function summaryAfterHideEnds(hike: Hike, old: MeasuredSummary, track: TrackTimes | null): MeasuredSummary | null {
  const routeLine = hike.hideEnds && hike.routeId === null ? null : old.routeLine;
  if (!track || track.segments.reduce((n, s) => n + s.length, 0) < 2) {
    if (!hike.hideEnds) return null;
    return { ...old, shape: [], profile: null, routeLine, passed: old.passed.map((p) => ({ ...p, at: null })) };
  }
  const timed = old.passed.filter((p): p is typeof p & { at: number } => p.at !== null);
  const fresh = buildSummary({
    plan: null,
    track,
    passes: timed.map((p, i) => ({ id: String(i), name: p.name, kind: p.kind, at: p.at, alongM: 0 })),
    ...timesOf(hike, track),
    hideEnds: hike.hideEnds
  });
  let k = 0;
  return ofPart({
    ...fresh,
    planned: old.planned,
    // The figures and profile are the whole walk's, ends hidden or not.
    ...(asGood(old, track)
      ? { actual: old.actual, pace: old.pace, profile: old.profile }
      : { actual: { ...fresh.actual, elapsedS: old.actual.elapsedS } }),
    routeLine,
    passed: old.passed.map((p) => (p.at === null ? p : { ...p, at: fresh.passed[k++].at }))
  }, old.part);
}
