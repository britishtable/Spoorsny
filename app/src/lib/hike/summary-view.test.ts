import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSummary, type MeasuredSummary } from './summary';
import {
  clockTime, hikeDay, hikeSummaryHref, makeSummary, mapLines, profileLine, routePlan, summaryAfterHideEnds, summaryChips, summariseFinished, summaryNow, withWalked
} from './summary-view';
import 'fake-indexeddb/auto';
import { get } from 'svelte/store';
import { replaceAll, visibleHikes } from '../journal/store';
import { measuredSummary, withSummary } from '../library/figures';
import { trackOf as lineOf } from '../library/fixtures';
import { walkOf } from '../library/seed-fixtures';
import { cutTo } from '../tracks/part';
import { min, point, trimmed, twelve } from './fixtures/twelve';
import { newLine } from '../tracks/measure';
import { loadTracks, resetTracksForTests } from '../tracks/store';
import { updateHike } from '../journal/store';
import { resetRouteLinesForTests } from '../map/route-lines-data';
import { totalDistanceM, type Point3 } from '../map/profile';
import { planStats } from '../data/plan';
import { wholeWalk } from '../data/whole-walk';
import type { Hike } from '../data/types';
import type { TrackPt } from '../tracks/gpx';

const T0 = new Date(2026, 11, 21, 8, 0).getTime();
// 41 points north, about 139 m and 90 s apart: 5.6 km in an hour.
const segments: TrackPt[][] = [
  Array.from({ length: 41 }, (_, i): TrackPt => [18.4, -33.95 + i * 0.00125, 100 + i * 5, T0 + i * 90_000])
];
const track = { segments, startedAt: T0, endedAt: T0 + 40 * 90_000 };
const passes = [
  { id: 'a', name: 'Gate', kind: 'gate', at: T0 + 90_000, alongM: 139 },
  { id: 'b', name: 'Breakfast Rock', kind: 'peak', at: T0 + 20 * 90_000, alongM: 2780 }
];

const hike = (over: Partial<Hike> = {}): Hike => ({
  id: 'h1', routeId: null, title: 'Walk', description: '', hideEnds: false, date: '2026-12-21', notes: '',
  visibility: 'FRIENDS', notesVisibility: 'PRIVATE', startedAt: new Date(T0).toISOString(),
  finishedAt: new Date(T0 + 40 * 90_000).toISOString(), updatedAt: '', deleted: false, owner: null, pending: false,
  line: null, distanceM: null, ascentM: null, movingS: null, visible: false, ...over
});

const built = (hideEnds: boolean): MeasuredSummary =>
  buildSummary({ plan: null, track: { segments }, passes, startedAt: T0, finishedAt: T0 + 40 * 90_000, hideEnds });

const summary = (over: Partial<MeasuredSummary> = {}): MeasuredSummary => ({
  version: 1,
  planned: { distanceM: 5600, ascentM: 350, naismithS: 6132 },
  actual: { distanceM: 5200, ascentM: 320, elapsedS: 7200, movingS: 6000, stoppedS: 1200 },
  pace: 1.08,
  passed: [],
  shape: [[[18.4, -33.9], [18.41, -33.91]]],
  routeLine: [[18.4, -33.9], [18.42, -33.92]],
  profile: [{ distanceM: 0, elevationM: 100 }, { distanceM: 5000, elevationM: 400 }],
  ...over
});

