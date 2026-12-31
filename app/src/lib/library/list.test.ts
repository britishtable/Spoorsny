import { describe, expect, it } from 'vitest';
import type { MeasuredSummary } from '$lib/hike/summary';
import type { TrackPt } from '$lib/tracks/gpx';
import { withSummary } from './figures';
import { trackOf } from './fixtures';
import { walkOf } from './seed-fixtures';
import { filter, group, regions, rowOf, timeOf, totals, years, type Filters, type Row } from './list';
import type { OwnHike } from './store';

const none: Filters = { text: '', year: null, region: null, photos: false, visibility: null };

const LABELS: Record<string, string> = { 'cape-town': 'Table Mountain & the Peninsula', cederberg: 'Cederberg' };
const ROUTES: Record<string, { title: string; region: string }> = {
  skeleton: { title: 'Skeleton Gorge', region: 'cape-town' },
  'table-mountain--newlands-east--nursery-ravine': { title: 'Nursery Ravine', region: 'cape-town' }
};
const PHOTOS: Record<string, number> = { 'h-tokai': 6, 'h-skeleton': 1 };
const ctx = {
  routeTitle: (id: string) => ROUTES[id]?.title ?? null,
  routeRegion: (id: string) => ROUTES[id]?.region ?? null,
  regionLabel: (id: string) => LABELS[id] ?? id,
  photos: (id: string) => PHOTOS[id] ?? 0
};

/** A recording from the account with its figures as they are, taking `min` minutes; its points are here. */
const lineOf = (distanceM: number, ascentM: number | null, min = 120, partial = {}) => {
  const startedAt = Date.parse('2026-12-01T06:00:00Z');
  // Measured already, as well as this build can: the figures are the record's.
  return trackOf({ distanceM, ascentM, startedAt, endedAt: startedAt + min * 60_000, measuredOn: 1e9, ...partial });
};
const CEDERBERG: { bbox: [number, number, number, number] } = { bbox: [19.1, -32.4, 19.2, -32.3] };
const AT_SEA: { bbox: [number, number, number, number] } = { bbox: [5, -50, 5.1, -49.9] };

const recorded: OwnHike = {
  hike: walkOf({ id: 'h-tokai', title: 'Tokai forest', date: '2026-12-21', visibility: 'FRIENDS', startedAt: '2026-12-21T06:00:00Z', finishedAt: '2026-12-21T09:50:00Z' }),
  line: lineOf(11_200, 640, 230)
};
const skeleton: OwnHike = {
  hike: walkOf({ id: 'h-skeleton', routeId: 'skeleton', title: '', date: '2026-12-03', notes: 'Slippery ladders' }),
  line: lineOf(8_400, 700)
};
const cederberg: OwnHike = {
  hike: walkOf({ id: 'h-ceder', title: 'Wolfberg Cracks', description: 'With Zoë', date: '2026-11-08', visibility: 'PUBLIC', shareConfirmed: true }),
  line: lineOf(9_800, 330, 120, CEDERBERG)
};
const byHand: OwnHike = { hike: walkOf({ id: 'h-hand', title: 'Lion’s Head', visibility: 'FRIENDS' }), line: null };
const waitingHike: OwnHike = {
  hike: walkOf({ id: 'h-wait' }), line: lineOf(5_000, 100, 90, { segments: [], needsFile: true, visible: true })
};

const row = (h: OwnHike) => rowOf(h, ctx);
const rows = [recorded, skeleton, cederberg].map(row);
const byHandRow = row(byHand);
const noDateRow = row({ hike: walkOf({ id: 'h-undated', date: null }), line: null });
const farRow = row({ hike: walkOf({ id: 'h-far' }), line: lineOf(3_000, 10, 60, AT_SEA) });
const ids = (list: Row[]) => list.map((r) => r.id);

const summaryOf = (actual: Partial<MeasuredSummary['actual']>): MeasuredSummary => ({
  version: 1, planned: null, pace: null, passed: [], shape: [[[18.4, -34], [18.5, -34]]], routeLine: null, profile: null,
  actual: { distanceM: null, ascentM: null, elapsedS: 0, movingS: null, stoppedS: null, ...actual }
});

