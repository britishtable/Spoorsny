import { describe, expect, it } from 'vitest';
import { CASES, hikeOf, trackOf } from './fixtures';
import { library } from './rule';

describe('the cases the server’s move is run on too', () => {
  it.each(CASES)('$name', ({ hikes, tracks, tombstones, expected }) => {
    const lib = library(hikes, tracks, new Set(tombstones));
    expect({
      hikes: lib.hikes.map(({ hike, line }) => ({ id: hike.id, line: line?.id ?? null })),
      routes: lib.routes.map((t) => t.id),
      adopt: lib.adopt.map(({ id, date }) => ({ id, date })),
      pair: lib.pair,
      unread: lib.unread
    }).toEqual(expected);
  });
});

it('a track a live hike points at is that hike’s line, and is nowhere else', () => {
  const lib = library([hikeOf({ id: 'h1', trackId: 't1' })], [trackOf({ id: 't1', source: 'recorded' })]);
  expect(lib.hikes).toHaveLength(1);
  expect(lib.hikes[0].line?.id).toBe('t1');
  expect(lib.routes).toEqual([]); expect(lib.adopt).toEqual([]);
});
it('a recorded track no hike points at is adopted under its own id, titled by its name, dated by its first point', () => {
  const t = trackOf({ id: 't2', source: 'recorded', name: 'Tokai morning', startedAt: Date.parse('2026-12-21T06:10:00+02:00'), endedAt: Date.parse('2026-12-21T09:00:00+02:00') });
  expect(library([], [t]).adopt).toEqual([{ id: 't2', trackId: 't2', title: 'Tokai morning', date: '2026-12-21', startedAt: new Date(t.startedAt!).toISOString(), finishedAt: new Date(t.endedAt!).toISOString(), updatedAt: new Date(t.endedAt!).toISOString() }]);
});
it('an imported track no hike points at is a route to follow', () => {
  expect(library([], [trackOf({ id: 't3', source: 'imported' })]).routes.map((r) => r.id)).toEqual(['t3']);
});
it('an imported track a hike points at is that hike’s line, not a route', () => {
  const lib = library([hikeOf({ id: 'h4', trackId: 't4' })], [trackOf({ id: 't4', source: 'imported' })]);
  expect(lib.routes).toEqual([]); expect(lib.hikes[0].line?.id).toBe('t4');
});
it.each([
  ['Track 17 Dec 2026', 'Hike 17 Dec 2026'], ['Track 1 Jan 2027', 'Hike 1 Jan 2027'],
  // September as an older and a newer phone shorten it.
  ['Track 5 Sep 2026', 'Hike 5 Sep 2026'], ['Track 5 Sept 2026', 'Hike 5 Sept 2026']
])('a recording under the name the app used to give, %s, is adopted as %s, its own name left alone', (name, title) => {
  const t = trackOf({ source: 'recorded', name });
  expect(library([], [t]).adopt[0].title).toBe(title);
  expect(t.name).toBe(name);
});
it.each([
  'Track', 'Track to the beacon', 'Track 17', 'Track 17 Dec', 'Track 17 December 2026', 'Track 07 Dec 2026', 'Track 32 Dec 2026', 'track 17 Dec 2026',
  'Track 17 dec 2026', 'Track 17 Dec 2026 ', 'Track 17 Dec 2026 with Sam', 'Jeep Track 17 Dec 2026', 'Track 2026-12-17', 'Track 17 Dec 26'
])('a recording the hiker named "%s" keeps that as its title', (name) => {
  expect(library([], [trackOf({ source: 'recorded', name })]).adopt[0].title).toBe(name);
});
it('a live recording whose hike was deleted is adopted; the deleted hike stays deleted', () => {
  const lib = library([hikeOf({ id: 'h5', trackId: 't5', deleted: true })], [trackOf({ id: 't5', source: 'recorded' })]);
  expect(lib.hikes).toEqual([]); expect(lib.adopt.map((a) => a.id)).toEqual(['t5']);
});
it('a tombstone under the track’s own id stops adoption', () => {
  expect(library([hikeOf({ id: 't6', trackId: 't6', deleted: true })], [trackOf({ id: 't6', source: 'recorded' })]).adopt).toEqual([]);
  expect(library([], [trackOf({ id: 't6', source: 'recorded' })], new Set(['t6'])).adopt).toEqual([]);
});
it('a deleted track is nothing, and its hike has no line', () => {
  const lib = library([hikeOf({ id: 'h7', trackId: 't7' })], [trackOf({ id: 't7', deleted: true })]);
  expect(lib.hikes[0].line).toBeNull(); expect(lib.routes).toEqual([]); expect(lib.adopt).toEqual([]);
});
it('of two hikes on one track the older takes the line', () => {
  const lib = library([hikeOf({ id: 'new', trackId: 't8', startedAt: '2026-12-02T08:00:00Z' }), hikeOf({ id: 'old', trackId: 't8', startedAt: '2026-12-01T08:00:00Z' })], [trackOf({ id: 't8' })]);
  expect(lib.hikes.find((h) => h.hike.id === 'old')?.line?.id).toBe('t8');
  expect(lib.hikes.find((h) => h.hike.id === 'new')?.line).toBeNull();
});
it('a hike made for a track is not listed while another live hike points at it, whether the track is here, deleted or missing', () => {
  const made = hikeOf({ id: 't', trackId: 't' });
  const own = hikeOf({ id: 'own', trackId: 't' });
  const listed = (hikes: typeof made[], tracks: ReturnType<typeof trackOf>[]) => library(hikes, tracks).hikes.map((h) => h.hike.id);
  for (const tracks of [[trackOf({ id: 't' })], [trackOf({ id: 't', deleted: true, segments: [] })], []]) {
    expect(listed([made, own], tracks)).toEqual(['own']);
    expect(listed([made, { ...own, deleted: true }], tracks)).toEqual(['t']);
  }
});
it('a hike with no line and a recording of the same day whose times overlap it are paired, not adopted', () => {
  const h = hikeOf({ id: 'h9', trackId: null, date: '2026-12-21', startedAt: '2026-12-21T05:00:00Z', finishedAt: '2026-12-21T07:30:00Z' });
  const t = trackOf({ id: 't9', source: 'recorded', startedAt: Date.parse('2026-12-21T05:01:00Z'), endedAt: Date.parse('2026-12-21T08:10:00Z') });
  const lib = library([h], [t]);
  expect(lib.pair).toEqual([{ hikeId: 'h9', trackId: 't9' }]); expect(lib.adopt).toEqual([]);
});
it('a hike logged by hand is never paired', () => {
  expect(library([hikeOf({ id: 'h10', trackId: null, date: '2026-12-21', startedAt: null, finishedAt: null })], [trackOf({ id: 't10', source: 'recorded', startedAt: Date.parse('2026-12-21T05:01:00Z'), endedAt: Date.parse('2026-12-21T08:10:00Z') })]).pair).toEqual([]);
});
it('a recording with no times or under two points is counted unread, not adopted', () => {
  expect(library([], [trackOf({ id: 't11', source: 'recorded', startedAt: null, endedAt: null })])).toMatchObject({ adopt: [], routes: [], unread: 1 });
});
it('hikes come newest first, by when they started, else their date', () => {
  const lib = library([
    hikeOf({ id: 'undated', date: null }),
    hikeOf({ id: 'oldest', date: '2026-12-01', startedAt: '2026-12-01T08:00:00Z' }),
    hikeOf({ id: 'newest', date: '2026-12-09', startedAt: '2026-12-09T08:00:00Z' }),
    hikeOf({ id: 'by date', date: '2026-12-05' })
  ], []);
  expect(lib.hikes.map((h) => h.hike.id)).toEqual(['newest', 'by date', 'oldest', 'undated']);
});
it('a track whose points are not downloaded yet is still a line, and still adopted', () => {
  const away = { segments: [], needsFile: true };
  const lib = library([hikeOf({ id: 'h', trackId: 'owned' })], [trackOf({ id: 'owned', ...away }), trackOf({ id: 'free', ...away })]);
  expect(lib.hikes[0].line?.id).toBe('owned');
  expect(lib.adopt.map((a) => a.id)).toEqual(['free']);
  expect(lib.unread).toBe(0);
});
it('a recording of one point is counted unread', () => {
  expect(library([], [trackOf({ segments: [[[18.4, -34, null, 0]], []] })])).toMatchObject({ adopt: [], pair: [], unread: 1 });
});
it('two hikes and two recordings of one day are paired by the nearest start, each once', () => {
  const day = (id: string, from: string, to: string) =>
    hikeOf({ id, date: '2026-12-21', startedAt: `2026-12-21T${from}:00Z`, finishedAt: `2026-12-21T${to}:00Z` });
  const rec = (id: string, from: string, to: string) =>
    trackOf({ id, startedAt: Date.parse(`2026-12-21T${from}:00Z`), endedAt: Date.parse(`2026-12-21T${to}:00Z`) });
  // The long recording overlaps both hikes; the short one only the second.
  const lib = library([day('late', '09:00', '10:00'), day('early', '05:00', '08:00')], [rec('long', '05:05', '11:00'), rec('short', '09:10', '09:50')]);
  expect(lib.pair).toHaveLength(2);
  expect(lib.pair).toEqual(expect.arrayContaining([{ hikeId: 'early', trackId: 'long' }, { hikeId: 'late', trackId: 'short' }]));
  expect(lib.adopt).toEqual([]);
  // With one hike, the further recording is a walk of its own.
  const one = library([day('late', '09:00', '10:00')], [rec('long', '05:05', '11:00'), rec('short', '09:10', '09:50')]);
  expect(one.pair).toEqual([{ hikeId: 'late', trackId: 'short' }]);
  expect(one.adopt.map((a) => a.id)).toEqual(['long']);
});
it('a hike and a recording that share under a minute, or are of different days, are not paired', () => {
  const h = hikeOf({ id: 'h', date: '2026-12-21', startedAt: '2026-12-21T05:00:00Z', finishedAt: '2026-12-21T07:00:00Z' });
  const from = (iso: string) => trackOf({ id: 't', startedAt: Date.parse(iso), endedAt: Date.parse('2026-12-21T09:00:00Z') });
  expect(library([h], [from('2026-12-21T06:59:01Z')])).toMatchObject({ pair: [], adopt: [{ id: 't' }] });
  expect(library([h], [from('2026-12-21T06:59:00Z')]).pair).toHaveLength(1);
  expect(library([{ ...h, date: '2026-12-20' }], [from('2026-12-21T06:00:00Z')])).toMatchObject({ pair: [], adopt: [{ id: 't' }] });
});
it('only a live hike that never had a line, and a recording, are paired', () => {
  const h = hikeOf({ id: 'h', startedAt: '2026-12-01T08:00:00Z', finishedAt: '2026-12-01T09:00:00Z' });
  expect(library([{ ...h, deleted: true }], [trackOf()]).pair).toEqual([]);
  expect(library([{ ...h, trackId: 'gone' }], [trackOf()]).pair).toEqual([]);
  expect(library([h], [trackOf({ source: 'imported' })])).toMatchObject({ pair: [], routes: [{ id: 'track' }] });
});
it('a recording is dated by the day in South Africa, whatever zone the phone is set to', () => {
  const t = trackOf({ id: 't', startedAt: Date.parse('2026-12-21T22:30:00Z'), endedAt: Date.parse('2026-12-22T01:00:00Z') });
  expect(library([], [t]).adopt[0].date).toBe('2026-12-22');
});
it('a live hike with a recording’s own id and no link owns it, and is not paired with another', () => {
  const h = hikeOf({ id: 't', startedAt: '2026-12-01T08:00:00Z', finishedAt: '2026-12-01T10:00:00Z' });
  const lib = library([h], [trackOf({ id: 'other' }), trackOf({ id: 't' })]);
  expect(lib.hikes[0].line?.id).toBe('t');
  expect(lib).toMatchObject({ pair: [], adopt: [{ id: 'other' }], unread: 0 });
});
it('a recording another hike points at stays that hike’s, whoever has its id', () => {
  const lib = library([hikeOf({ id: 't' }), hikeOf({ id: 'h', trackId: 't' })], [trackOf({ id: 't' })]);
  expect(lib.hikes.map((h) => [h.hike.id, h.line?.id ?? null])).toEqual([['h', 't'], ['t', null]]);
});
it('a recording whose id is taken by a hike with another line is counted, not lost', () => {
  const lib = library([hikeOf({ id: 't', trackId: 'other' })], [trackOf({ id: 't' }), trackOf({ id: 'other' })]);
  expect(lib.hikes[0].line?.id).toBe('other');
  expect(lib).toMatchObject({ adopt: [], pair: [], unread: 1 });
});
it('a tombstone under a recording’s own id stops it being paired too', () => {
  const h = hikeOf({ id: 'h', startedAt: '2026-12-01T08:00:00Z', finishedAt: '2026-12-01T09:00:00Z' });
  expect(library([h], [trackOf({ id: 't' })]).pair).toHaveLength(1);
  expect(library([h], [trackOf({ id: 't' })], new Set(['t']))).toMatchObject({ pair: [], adopt: [], routes: [{ id: 't' }], unread: 0 });
});
it('a recording with only one of its two times is counted unread', () => {
  expect(library([], [trackOf({ id: 'a', endedAt: null }), trackOf({ id: 'b', startedAt: null })])).toMatchObject({ adopt: [], pair: [], unread: 2 });
});