describe('summary figures', () => {
  it('as chips: distance and climb of the plan, the whole time, then moving and stopped, pace against a steady walking pace', () => {
    expect(summaryChips(summary()).map((c) => `${c.label} ${c.value}`)).toEqual([
      'Distance 5.2 km of 5.6 km planned',
      'Climb 320 m of 350 m planned',
      'Time 2 h',
      'Moving 1 h 40 · 20 min stopped',
      'Pace Slower than a steady walking pace by about 10%'
    ]);
  });

  it("without a recording, the plan's figures and the time taken; no pace", () => {
    const s = summary({ actual: { distanceM: null, ascentM: null, elapsedS: 7200, movingS: null, stoppedS: null }, pace: null });
    expect(summaryChips(s).map((c) => `${c.label} ${c.value}`)).toEqual([
      'Distance 5.6 km planned',
      'Climb 350 m planned',
      'Time 2 h'
    ]);
  });

  it('a free walk says only what was walked, and no stop when there was none', () => {
    const s = summary({ planned: null, actual: { distanceM: 5200, ascentM: null, elapsedS: 3600, movingS: 3600, stoppedS: 0 } });
    expect(summaryChips(s).map((c) => `${c.label} ${c.value}`)).toEqual(['Distance 5.2 km', 'Time 1 h', 'Pace Slower than a steady walking pace by about 10%']);
  });

  it('a quick hiker reads as quick', () => {
    const pace = (p: number) => summaryChips(summary({ pace: p })).find((c) => c.label === 'Pace')!.value;
    expect(pace(0.7)).toBe('Faster than a steady walking pace by about 30%');
    expect(pace(1.02)).toBe('About a steady walking pace');
  });

  it('moving and stopped add up to the time as they are read', () => {
    const s = summary({ actual: { distanceM: 5200, ascentM: 320, elapsedS: 7199, movingS: 6031, stoppedS: 1168 } });
    expect(summaryChips(s).slice(2, 4).map((c) => c.value)).toEqual(['2 h', '1 h 41 · 19 min stopped']);
  });

  it('times as local HH:MM, days as the journal says them', () => {
    expect(clockTime(new Date(2026, 11, 21, 9, 42).getTime())).toBe('09:42');
    expect(clockTime(new Date(2026, 11, 21, 17, 5).getTime())).toBe('17:05');
    expect(hikeDay('2026-12-21')).toBe('21 Dec 2026');
  });

  it('the profile as a line whose distances are the profile’s own', () => {
    const line = profileLine([{ distanceM: 0, elevationM: 100 }, { distanceM: 2500, elevationM: 300 }, { distanceM: 5000, elevationM: 200 }]);
    expect(line.map((p) => p[2])).toEqual([100, 300, 200]);
    expect(totalDistanceM(line)).toBeCloseTo(5000, 3);
  });

  it('the map: the track runs and the route line, centred on them, or nothing to draw', () => {
    const lines = mapLines(summary())!;
    expect(lines.track).toEqual(summary().shape);
    expect(lines.route).toEqual(summary().routeLine);
    expect(lines.coords).toEqual({ lon: 18.41, lat: -33.91, zoom: 13 });
    expect(mapLines(summary({ shape: [], routeLine: null }))).toBeNull();
  });
});

