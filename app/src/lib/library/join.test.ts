import 'fake-indexeddb/auto';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hike, LinePart } from '$lib/data/types';
import { getAllHikes, getMeta, setMeta } from '$lib/journal/db';
import { applyServerHike, deleteHike, hikes, hydrate, journalLoaded, setClockForTests, viewer } from '$lib/journal/store';
import * as photos from '$lib/photos/store';
import type { TrackPt } from '$lib/tracks/gpx';
import { measure } from '$lib/tracks/measure';
import { loadTracks, resetTracksForTests, savedTracks } from '$lib/tracks/store';
import { trackOf } from './fixtures';
import { joinsOf, joinSplitHikes, takeApartUnsent } from './join';
import type { Points } from './move';
import { pointsHere } from './points';
import { clearLibrary, walkOf } from './seed-fixtures';

const at = (time: string) => Date.parse(`2026-12-21T${time}:00Z`);
const iso = (time: string) => new Date(at(time)).toISOString();
/** A point every ten minutes, each to one side of the last. */
const walk = (from: string, to: string): TrackPt[] => {
  const out: TrackPt[] = [];
  for (let t = at(from), i = 0; t <= at(to); t += 600_000, i++) out.push([18.4 + (i % 2) * 0.001, -33.95 + i * 0.002, 100 + i, t]);
  return out;
};
const points = (from = '06:00', to = '09:30', id = 'rec'): Points => ({ id, segments: [walk(from, to)], marks: [] });
const mine = (over: Partial<Hike> = {}): Hike =>
  walkOf({ id: 'h1', title: 'Mine', date: '2026-12-21', startedAt: iso('06:00'), finishedAt: iso('08:00'), ...over });
/** The hike made for a recording, as the move makes it. */
function made(over: Partial<Hike> = {}, p: Points = points(), part?: LinePart): Hike {
  const { distanceM, ascentM, movingS, startedAt, endedAt, bbox } = measure(p);
  const line = trackOf({ id: p.id, segments: p.segments, distanceM: distanceM, ascentM, movingS, startedAt, endedAt, bbox, uploaded: true });
  const h = walkOf({
    id: p.id, title: 'Hike 21 Dec 2026', date: '2026-12-21', startedAt: new Date(startedAt!).toISOString(), finishedAt: new Date(endedAt!).toISOString()
  }, line);
  return { ...h, line: { ...h.line!, ...(part && { part }) }, ...over };
}
const joins = (list: Hike[], p: Points[] = [points()], withPhotos: string[] = []) =>
  joinsOf(list, new Map(p.map((x) => [x.id, x])), new Set(withPhotos)).joins;
const JOIN = { hikeId: 'h1', madeId: 'rec', part: { from: null, to: at('08:00'), movedAt: at('08:00') } };