describe('rowOf', () => {
  it('says the distance, climb and time from start to end', () => {
    expect(row(recorded).figures).toBe('11.2 km · 640 m · 3 h 50');
    expect(row(recorded)).toMatchObject({ km: 11.2, climbM: 640 });
  });

  it("a hike's time is from its start to its finish", () => {
    // Its Start was tapped before the first fix, and its line is of less.
    expect(row({ ...recorded, line: lineOf(11_200, 640, 200) }).figures).toBe('11.2 km · 640 m · 3 h 50');
    expect(timeOf({ hike: recorded.hike, line: null })).toBe('3 h 50');
    // One that says neither takes its line's.
    expect(row({ hike: walkOf({ startedAt: null, finishedAt: null }), line: lineOf(11_200, 640, 200) }).figures).toBe('11.2 km · 640 m · 3 h 20');
  });

  it('says where it was, who sees it and how many photos', () => {
    expect(rowOf(recorded, { ...ctx, regionLabel: () => 'Tokai' }).about).toBe('Tokai · Friends · 6 photos');
    expect(row(skeleton).about).toBe('Table Mountain & the Peninsula · Only you · 1 photo');
    expect(row(cederberg).about).toBe('Cederberg · Everyone');
  });

  it('leaves out an area and photos it does not have', () => {
    expect(farRow.about).toBe('Only you');
    expect(farRow).toMatchObject({ region: null, regionLabel: '' });
  });

  it('a hike logged by hand is only yours until you have chosen', () => {
    expect(byHandRow).toMatchObject({ visibility: 'PRIVATE', about: 'Only you' });
  });

  it('leaves out a climb nobody knows', () => {
    expect(row({ hike: walkOf(), line: lineOf(640, null, 45) })).toMatchObject({ figures: '640 m · 45 min', climbM: 0 });
  });

  it('is dated by the hike’s own day', () => {
    expect(row(recorded)).toMatchObject({ date: '2026-12-21', day: '21 Dec 2026', year: 2026 });
    expect(noDateRow).toMatchObject({ date: null, day: 'No date', year: null });
  });

  it('goes by its route’s name, else its own', () => {
    expect(row(skeleton).title).toBe('Skeleton Gorge');
    expect(row(recorded).title).toBe('Tokai forest');
    expect(row({ hike: walkOf({ title: ' ' }), line: null }).title).toBe('Untitled hike');
  });

  it('a route it cannot name leaves the hike its own title, and its line’s region', () => {
    const unknown = (title: string) => row({ hike: walkOf({ routeId: 'gone', title }), line: lineOf(1_000, 1, 60, CEDERBERG) });
    expect(unknown('My way')).toMatchObject({ title: 'My way', region: 'cederberg' });
    expect(unknown('').title).toBe('Hike');
  });

  it('a hike on a retired route is on the one that took its place', () => {
    expect(row({ hike: walkOf({ routeId: 'osm-7057849', title: '' }), line: null })).toMatchObject({ title: 'Nursery Ravine', region: 'cape-town' });
  });

  it('takes its route’s region before its line’s', () => {
    expect(row({ hike: walkOf({ routeId: 'skeleton' }), line: lineOf(1_000, 1, 60, CEDERBERG) }).region).toBe('cape-town');
  });

  it('has its line’s shape, and whether it is on the map', () => {
    expect(row(recorded)).toMatchObject({ hasLine: true, waiting: false, onMap: false });
    expect(row(recorded).shape).toMatch(/^M/);
    expect(row({ ...recorded, line: { ...recorded.line!, visible: true } }).onMap).toBe(true);
  });

  it('draws a long walk with at most forty points', () => {
    const points = Array.from({ length: 5_000 }, (_, i): TrackPt => [18.4 + i / 1e5, -34 + Math.sin(i / 90) / 100, null, null]);
    const { shape } = row({ hike: walkOf(), line: lineOf(9_000, 10, 60, { segments: [points] }) });
    expect(shape!.split(/[ML]/).length - 1).toBeLessThanOrEqual(40);
  });

  it('one whose points have not downloaded has the record’s figures and no shape', () => {
    expect(row(waitingHike)).toMatchObject({ waiting: true, shape: null, hasLine: true, onMap: true, figures: '5.0 km · 100 m · 1 h 30' });
  });

  it('one with no line has no shape, and no figures unless its summary does', () => {
    expect(byHandRow).toMatchObject({ hasLine: false, shape: null, waiting: false, onMap: false, figures: '', km: 0, climbM: 0 });
    const kept = row({ hike: withSummary(walkOf(), summaryOf({ distanceM: 7_300, ascentM: 1_210, elapsedS: 9_000 })), line: null });
    expect(kept).toMatchObject({ hasLine: false, shape: null, figures: '7.3 km · 1,210 m · 2 h 30', km: 7.3, climbM: 1210 });
    expect(row({ hike: withSummary(walkOf(), summaryOf({ elapsedS: 3_600 })), line: null }).figures).toBe('1 h');
  });
});