describe('summaryAfterHideEnds', () => {
  it('turned on with the track here: built again without the ends, and the time near them hidden', () => {
    const old = built(false);
    expect(old.passed.map((p) => p.at)).toEqual([passes[0].at, passes[1].at]);
    const next = summaryAfterHideEnds(hike({ hideEnds: true }), old, track)!;
    expect(next.passed).toEqual([
      { name: 'Gate', kind: 'gate', at: null },
      { name: 'Breakfast Rock', kind: 'peak', at: passes[1].at }
    ]);
    expect(next.shape).toEqual(built(true).shape);
    expect(next.shape.flat()).not.toContainEqual([segments[0][0][0], segments[0][0][1]]);
    expect(next.profile).toEqual(built(true).profile);
    // The figures are the whole walk's still.
    expect(next.actual).toEqual(old.actual);
  });

  it('turned off with the track here: the ends come back, a time once hidden does not', () => {
    const old = built(true);
    const next = summaryAfterHideEnds(hike({ hideEnds: false }), old, track)!;
    expect(next.shape).toEqual(built(false).shape);
    expect(next.passed.map((p) => p.at)).toEqual([null, passes[1].at]);
  });

  it('keeps the plan and its line, unless the line is the hiker’s own and the ends are hidden', () => {
    const old = { ...built(false), planned: summary().planned, routeLine: summary().routeLine };
    expect(summaryAfterHideEnds(hike({ hideEnds: true, routeId: 'r1' }), old, track)).toMatchObject({
      planned: summary().planned, routeLine: summary().routeLine
    });
    expect(summaryAfterHideEnds(hike({ hideEnds: true, routeId: null }), old, track)).toMatchObject({
      planned: summary().planned, routeLine: null
    });
  });

  it('turned on without the track: nothing near the ends stays', () => {
    const old = summary({ passed: [{ name: 'Gate', kind: 'gate', at: T0 }, { name: 'Peak', kind: 'peak', at: T0 + 1 }] });
    expect(summaryAfterHideEnds(hike({ hideEnds: true, routeId: null }), old, null)).toEqual({
      ...old, shape: [], profile: null, routeLine: null,
      passed: [{ name: 'Gate', kind: 'gate', at: null }, { name: 'Peak', kind: 'peak', at: null }]
    });
    // A published route's line gives nothing away.
    expect(summaryAfterHideEnds(hike({ hideEnds: true, routeId: 'r1' }), old, null)!.routeLine).toEqual(old.routeLine);
  });

  it('keeps the climb read from newer terrain than this device has, on the page and when the ends are hidden', () => {
    const old = built(false);
    const kept = { ...old, pace: 9, actual: { ...old.actual, ascentM: 1540, terrain: 203 } };
    const here = { ...track, heightsFrom: 'map' as const, terrain: 1 };
    expect(withWalked(kept, here)).toEqual(kept);
    const next = summaryAfterHideEnds(hike({ hideEnds: true }), kept, here)!;
    expect(next).toMatchObject({ actual: kept.actual, pace: 9, profile: old.profile });
    expect(next.shape).toEqual(built(true).shape);
    // One terrain, one climb: only heights from newer terrain are read afresh. The pace and profile are of the line as it is here.
    expect(withWalked(kept, { ...here, terrain: 2 })).toEqual({ ...kept, pace: old.pace });
    expect(withWalked(kept, { ...here, terrain: 3 }).actual).toEqual({ ...old.actual, terrain: 303 });
  });

  it('turned off without the track: left as it is', () => {
    expect(summaryAfterHideEnds(hike({ hideEnds: false }), summary(), null)).toBeNull();
  });
});