describe('what to join', () => {
  it('a hike and its recording split by "ended earlier" are one, and the line ends where the hike did', () => {
    expect(joins([mine(), made()])).toEqual([JOIN]);
  });

  it('a recording begun before the hike starts where the hike did', () => {
    const p = points('05:30', '07:50');
    expect(joins([mine(), made({}, p)], [p])).toEqual([{ ...JOIN, part: { from: at('06:00'), to: null, movedAt: at('08:00') } }]);
  });

  it('one the hiker wrote in, shared or put a photo on is left', () => {
    for (const over of [{ notes: 'n' }, { description: 'd' }, { review: { enjoyment: 4 } }, { visibility: 'FRIENDS' }, { routeId: 'r9' }] as Partial<Hike>[]) {
      expect(joins([mine(), made(over)]), JSON.stringify(over)).toEqual([]);
    }
    expect(joins([mine(), made()], undefined, ['rec'])).toEqual([]);
  });

  it('a hike that is shared is left', () => {
    for (const visibility of ['FRIENDS', 'PUBLIC'] as const) expect(joins([mine({ visibility }), made()])).toEqual([]);
  });

  it('a recording whose own hike is left is not given to another, and no other recording to that hike', () => {
    const near = made({ notes: 'n' });
    const p = points('06:10', '09:40', 'rec2');
    expect(joins([mine(), near, made({}, p)], [points(), p])).toEqual([]);
  });

  it('a hike that had a line, or has figures of one, is given none', () => {
    const shape = { version: 1 as const, planned: null, actual: { elapsedS: 7200, stoppedS: null }, pace: null, passed: [], routeLine: null, profile: null, shape: [[[18, -33], [18.1, -33]]] as [number, number][][] };
    for (const over of [{ lineRemoved: true }, { distanceM: 5000 }, { summary: shape }, { leftPart: { from: null, to: 1, movedAt: 1, fileId: 'own' } }, { deleted: true }] as Partial<Hike>[]) {
      expect(joins([mine(over), made()]), JSON.stringify(over)).toEqual([]);
    }
    expect(joins([mine({ summary: { ...shape, shape: [] } }), made()])).toEqual([JOIN]);
  });

  it('a hike logged by hand is given none', () => {
    expect(joins([mine({ startedAt: null, finishedAt: null }), made()])).toEqual([]);
  });

  it('a hike of another day, or that shares under a minute, is given none', () => {
    expect(joins([mine({ date: '2026-12-20' }), made()])).toEqual([]);
    expect(joins([mine({ finishedAt: new Date(at('06:00') + 59_000).toISOString() }), made()])).toEqual([]);
  });

  it('the points not here, both are left for later, where they could be joined with them', () => {
    const none = (list: Hike[]) => joinsOf(list, new Map(), new Set());
    expect(none([mine(), made()])).toEqual({ joins: [], later: true });
    expect(none([mine({ visibility: 'FRIENDS' }), made()])).toEqual({ joins: [], later: false });
    expect(none([mine(), made({ notes: 'n' })])).toEqual({ joins: [], later: false });
  });

  it('two that share less than half of the hike are two walks', () => {
    const p = points('06:00', '09:30');
    expect(joins([mine({ startedAt: iso('04:00'), finishedAt: iso('06:10') }), made({}, p)], [p])).toEqual([]);
    expect(joins([mine({ startedAt: iso('05:00'), finishedAt: iso('06:59') }), made({}, p)], [p])).toEqual([]);
    expect(joins([mine({ startedAt: iso('05:00'), finishedAt: iso('07:01') }), made({}, p)], [p])).toMatchObject([{ part: { from: null, to: at('07:01') } }]);
  });

  it('a hike this phone has had a line for is given none', () => {
    expect(joins([mine({ lineKnown: true }), made()])).toEqual([]);
  });

  it('a recording another hike has too is left', () => {
    expect(joins([mine(), made(), { ...made(), id: 'other' }])).toEqual([]);
  });

  it('with under two points of it in the hike, both are left', () => {
    expect(joins([mine({ startedAt: new Date(at('06:00') - 60_000).toISOString(), finishedAt: new Date(at('06:00') + 120_000).toISOString() }), made()])).toEqual([]);
  });

  it("the made hike's marks wider than the hike's finish do not widen it, and the join counts as later than they do", () => {
    const movedAt = at('12:00');
    expect(joins([mine(), made({}, undefined, { from: null, to: null, movedAt })])[0].part).toEqual({ from: null, to: at('08:00'), movedAt: movedAt + 1 });
  });

  it('the made hike trimmed narrower: the narrower end of each side is kept', () => {
    const movedAt = at('07:00');
    expect(joins([mine(), made({}, undefined, { from: at('06:30'), to: at('09:00'), movedAt })])[0].part).toEqual({ from: at('06:30'), to: at('08:00'), movedAt: at('08:00') + 1 });
    expect(joins([mine(), made({}, undefined, { from: null, to: at('07:00'), movedAt })])[0].part).toEqual({ from: null, to: at('07:00'), movedAt: at('08:00') + 1 });
    // Nothing of what the hiker left of it is in the hike.
    expect(joins([mine(), made({}, undefined, { from: at('08:30'), to: null, movedAt })])).toEqual([]);
  });
});