describe('a day that is no day, as an edited backup can carry', () => {
  const odd = row({ hike: walkOf({ id: 'h-odd', date: '2026-13-45' }), line: null });

  it('is said as it stands, and so is its month', () => {
    expect(odd.day).toBe('2026-13-45');
    expect(group([odd, ...rows], 'date', 'newest').map((g) => g.heading)).toEqual(['2026-13', 'December 2026', 'November 2026']);
  });
});

describe('totals', () => {
  it('counts the hikes and adds up their figures', () => {
    expect(totals(rows)).toBe('3 hikes · 29.4 km · 1,670 m climbed');
  });
  it('a hike with no figures counts and adds none', () => {
    expect(totals([byHandRow])).toBe('1 hike');
    expect(totals([...rows, byHandRow])).toBe('4 hikes · 29.4 km · 1,670 m climbed');
    expect(totals([])).toBe('0 hikes');
  });
  it('says a long way in whole kilometres', () => {
    expect(totals([{ ...rows[0], km: 1213.6, climbM: 11_480 }])).toBe('1 hike · 1,214 km · 11,480 m climbed');
  });
});

describe('filter', () => {
  const find = (text: string) => ids(filter([...rows, byHandRow], { ...none, text }));

  it('with nothing asked keeps every row, in order', () => {
    expect(find('')).toEqual(['h-tokai', 'h-skeleton', 'h-ceder', 'h-hand']);
    expect(find('  – ')).toHaveLength(4);
  });
  it('finds a title, a route’s name, an area and the hiker’s words, whatever the case or accents', () => {
    expect(ids(filter(rows, { ...none, text: 'skel' }))).toEqual(['h-skeleton']);
    expect(find('TOKAI')).toEqual(['h-tokai']);
    expect(find('peninsula')).toEqual(['h-tokai', 'h-skeleton']);
    expect(find('ladders')).toEqual(['h-skeleton']);
    expect(find('zoe')).toEqual(['h-ceder']);
    expect(find('zoë')).toEqual(['h-ceder']);
    expect(find("lion's")).toEqual(['h-hand']);
  });
  it('finds a hike by the title it was given though its route names it', () => {
    const named = row({ hike: walkOf({ id: 'both', routeId: 'skeleton', title: 'Birthday walk' }), line: null });
    expect(named.title).toBe('Skeleton Gorge');
    expect(ids(filter([named], { ...none, text: 'birthday' }))).toEqual(['both']);
  });
  it('wants every word, each from its start', () => {
    expect(find('gorge skel')).toEqual(['h-skeleton']);
    expect(find('skeleton tokai')).toEqual([]);
    expect(find('keleton')).toEqual([]);
  });
  it('keeps those with photos', () => {
    const kept = filter(rows, { ...none, photos: true });
    expect(ids(kept)).toEqual(['h-tokai', 'h-skeleton']);
    expect(kept.every((r) => r.photos > 0)).toBe(true);
  });
  it('keeps a year, a region and who sees it, all together', () => {
    const older = row({ hike: walkOf({ id: 'h-older', date: '2024-02-29' }), line: null });
    expect(ids(filter([...rows, older], { ...none, year: 2024 }))).toEqual(['h-older']);
    expect(ids(filter(rows, { ...none, region: 'cederberg' }))).toEqual(['h-ceder']);
    expect(ids(filter(rows, { ...none, visibility: 'PRIVATE' }))).toEqual(['h-skeleton']);
    expect(filter(rows, { ...none, region: 'cederberg', visibility: 'PRIVATE' })).toEqual([]);
  });
});