describe('the summary of a part of the recording', () => {
  const part = { from: null, to: min(7), movedAt: 1 };
  const at = (n: number) => ({ id: String(n), name: `Place ${n}`, kind: 'peak', at: min(n), alongM: n * 100 });
  /** A hike summarised whole, and trimmed since on another phone. */
  const stale = (over: Partial<Hike> = {}): Hike => {
    const s = buildSummary({ plan: null, track: twelve(), passes: [at(3), at(9), at(5)], startedAt: min(0), finishedAt: min(11), hideEnds: false });
    s.passed[2].at = null;
    s.routeLine = [[18.4, -33.9], [18.5, -33.9]];
    const line = lineOf({ id: 'h1', segments: twelve().segments, distanceM: 700, ascentM: 70, movingS: 420 });
    const h = trimmed(withSummary(walkOf({ id: 'h1', ...over }, line), s), part);
    return { ...h, distanceM: 700, ascentM: 70, movingS: 420 };
  };
  const eight = { ...cutTo(twelve(), part), startedAt: min(0), endedAt: min(7) };
  const north = (s: MeasuredSummary) => Math.max(...s.shape.flat().map((p) => p[1]));

  it('the shape, profile and places passed are of the part', () => {
    const now = summaryNow(stale(), eight)!;
    expect(now.passed).toEqual([{ name: 'Place 3', kind: 'peak', at: min(3) }]);
    expect(north(now)).toBeCloseTo(point(7)[1], 4);
    expect(now.profile!.at(-1)!.distanceM).toBe(700);
    expect(now.actual).toMatchObject({ elapsedS: 420, distanceM: 700, ascentM: 70, movingS: 420, stoppedS: 0 });
    expect(now.part).toEqual({ from: null, to: min(7) });
    expect(now.planned).toEqual(stale().summary!.planned);
  });

  it('a summary of another part gives no shape where the points are not here', () => {
    const now = summaryNow(stale({ routeId: 'r1' }), null)!;
    expect(now).toMatchObject({ shape: [], profile: null, passed: [], routeLine: [[18.4, -33.9], [18.5, -33.9]], part: { from: null, to: min(7) } });
    expect(now.actual).toMatchObject({ elapsedS: 420, distanceM: 700, stoppedS: 0 });
    expect(summaryNow(stale({ routeId: null }), null)!.routeLine).toBeNull();
    // Trimmed, and then the whole again: what is kept is of the part.
    const h = stale();
    const widened: Hike = { ...h, summary: { ...h.summary!, part: { from: null, to: min(7) } }, line: { ...h.line!, part: { from: null, to: null, movedAt: 2 } } };
    expect(summaryNow(widened, null)).toMatchObject({ shape: [], profile: null });
    expect(summaryNow(widened, null)).not.toHaveProperty('part');
  });

  it('a summary of this part is left as it is', () => {
    const h = stale();
    const own = { ...h, summary: { ...h.summary!, part: { from: null, to: min(7) } } };
    expect(summaryNow(own, eight)).toBe(measuredSummary(own));
    expect(summaryNow(own, null)).toBe(measuredSummary(own));
    const whole = { ...h, line: { ...h.line!, part: undefined } };
    expect(summaryNow(whole, null)).toBe(measuredSummary(whole));
    expect(summaryNow({ ...h, summary: undefined }, eight)).toBeNull();
  });

  it('hiding the ends of a part keeps which part it is of', () => {
    const h = stale({ hideEnds: false });
    const now = summaryNow(h, eight)!;
    for (const t of [eight, null]) expect(summaryAfterHideEnds({ ...h, hideEnds: true }, now, t)!.part).toEqual({ from: null, to: min(7) });
  });

  it('one made afterwards, or on finishing, says which part it is of and has no place outside it', async () => {
    const h = { ...stale(), summary: undefined };
    expect((await makeSummary(h, eight)).part).toEqual({ from: null, to: min(7) });
    await replaceAll({ hikes: [h], routeNotes: [], points: [{ id: 'h1', segments: twelve().segments, marks: [] }] });
    await summariseFinished('h1', { passed: [at(3), at(9)], plan: null });
    const [{ summary: made }] = get(visibleHikes);
    expect(made).toMatchObject({ part: { from: null, to: min(7) }, passed: [{ name: 'Place 3' }], actual: { elapsedS: 420 } });
    expect(north(made as MeasuredSummary)).toBeCloseTo(point(7)[1], 4);
    await resetTracksForTests();
  });
});