describe('the step on the phone', () => {
  const hike = (id = 'h1') => get(hikes).get(id)!;
  const shown = () => get(savedTracks).find((t) => t.id === 'rec')!.segments.flat();
  const put = async (list: Hike[], p: Points | undefined = points()) => {
    for (const h of list) await applyServerHike(h, h.line && p ? { points: p } : undefined);
  };
  const on = (owner: string) => [mine({ owner }), made({ owner })];
  /** As the account's answer to the hike leaves it. */
  const taken = async () => {
    const { untaken: _u, partWaiting: _w, ...line } = hike().line!;
    await applyServerHike({ ...hike(), pending: false, line });
  };

  beforeEach(async () => {
    setClockForTests(() => '2026-12-31T08:00:00.000Z');
    viewer.set(null);
    await resetTracksForTests();
    await clearLibrary();
    await loadTracks();
    journalLoaded.set(true);
    for (const me of ['none', 'user-a']) for (const k of ['joined', 'joinedAway']) await setMeta(`${k}:${me}`, undefined);
  });
  afterEach(() => { setClockForTests(null); vi.restoreAllMocks(); });

  it('on no account the hike has the line up to its finish, every point is kept, and the made hike is gone', async () => {
    await put([mine({ notes: 'windy' }), made()]);
    await joinSplitHikes(null);
    const of = measure({ segments: [walk('06:00', '08:00')] });
    expect(hike()).toMatchObject({
      title: 'Mine', notes: 'windy', startedAt: iso('06:00'), finishedAt: iso('08:00'), updatedAt: mine().updatedAt, distanceM: of.distanceM, ascentM: of.ascentM,
      line: { fileId: 'rec', endedAt: at('08:00'), part: JOIN.part }
    });
    expect(shown()).toEqual(walk('06:00', '08:00'));
    expect(get(pointsHere).get('rec')!.segments).toEqual(points().segments);
    expect(hike('rec')).toMatchObject({ deleted: true, line: null, title: '' });
    expect((await getAllHikes()).map((h) => [h.id, h.deleted, h.line?.fileId ?? null]).sort()).toEqual([['h1', false, 'rec'], ['rec', true, null]]);
  });

  it('only the hikes of the one asked for are joined', async () => {
    await put(on('user-a'));
    await joinSplitHikes(null);
    expect(hike().line).toBeNull();
    await put([mine({ owner: 'user-a' }), made({ owner: 'user-b' })]);
    await joinSplitHikes('user-a');
    expect(hike().line).toBeNull();
  });

  it('a summary made without the line is of the line now', async () => {
    const summary = { version: 1 as const, planned: null, actual: { elapsedS: 7200, stoppedS: null }, pace: null, shape: [], routeLine: null, profile: null, passed: [{ name: 'The dam', kind: 'dam', at: at('07:00') }] };
    await put([mine({ summary }), made()]);
    await joinSplitHikes(null);
    expect(hike().summary).toMatchObject({ part: { from: null, to: at('08:00') }, passed: [{ name: 'The dam', at: at('07:00') }] });
    expect(hike().summary!.shape.flat().length).toBeGreaterThan(1);
  });

  it('ends hidden on the hike made for the recording stay hidden', async () => {
    await put([mine(), made({ hideEnds: true })]);
    await joinSplitHikes(null);
    expect(hike().hideEnds).toBe(true);
  });

  it('on an account the made hike waits, without the line, until the account has it with the other', async () => {
    await put(on('user-a'));
    expect(await joinSplitHikes('user-a')).toBe(true);
    expect(hike()).toMatchObject({ pending: true, updatedAt: mine().updatedAt, line: { fileId: 'rec', untaken: true, partWaiting: true } });
    expect(hike('rec')).toMatchObject({ deleted: false, line: null, pending: false });
    await taken();
    expect(await joinSplitHikes('user-a')).toBe(true);
    expect(hike('rec')).toMatchObject({ deleted: true, pending: true });
    await applyServerHike({ ...hike('rec'), pending: false });
    expect(await joinSplitHikes('user-a')).toBe(false);
  });

  it('done once: a hike made apart later stays apart', async () => {
    await put(on('user-a').slice(0, 1));
    expect(await joinSplitHikes('user-a')).toBe(false);
    await put([made({ owner: 'user-a' })]);
    expect(await joinSplitHikes('user-a')).toBe(false);
    expect([hike().line, hike('rec').line?.fileId]).toEqual([null, 'rec']);
  });

  it('closed halfway, it is finished the next time', async () => {
    await put(on('user-a'));
    await joinSplitHikes('user-a');
    await taken();
    hikes.set(new Map());
    await hydrate();
    await joinSplitHikes('user-a');
    expect(hike('rec').deleted).toBe(true);
    expect(hike().line!.fileId).toBe('rec');
  });

  it('all of it is written, or nothing', async () => {
    await put(on('user-a'));
    const real = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...a: Parameters<typeof real>) {
      if (this.name === 'meta') throw new Error('disk full');
      return real.apply(this, a);
    });
    await expect(joinSplitHikes('user-a')).rejects.toThrow('disk full');
    vi.restoreAllMocks();
    for (const list of [[...get(hikes).values()], await getAllHikes()]) {
      expect(list.map((h) => [h.id, h.line?.fileId ?? null]).sort()).toEqual([['h1', null], ['rec', 'rec']]);
    }
    expect(await getMeta('joined:user-a')).toBeUndefined();
  });

  it('one the account has not answered for is taken apart before anything is sent, and joined again', async () => {
    const [h, m] = on('user-a');
    await put([h, m]);
    await joinSplitHikes('user-a');
    await takeApartUnsent('user-a');
    const { pending: _p, ...rest } = h;
    expect(hike()).toMatchObject(rest);
    expect(hike().line).toBeNull();
    expect(hike('rec')).toMatchObject({ line: { fileId: 'rec', uploaded: true }, finishedAt: iso('09:30') });
    expect(hike('rec').line).not.toHaveProperty('part');
    await applyServerHike({ ...hike(), pending: false });
    expect(await joinSplitHikes('user-a')).toBe(true);
    expect(hike().line).toMatchObject({ fileId: 'rec', part: JOIN.part });
  });

  it('what the hiker wrote in it meanwhile stays when it is taken apart', async () => {
    await put(on('user-a'));
    await joinSplitHikes('user-a');
    await applyServerHike({ ...hike(), title: 'Renamed', updatedAt: '2026-12-31T09:00:00.000Z' });
    await takeApartUnsent('user-a');
    expect(hike()).toMatchObject({ title: 'Renamed', line: null, pending: true });
  });

  it('ends the hiker moved meanwhile are not undone', async () => {
    await put(on('user-a'));
    await joinSplitHikes('user-a');
    const { movePart } = await import('$lib/hike/move-part');
    viewer.set('user-a');
    await movePart('h1', { from: null, to: at('07:00') });
    await takeApartUnsent('user-a');
    expect(hike().line).toMatchObject({ fileId: 'rec', part: { to: at('07:00') } });
  });

  it('one waiting to be sent is not joined yet, and is the next time', async () => {
    const [h, m] = on('user-a');
    await put([{ ...h, pending: true }, m]);
    await joinSplitHikes('user-a');
    expect(hike().line).toBeNull();
    await put([h]);
    await joinSplitHikes('user-a');
    expect(hike().line!.fileId).toBe('rec');
  });

  it('marks set on the made hike meanwhile narrow the hike, and it is deleted only once the account has them', async () => {
    await put(on('user-a'));
    await joinSplitHikes('user-a');
    await taken();
    await applyServerHike({ ...hike('rec'), leftPart: { from: at('06:30'), to: null, movedAt: at('12:00'), fileId: 'rec' } });
    expect(await joinSplitHikes('user-a')).toBe(true);
    expect(hike()).toMatchObject({ pending: true, startedAt: iso('06:30'), finishedAt: iso('08:00'), line: { partWaiting: true, part: { from: at('06:30'), to: at('08:00'), movedAt: at('12:00') + 1 } } });
    expect(hike('rec').deleted).toBe(false);
    await joinSplitHikes('user-a');
    expect(hike('rec').deleted).toBe(false);
    await taken();
    await joinSplitHikes('user-a');
    expect(hike('rec').deleted).toBe(true);
  });

  it('marks left there by a line of another file do not narrow it', async () => {
    await put(on('user-a'));
    await joinSplitHikes('user-a');
    await taken();
    const { part } = hike().line!;
    await applyServerHike({ ...hike('rec'), leftPart: { from: at('06:30'), to: null, movedAt: at('12:00'), fileId: 'other' } });
    await joinSplitHikes('user-a');
    expect(hike().line!.part).toEqual(part);
  });

  it('a note put on the made hike meanwhile is on the hike, and answered for, before the made one is deleted', async () => {
    await put([mine({ owner: 'user-a', notes: 'windy' }), made({ owner: 'user-a' })]);
    await joinSplitHikes('user-a');
    await taken();
    await applyServerHike({ ...hike('rec'), notes: 'the gate was shut' });
    await joinSplitHikes('user-a');
    expect(hike()).toMatchObject({ notes: 'windy\n\nthe gate was shut', pending: true, updatedAt: '2026-12-31T08:00:00.000Z' });
    await joinSplitHikes('user-a');
    expect(hike('rec').deleted).toBe(false);
    await taken();
    await joinSplitHikes('user-a');
    expect(hike('rec').deleted).toBe(true);
  });

  it('a note too long for the two together stays where it is, and that hike is listed', async () => {
    await put([mine({ owner: 'user-a', notes: 'windy' }), made({ owner: 'user-a' })]);
    await joinSplitHikes('user-a');
    await taken();
    await applyServerHike({ ...hike('rec'), notes: 'x'.repeat(4998) });
    await joinSplitHikes('user-a');
    expect(hike().notes).toBe('windy');
    expect(hike('rec')).toMatchObject({ deleted: false });
    expect(hike('rec')).not.toHaveProperty('joinedTo');
  });

  it.each([['Track 17 Dec 2026', ''], ['Hike 17 Dec 2026', ''], ['Hike with Sam', 'Hike with Sam']])('a title the app gave is not taken for one the hiker typed: %s', async (title, is) => {
    await put([mine({ owner: 'user-a', title: '', routeId: 'r1' }), made({ owner: 'user-a', title })]);
    await joinSplitHikes('user-a');
    expect(hike().title).toBe(is);
  });

  it('taken apart, a title that came with the join goes back with it', async () => {
    await put([mine({ owner: 'user-a', title: '', routeId: 'r1' }), made({ owner: 'user-a', title: 'Up the ridge' })]);
    await joinSplitHikes('user-a');
    expect(hike().title).toBe('Up the ridge');
    await takeApartUnsent('user-a');
    expect([hike().title, hike('rec').title, hike('rec').joinedTo]).toEqual(['', 'Up the ridge', undefined]);
  });

  it('the hike deleted before it was answered for: the recording is its own hike’s again, and the account is asked for everything', async () => {
    await put(on('user-a'));
    await joinSplitHikes('user-a');
    await setMeta('syncCursor:user-a', 7);
    viewer.set('user-a');
    await deleteHike('h1');
    await takeApartUnsent('user-a');
    expect(hike('rec')).toMatchObject({ deleted: false, line: { fileId: 'rec', needsFile: true } });
    expect(await getMeta('syncCursor:user-a')).toBe(0);
  });

  it('a photo put on the made hike meanwhile keeps it', async () => {
    await put(on('user-a'));
    await joinSplitHikes('user-a');
    await taken();
    vi.spyOn(photos, 'hikesWithPhotos').mockResolvedValue(new Set(['rec']));
    await joinSplitHikes('user-a');
    expect(hike('rec').deleted).toBe(false);
  });
});