describe('group', () => {
  it('by date has the months, newest first, each with its count and distance', () => {
    const want = [['December 2026', '2 hikes · 19.6 km'], ['November 2026', '1 hike · 9.8 km']];
    expect(group(rows, 'date', 'newest').map((g) => [g.heading, g.note])).toEqual(want);
    // Whatever order the rows come in, and however they are sorted within.
    expect(group([...rows].reverse(), 'date', 'climb').map((g) => [g.heading, g.note])).toEqual(want);
  });
  it('by date has those of no day last', () => {
    expect(group([noDateRow], 'date', 'newest')[0].heading).toBe('No date');
    expect(group([noDateRow, ...rows], 'date', 'newest').at(-1)).toMatchObject({ heading: 'No date', note: '1 hike' });
  });
  it('by area has the most walked first, and Elsewhere last however many are there', () => {
    expect(group(rows, 'area', 'newest').map((g) => g.heading)).toEqual(['Table Mountain & the Peninsula', 'Cederberg']);
    expect(group([farRow], 'area', 'newest')[0].heading).toBe('Elsewhere');
    expect(group([farRow, farRow, farRow, ...rows], 'area', 'newest').at(-1)!.heading).toBe('Elsewhere');
  });
  it('by area goes by name where two have as many', () => {
    expect(group([rows[0], rows[2]], 'area', 'newest').map((g) => g.heading)).toEqual(['Cederberg', 'Table Mountain & the Peninsula']);
  });
  it('sorts within a group', () => {
    const peninsula = (sort: 'newest' | 'longest' | 'climb') => ids(group([...rows].reverse(), 'area', sort)[0].rows);
    expect(peninsula('newest')).toEqual(['h-tokai', 'h-skeleton']);
    expect(peninsula('longest')).toEqual(['h-tokai', 'h-skeleton']);
    expect(peninsula('climb')).toEqual(['h-skeleton', 'h-tokai']);
  });
  it('keeps the order given for two of one day, and leaves the rows it was given alone', () => {
    const day = ['b', 'a'].map((id) => ({ ...rows[0], id }));
    expect(ids(group(day, 'date', 'newest')[0].rows)).toEqual(['b', 'a']);
    const given = [...rows].reverse();
    group(given, 'date', 'newest');
    expect(ids(given)).toEqual(['h-ceder', 'h-skeleton', 'h-tokai']);
  });
  it('gives each group a key of its own, and none for no rows', () => {
    const keys = group([...rows, noDateRow], 'date', 'newest').map((g) => g.key);
    expect(new Set(keys).size).toBe(3);
    expect(group([], 'area', 'newest')).toEqual([]);
  });
});

describe('years and regions', () => {
  it('has each year once, newest first', () => {
    const older = { ...rows[0], year: 2024 };
    expect(years([older, ...rows, noDateRow])).toEqual([2026, 2024]);
  });
  it('has each region once, most hikes first, then by name', () => {
    expect(regions([rows[2], ...rows.slice(0, 2), farRow])).toEqual([
      { id: 'cape-town', label: 'Table Mountain & the Peninsula' }, { id: 'cederberg', label: 'Cederberg' }
    ]);
    expect(regions([rows[0], rows[2]]).map((r) => r.id)).toEqual(['cederberg', 'cape-town']);
  });
});