describe('making a summary afterwards', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    resetRouteLinesForTests();
  });

  function serve(index: unknown, lines: unknown) {
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      String(url).endsWith('routes-index.json') ? new Response(JSON.stringify(index))
        : String(url).endsWith('route-lines.geojson') ? new Response(JSON.stringify(lines))
          : new Response('', { status: 404 })
    ));
  }
  const line = Array.from({ length: 11 }, (_, i) => [18.4, -33.95 + i * 0.005, 100 + i * 20]);

  it("a route whose line loads gives the hike's plan: walked back the same way", async () => {
    serve([{ id: 'r1', title: 'Kloof' }], {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: { routeId: 'r1', segmentId: 'r1-a', role: 'main' }, geometry: { type: 'LineString', coordinates: line } }]
    });
    const plan = (await routePlan(hike({ routeId: 'r1' })))!;
    expect(plan).toMatchObject({ source: 'route', routeIds: ['r1'], label: 'Kloof', shape: 'out-and-back' });
    expect(plan.coords).toEqual(line);
    const s = await makeSummary(hike({ routeId: 'r1' }), track);
    await replaceAll({ hikes: [hike({ routeId: 'r1', line: null, distanceM: null, ascentM: null, movingS: null, visible: false })], routeNotes: [] });
    await summariseFinished('h1', { passed: [], plan: null });
    expect(measuredSummary(get(visibleHikes)[0])!.planned).toEqual(s.planned);
    expect(s.planned!.distanceM).toBeGreaterThan(2 * 5500);
  });

  it("a finished walk there and back was planned as long and as steep as the route's card says", async () => {
    serve([{ id: 'r1', title: 'Falls', shape: 'out-and-back' }], {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: { routeId: 'r1', segmentId: 'r1-a', role: 'main' }, geometry: { type: 'LineString', coordinates: line } }]
    });
    const card = wholeWalk(planStats(line as Point3[]), 'out-and-back');
    const { planned } = await makeSummary(hike({ routeId: 'r1' }), track);
    expect(planned).toMatchObject({ distanceM: Math.round(card.distanceM), ascentM: Math.round(card.ascentM!) });
  });

  it('a route not in the list, or no list, gives no plan', async () => {
    serve([], { type: 'FeatureCollection', features: [] });
    expect(await routePlan(hike({ routeId: 'r1' }))).toBeNull();
    expect(await routePlan(hike({ routeId: null }))).toBeNull();
  });

  it("times from the track where the hike's own cannot be read", async () => {
    serve([], { type: 'FeatureCollection', features: [] });
    const s = await makeSummary(hike({ startedAt: 'not a time', finishedAt: null }), track);
    expect(s.actual.elapsedS).toBe(3600);
  });

  it('links to the summary page by query, so the page is one file on the website too', () => {
    expect(hikeSummaryHref('', 'a b')).toBe('/hike?id=a%20b');
    expect(hikeSummaryHref('/app', 'h1')).toBe('/app/hike?id=h1');
  });
});

describe('summarising a hike just finished', () => {
  const free = { source: 'free' as const, routeIds: [], label: 'Walk', shape: null, coords: [], regionId: 'cape-town' };
  const stored = async (over: Partial<Hike> = {}) => replaceAll({ hikes: [hike(over)], routeNotes: [] });
  const summaryOf = () => measuredSummary(get(visibleHikes)[0]);
  afterEach(async () => {
    vi.restoreAllMocks();
    await resetTracksForTests();
  });

  it("is built from the hike's track, the passes and the hike's times, and stored on the hike", async () => {
    await stored();
    await updateHike('h1', {}, newLine('h1', { name: 'Walk', segments, marks: [] }, 'recorded'));
    await loadTracks();
    await summariseFinished('h1', { passed: passes, plan: free });
    expect(summaryOf()).toEqual(
      buildSummary({ plan: free, track: { segments }, passes, startedAt: T0, finishedAt: track.endedAt, hideEnds: false })
    );
  });

  it('without a recording it still has the passes and the time taken', async () => {
    await stored({ line: null, distanceM: null, ascentM: null, movingS: null, visible: false });
    await summariseFinished('h1', { passed: passes, plan: null });
    expect(summaryOf()!.passed.map((p) => p.name)).toEqual(['Gate', 'Breakfast Rock']);
    expect(summaryOf()!.actual).toMatchObject({ distanceM: null, elapsedS: 3600 });
  });

  it('a failure is logged, not thrown, and nothing is stored', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await stored({ line: null, distanceM: null, ascentM: null, movingS: null, visible: false });
    await expect(summariseFinished('h1', { passed: null as never, plan: null })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    expect(summaryOf()).toBeFalsy();
  });
});
