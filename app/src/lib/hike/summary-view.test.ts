import { describe, expect, it } from 'vitest';
import { buildSummary, type HikeSummary } from './summary';
import { clockTime, hikeDay, mapLines, profileLine, summaryAfterHideEnds, summaryChips } from './summary-view';
import { totalDistanceM } from '../map/profile';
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
  id: 'h1', routeId: null, title: 'Walk', description: '', hideEnds: false, trackId: 't1', date: '2026-12-21', notes: '',
  visibility: 'FRIENDS', notesVisibility: 'PRIVATE', startedAt: new Date(T0).toISOString(),
  finishedAt: new Date(T0 + 40 * 90_000).toISOString(), updatedAt: '', deleted: false, owner: null, pending: false, ...over
});

const built = (hideEnds: boolean): HikeSummary =>
  buildSummary({ plan: null, track: { segments }, passes, startedAt: T0, finishedAt: T0 + 40 * 90_000, hideEnds });

const summary = (over: Partial<HikeSummary> = {}): HikeSummary => ({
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
  it('as chips: distance and climb of the plan, time moving and stopped, pace against Naismith', () => {
    expect(summaryChips(summary()).map((c) => `${c.label} ${c.value}`)).toEqual([
      'Distance 5.2 km of 5.6 km planned',
      'Climb 320 m of 350 m planned',
      'Time 1 h 40 moving · 20 min stopped',
      'Pace 1.1× Naismith'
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
    expect(summaryChips(s).map((c) => `${c.label} ${c.value}`)).toEqual(['Distance 5.2 km', 'Time 1 h moving', 'Pace 1.1× Naismith']);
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

  it('turned off without the track: left as it is', () => {
    expect(summaryAfterHideEnds(hike({ hideEnds: false }), summary(), null)).toBeNull();
  });
});
