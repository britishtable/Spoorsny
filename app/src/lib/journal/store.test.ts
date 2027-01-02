import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';
import {
  hikes, visibleHikes, doneRouteIds, activeHike, hikesForRoute, viewer, routeNotes,
  logHike, updateHike, deleteHike, startHike, finishHike, setRouteNotes,
  setReview, canReview, newHikeVisibility, visibilityOf, ReviewNotAllowedError, InvalidReviewError, hydrate, replaceAll, onLocalWrite, applyServerHike, setClockForTests, ActiveHikeError, LockedHikeError, localDate, walkedHikes,
  isForgotten, FORGOTTEN_AFTER_MS, setSummary, setHikeVisible, removeLine, journalLoaded, journalUnreadable, shareHeldLine
} from './store';
import * as db from './db';
import { getAllHikes, getAllPoints } from './db';
import type { Hike } from '../data/types';
import type { MeasuredSummary } from '../hike/summary';
import { figuresOf, measuredSummary } from '../library/figures';
import { trackOf } from '../library/fixtures';
import { loadPoints, pointsHere } from '../library/points';
import { walkOf } from '../library/seed-fixtures';
import { newLine } from '../tracks/measure';

// Passthrough mock: real behaviour by default; one test forces a write failure.
vi.mock('./db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./db')>();
  return { ...actual, writeLibrary: vi.fn(actual.writeLibrary), getAllHikes: vi.fn(actual.getAllHikes), replaceAllData: vi.fn(actual.replaceAllData) };
});

const hike = (id: string, over: Partial<Hike> = {}): Hike => ({
  id, routeId: 'r1', title: '', description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false,
  date: null, notes: '', visibility: 'PRIVATE', notesVisibility: 'PRIVATE',
  startedAt: null, finishedAt: null, updatedAt: '2026-01-01T00:00:00.000Z',
  deleted: false, owner: null, pending: false, ...over
});

beforeEach(async () => {
  setClockForTests(null);
  viewer.set(null);
  newHikeVisibility.set('FRIENDS');
  await replaceAll({ hikes: [], routeNotes: [] });
});

describe('hike store', () => {
  it('replaceAll (an import) notifies onLocalWrite', async () => {
    const fn = vi.fn();
    const off = onLocalWrite(fn);
    await replaceAll({ hikes: [], routeNotes: [] });
    off();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('logHike adds a pending hike and notifies onLocalWrite', async () => {
    setClockForTests(() => '2026-05-05T10:00:00.000Z');
    const fn = vi.fn();
    const off = onLocalWrite(fn);
    const h = await logHike({ routeId: 'r1', date: '2026-05-05', notes: 'x' });
    off();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(h.pending).toBe(true);
    expect(h.updatedAt).toBe('2026-05-05T10:00:00.000Z');
    expect(h.visibility).toBe('FRIENDS');
    // The ends are shown unless the hiker turns hiding on.
    expect(h).toMatchObject({ title: '', description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false });
    expect(get(hikes).get(h.id)).toEqual(h);
    expect(await getAllHikes()).toEqual([h]);
  });

  it("logHike defaults to FRIENDS, or to the account's default once known", async () => {
    expect((await logHike({ routeId: 'r1', date: null, notes: '' })).visibility).toBe('FRIENDS');
    newHikeVisibility.set('PUBLIC');
    expect((await logHike({ routeId: 'r1', date: null, notes: '' })).visibility).toBe('PUBLIC');
    newHikeVisibility.set('PRIVATE');
    expect((await logHike({ routeId: 'r1', date: null, notes: '' })).visibility).toBe('PRIVATE');
    // A visibility given outright wins.
    expect((await logHike({ routeId: 'r1', date: null, notes: '', visibility: 'FRIENDS' })).visibility).toBe('FRIENDS');
  });

  it('saying who sees a hike logged by hand is what shares it; no other edit does', async () => {
    const old = hike('old', { visibility: 'PUBLIC' });
    await replaceAll({ hikes: [old], routeNotes: [] });
    expect(visibilityOf(old)).toBe('PRIVATE');
    await updateHike('old', { notes: 'edited', date: '2026-05-01' });
    expect(visibilityOf(get(hikes).get('old')!)).toBe('PRIVATE');
    await updateHike('old', { visibility: 'FRIENDS' });
    expect(visibilityOf(get(hikes).get('old')!)).toBe('FRIENDS');
    expect(visibilityOf(await logHike({ routeId: 'r1', date: null, notes: '', visibility: 'PUBLIC' }))).toBe('PUBLIC');
    // Nobody was asked.
    expect(visibilityOf(await logHike({ routeId: 'r1', date: null, notes: '' }))).toBe('PRIVATE');
    // One with its times needs no asking.
    expect(visibilityOf({ ...old, startedAt: '2026-05-05T06:00:00.000Z', finishedAt: '2026-05-05T10:00:00.000Z' })).toBe('PUBLIC');
  });

  it('startHike also uses the default', async () => {
    newHikeVisibility.set('PUBLIC');
    const started = await startHike('r1');
    expect(started.visibility).toBe('PUBLIC');
    expect(started.hideEnds).toBe(false);
  });

  it('logHike keeps a hike with no route, its title, description, and hidden ends', async () => {
    const h = await logHike({
      routeId: null, date: '2026-05-05', notes: '', title: 'Kloof walk', description: 'Up the stream',
      hideEnds: true
    });
    expect(get(hikes).get(h.id)).toMatchObject({
      routeId: null, title: 'Kloof walk', description: 'Up the stream', hideEnds: true
    });
  });

  it('doneRouteIds ignores hikes with no route', async () => {
    await replaceAll({ hikes: [hike('a', { routeId: null, title: 'Walk' }), hike('b')], routeNotes: [] });
    expect([...get(doneRouteIds)]).toEqual(['r1']);
  });

  it("a hike saved on a retired route id counts for the route that took its place", async () => {
    const nursery = 'table-mountain--newlands-east--nursery-ravine';
    await replaceAll({ hikes: [hike('a', { routeId: 'osm-7057849', date: '2026-03-01' })], routeNotes: [{ routeId: 'osm-7057849', notes: 'old plan', updatedAt: 't' }] });
    expect([...get(doneRouteIds)]).toEqual([nursery]);
    expect(get(hikesForRoute(nursery)).map((h) => h.id)).toEqual(['a']);
    expect(get(routeNotes).get(nursery)?.notes).toBe('old plan');
  });

  it('two hikes on one route both count, route is done', async () => {
    await logHike({ routeId: 'r1', date: '2026-01-01', notes: '' });
    await logHike({ routeId: 'r1', date: '2026-02-01', notes: '' });
    expect(get(visibleHikes)).toHaveLength(2);
    expect([...get(doneRouteIds)]).toEqual(['r1']);
  });

  it('hidden ends are shown again only by a change that says the hiker chose it', async () => {
    const hike = await logHike({ routeId: 'r1', date: null, notes: '', hideEnds: true });
    const now = () => get(hikes).get(hike.id)!;
    await updateHike(hike.id, { hideEnds: false, notes: 'n' });
    expect(now()).toMatchObject({ hideEnds: true, notes: 'n' });
    await updateHike(hike.id, { hideEnds: false, showEndsChosen: true });
    expect(now()).toMatchObject({ hideEnds: false, showEndsChosen: true });
    await updateHike(hike.id, { hideEnds: true });
    expect(now().hideEnds).toBe(true);
    expect(now()).not.toHaveProperty('showEndsChosen');
  });

  it('deleteHike hides it and scrubs notes, plan and when it was hiked', async () => {
    const h = await startHike('r1', { reversed: true });
    await updateHike(h.id, { notes: 'secret' });
    hikes.update((m) => new Map(m).set(h.id, { ...m.get(h.id)!, title: 'My walk', description: 'Where I went' }));
    await finishHike(h.id, { visibility: h.visibility });
    await deleteHike(h.id);
    expect(get(visibleHikes)).toHaveLength(0);
    expect(get(doneRouteIds).size).toBe(0);
    const t = get(hikes).get(h.id)!;
    expect(t).toMatchObject({
      deleted: true, notes: '', title: '', description: '', date: null, startedAt: null, finishedAt: null, routeId: 'r1'
    });
    expect(t.plan).toBeUndefined();
    expect(t.pending).toBe(true);
  });

  it("signed in, new hikes are the viewer's and an edit claims an unowned hike", async () => {
    await replaceAll({ hikes: [hike('free')], routeNotes: [] });
    viewer.set('u1');
    expect((await logHike({ routeId: 'r1', date: null, notes: '' })).owner).toBe('u1');
    const started = await startHike('r2');
    expect(started.owner).toBe('u1');
    await updateHike('free', { notes: 'mine now' });
    expect(get(hikes).get('free')!.owner).toBe('u1');
    viewer.set(null);
    expect((await logHike({ routeId: 'r1', date: null, notes: '' })).owner).toBeNull();
  });

  it('signed out, a hike saved to an account cannot be edited or deleted', async () => {
    await replaceAll({ hikes: [hike('theirs', { owner: 'u1', notes: 'keep' }), hike('free')], routeNotes: [] });
    await expect(updateHike('theirs', { notes: 'x' })).rejects.toBeInstanceOf(LockedHikeError);
    await expect(deleteHike('theirs')).rejects.toBeInstanceOf(LockedHikeError);
    expect(get(hikes).get('theirs')).toMatchObject({ notes: 'keep', deleted: false, pending: false });
    await deleteHike('free');
    expect(get(hikes).get('free')!.deleted).toBe(true);
    viewer.set('u1');
    await updateHike('theirs', { notes: 'x' });
    expect(get(hikes).get('theirs')!.notes).toBe('x');
  });

  it('startHike sets today and startedAt; a second start throws ActiveHikeError', async () => {
    setClockForTests(() => '2026-05-05T10:00:00.000Z');
    const h = await startHike('r1');
    expect(h.startedAt).toBe('2026-05-05T10:00:00.000Z');
    expect(h.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(get(activeHike)?.id).toBe(h.id);
    await expect(startHike('r2')).rejects.toBeInstanceOf(ActiveHikeError);
  });

  it('a hike in progress, or one logged for a later day, does not make the route done', async () => {
    setClockForTests(() => '2026-05-05T10:00:00.000Z');
    await startHike('r1');
    await logHike({ routeId: 'r2', date: '2099-01-01', notes: 'planned' });
    expect(get(doneRouteIds).size).toBe(0);
    await finishHike(get(activeHike)!.id, { visibility: 'FRIENDS' });
    expect([...get(doneRouteIds)]).toEqual(['r1']);
  });

  it('finishHike takes the time it ended, when the hiker gives one', async () => {
    setClockForTests(() => '2026-05-07T09:00:00.000Z');
    const h = await startHike('r1');
    await finishHike(h.id, { visibility: 'FRIENDS', at: '2026-05-07T08:30:00.000Z' });
    expect(get(hikes).get(h.id)!.finishedAt).toBe('2026-05-07T08:30:00.000Z');
  });

  it('a new start is refused while a hike is still open: that one is finished first, with an answer', async () => {
    const old = await startHike('r1');
    await expect(startHike('r2')).rejects.toBeInstanceOf(ActiveHikeError);
    expect(get(hikes).get(old.id)!.finishedAt).toBeNull();
    await finishHike(old.id, { visibility: 'PRIVATE' });
    // The answer is kept with it, offline too, to go to the account in the one write.
    expect(get(hikes).get(old.id)).toMatchObject({ visibility: 'PRIVATE', shareConfirmed: true, pending: true });
    const next = await startHike('r2');
    expect(get(activeHike)?.id).toBe(next.id);
  });

  it('a hike started long ago and never finished is forgotten; a fresh or confirmed one is not', () => {
    const started = '2026-05-05T08:00:00.000Z';
    const h = hike('a', { startedAt: started });
    const at = (ms: number) => new Date(Date.parse(started) + ms).toISOString();
    expect(isForgotten(h, at(FORGOTTEN_AFTER_MS - 60_000), null)).toBe(false);
    expect(isForgotten(h, at(FORGOTTEN_AFTER_MS + 60_000), null)).toBe(true);
    // "I'm still on it" a while ago: asked again only after as long once more.
    expect(isForgotten(h, at(FORGOTTEN_AFTER_MS + 60_000), at(FORGOTTEN_AFTER_MS))).toBe(false);
    expect(isForgotten(h, at(2 * FORGOTTEN_AFTER_MS + 60_000), at(FORGOTTEN_AFTER_MS))).toBe(true);
    expect(isForgotten({ ...h, finishedAt: at(3600_000) }, at(3 * FORGOTTEN_AFTER_MS), null)).toBe(false);
  });

  it('finishHike clears activeHike', async () => {
    const h = await startHike('r1');
    await finishHike(h.id, { visibility: h.visibility });
    expect(get(activeHike)).toBeNull();
    expect(get(hikes).get(h.id)?.finishedAt).not.toBeNull();
  });

  it('updateHike clears syncError and marks pending', async () => {
    await replaceAll({ hikes: [hike('a', { syncError: 'bad' })], routeNotes: [] });
    await updateHike('a', { notes: 'edited' });
    const h = get(hikes).get('a')!;
    expect(h.notes).toBe('edited');
    expect(h.syncError).toBeUndefined();
    expect(h.pending).toBe(true);
  });

  it("viewer filter hides another owner's hikes, shows unowned ones", async () => {
    await replaceAll({
      hikes: [hike('a', { owner: 'u1' }), hike('b', { owner: 'u2' }), hike('c', { owner: null })],
      routeNotes: []
    });
    expect(get(visibleHikes)).toHaveLength(3);
    viewer.set('u1');
    expect(get(visibleHikes).map((h) => h.id).sort()).toEqual(['a', 'c']);
  });

  it('a failed write rolls back', async () => {
    const db = await import('./db');
    vi.mocked(db.writeLibrary).mockRejectedValueOnce(new Error('disk full'));
    await expect(logHike({ routeId: 'r1', date: null, notes: '' })).rejects.toThrow('disk full');
    expect(get(hikes).size).toBe(0);
  });

  it('a failed edit restores the previous hike, and does not clobber a newer write', async () => {
    const h = await logHike({ routeId: 'r1', date: null, notes: 'first' });
    const db = await import('./db');
    vi.mocked(db.writeLibrary).mockImplementationOnce(
      () => new Promise((_, reject) => setTimeout(() => reject(new Error('slow fail')), 20))
    );
    const older = updateHike(h.id, { notes: 'older' });
    await updateHike(h.id, { notes: 'newer' });
    await expect(older).rejects.toThrow('slow fail');
    expect(get(hikes).get(h.id)?.notes).toBe('newer');
  });

  it('hikesForRoute orders dated newest first, undated last', async () => {
    await replaceAll({
      hikes: [
        hike('undated', { date: null }),
        hike('old', { date: '2026-01-01' }),
        hike('new', { date: '2026-03-01' }),
        hike('other', { routeId: 'r2', date: '2026-04-01' })
      ],
      routeNotes: []
    });
    expect(get(hikesForRoute('r1')).map((h) => h.id)).toEqual(['new', 'old', 'undated']);
  });

  it('hydrate loads db rows; setRouteNotes and applyServerHike persist', async () => {
    await applyServerHike(hike('s', { owner: 'u1', pending: false }));
    await setRouteNotes('r1', 'plan notes');
    hikes.set(new Map());
    await hydrate();
    expect(get(hikes).get('s')?.pending).toBe(false);
    expect(get(hikes).get('s')?.updatedAt).toBe('2026-01-01T00:00:00.000Z');
  });
});

describe('what is changed while the device is being read or replaced', () => {
  const real = vi.importActual<typeof import('./db')>('./db');
  it('the hikes are not said to be read where reading them failed', async () => {
    journalLoaded.set(false);
    vi.mocked(db.getAllHikes).mockRejectedValueOnce(new Error('no'));
    await expect(hydrate()).rejects.toThrow('no');
    expect([get(journalLoaded), get(journalUnreadable)]).toEqual([false, true]);
    await hydrate();
    expect([get(journalLoaded), get(journalUnreadable)]).toEqual([true, false]);
    // What is in memory is right still.
    vi.mocked(db.getAllHikes).mockRejectedValueOnce(new Error('no'));
    await expect(hydrate()).rejects.toThrow('no');
    expect([get(journalLoaded), get(journalUnreadable)]).toEqual([true, false]);
  });

  it('stays, in what was read', async () => {
    await replaceAll({ hikes: [hike('a'), hike('b')], routeNotes: [] });
    const { getAllHikes: read } = await real;
    vi.mocked(db.getAllHikes).mockImplementationOnce(async () => {
      const was = await read();
      await updateHike('a', { notes: 'meanwhile' });
      await setRouteNotes('r1', 'gate code');
      return was;
    });
    // The rest is as the device has it.
    hikes.set(new Map([...get(hikes)].filter(([id]) => id === 'a')));
    await hydrate();
    expect([...get(hikes).values()].map((h) => [h.id, h.notes])).toEqual([['a', 'meanwhile'], ['b', '']]);
    expect(get(routeNotes).get('r1')?.notes).toBe('gate code');
  });

  it('an import made while the device was being read is what counts', async () => {
    await replaceAll({ hikes: [hike('old')], routeNotes: [] });
    hikes.set(new Map());
    const { getAllHikes: read } = await real;
    vi.mocked(db.getAllHikes).mockImplementationOnce(async () => {
      const was = await read();
      await replaceAll({ hikes: [hike('new')], routeNotes: [] });
      return was;
    });
    await hydrate();
    expect([...get(hikes).keys()]).toEqual(['new']);
  });

  it('stays, on the device and in memory, when all else is replaced', async () => {
    await replaceAll({ hikes: [hike('a'), hike('b')], routeNotes: [] });
    const { replaceAllData: replace } = await real;
    let writing: Promise<unknown> | undefined;
    vi.mocked(db.replaceAllData).mockImplementationOnce((make) => replace((stored) => {
      const made = make(stored);
      writing = Promise.all([updateHike('a', { notes: 'meanwhile' }), logHike({ id: 'c', routeId: 'r1', date: null, notes: '' })]);
      return made;
    }));
    await replaceAll((stored) => ({ hikes: stored.hikes.map((h) => ({ ...h, title: 'File' })), routeNotes: [] }));
    await writing;
    const now = () => [...get(hikes).values()].map((h) => [h.id, h.title, h.notes]).sort();
    expect(now()).toEqual([['a', '', 'meanwhile'], ['b', 'File', ''], ['c', '', '']]);
    expect((await getAllHikes()).map((h) => [h.id, h.title, h.notes]).sort()).toEqual(now());
  });

  it('a change the replacing read is not put back by it', async () => {
    await replaceAll({ hikes: [hike('a')], routeNotes: [] });
    const { replaceAllData: replace } = await real;
    vi.mocked(db.replaceAllData).mockImplementationOnce(async (make) => {
      await updateHike('a', { notes: 'just before' });
      return replace(make);
    });
    await replaceAll((stored) => ({ hikes: stored.hikes.map((h) => ({ ...h, title: 'File' })), routeNotes: [] }));
    expect(get(hikes).get('a')).toMatchObject({ title: 'File', notes: 'just before' });
  });
});

describe('a hike and its line', () => {
  const line = trackOf({ id: 'h1', uploaded: true, measuredOn: 203, heightsFrom: 'map', visible: true });
  const points = { id: 'h1', segments: line.segments, marks: line.marks };
  const walk = (over: Partial<Hike> = {}) => walkOf({ id: 'h1', notes: 'n', ...over }, line);

  it('a hike is read from the walks store', async () => {
    await applyServerHike(walk(), { points });
    hikes.set(new Map());
    await hydrate();
    expect(get(hikes).get('h1')).toEqual(walk());
    expect(figuresOf(get(hikes).get('h1')!)).toEqual({ distanceM: 924, ascentM: 20, movingS: 7200, mark: 203 });
    expect(await getAllPoints()).toEqual([points]);
  });

  it('logHike takes a line with it, and its points, in one write', async () => {
    const h = await logHike({ id: 'new', routeId: null, date: null, notes: '' }, newLine('new', line, 'recorded'));
    expect(h).toMatchObject({ line: { fileId: 'new', source: 'recorded', uploaded: false }, movingS: expect.any(Number), visible: true });
    expect(await getAllHikes()).toEqual([h]);
    expect(await getAllPoints()).toEqual([{ ...points, id: 'new' }]);
  });

  it('deleting a hike deletes its points', async () => {
    await loadPoints();
    await applyServerHike(walk({ shareConfirmed: true }), { points });
    expect(get(pointsHere).has('h1')).toBe(true);
    await deleteHike('h1');
    expect(get(hikes).get('h1')).toMatchObject({ deleted: true, line: null, distanceM: null, ascentM: null, movingS: null, visible: false, pending: true });
    expect(get(hikes).get('h1')).not.toHaveProperty('measuredOn');
    expect(await getAllPoints()).toEqual([]);
    expect(get(pointsHere).has('h1')).toBe(false);
  });

  it('a delete the account made takes the points here too, and one that fails takes nothing', async () => {
    const db = await import('./db');
    await applyServerHike(walk(), { points });
    vi.mocked(db.writeLibrary).mockRejectedValueOnce(new Error('disk full'));
    await expect(deleteHike('h1')).rejects.toThrow('disk full');
    expect(get(hikes).get('h1')).toEqual(walk());
    expect(get(pointsHere).get('h1')).toEqual(points);
    await applyServerHike({ ...hike('h1'), deleted: true });
    expect(await getAllPoints()).toEqual([]);
  });

  it('removing a line leaves the hike and says so to the account', async () => {
    await applyServerHike(walk(), { points });
    const fn = vi.fn();
    const off = onLocalWrite(fn);
    setClockForTests(() => '2026-12-31T10:00:00.000Z');
    await removeLine('h1');
    off();
    const h = get(hikes).get('h1')!;
    // What it came to stays, measured on nothing that is left.
    expect(h).toMatchObject({
      title: 'A walk', notes: 'n', line: null, lineRemoved: true, removedFile: 'h1', visible: false, distanceM: 924, ascentM: 20, movingS: 7200,
      pending: true, updatedAt: '2026-12-31T10:00:00.000Z', deleted: false
    });
    expect(h).not.toHaveProperty('measuredOn');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(await getAllHikes()).toEqual([h]);
    expect(await getAllPoints()).toEqual([]);
    await removeLine('h1');
    expect(get(hikes).get('h1')).toBe(h);
    await deleteHike('h1');
    expect(get(hikes).get('h1')).not.toHaveProperty('removedFile');
  });

  it('a hike whose line is removed keeps no shape, profile or part of it', async () => {
    const summary = {
      version: 1 as const, planned: null, pace: 1, passed: [], shape: [[[18.4, -34], [18.41, -34]]] as [number, number][][], routeLine: null,
      profile: [{ distanceM: 0, elevationM: 1 }], actual: { elapsedS: 7200, stoppedS: 0 }, part: { from: null, to: 5 }
    };
    const w = walk({ summary });
    await applyServerHike({ ...w, line: { ...w.line!, part: { from: null, to: 5, movedAt: 1 } } }, { points });
    await removeLine('h1');
    const h = get(hikes).get('h1')!;
    expect(h).toMatchObject({ line: null, distanceM: 924, ascentM: 20, movingS: 7200, summary: { shape: [], profile: null, pace: 1, actual: { elapsedS: 7200 } } });
    expect(h.summary).not.toHaveProperty('part');
  });

  it('putting it on the map is this phone’s own: no stamp, nothing to send', async () => {
    await applyServerHike(walk(), { points });
    const fn = vi.fn();
    const off = onLocalWrite(fn);
    await setHikeVisible('h1', false);
    off();
    expect(get(hikes).get('h1')).toEqual(walk({ visible: false }));
    expect(await getAllHikes()).toEqual([walk({ visible: false })]);
    expect(fn).not.toHaveBeenCalled();
  });

  it('a summary measured less well than the hike leaves its figures', async () => {
    await applyServerHike(walk(), { points });
    const worse: MeasuredSummary = {
      version: 1, planned: null, pace: null, passed: [], shape: [], routeLine: null, profile: null,
      actual: { distanceM: 999, ascentM: 99, elapsedS: 7200, movingS: 6000, stoppedS: 1200, terrain: 103 }
    };
    await setSummary('h1', worse);
    expect(get(hikes).get('h1')).toMatchObject({ distanceM: 924, ascentM: 20, movingS: 7200, measuredOn: 203 });
    await setSummary('h1', { ...worse, actual: { ...worse.actual, terrain: 303 } });
    expect(get(hikes).get('h1')).toMatchObject({ distanceM: 999, ascentM: 99, movingS: 6000, measuredOn: 303 });
  });
});

describe('a line held back from a hike that was shared on another phone', () => {
  const held = (over: Partial<Hike> = {}): Hike => hike('h1', {
    date: '2026-05-05', startedAt: '2026-05-05T06:00:00.000Z', finishedAt: '2026-05-05T10:00:00.000Z', visibility: 'FRIENDS', shareConfirmed: true, notTaken: 'line',
    line: { fileId: 'rec', source: 'recorded', startedAt: 1, endedAt: 2, bbox: [18, -34, 18.1, -33.9], uploaded: true, untaken: true, held: 'shared' }, ...over
  });
  const put = async (over: Partial<Hike> = {}) => { await replaceAll({ hikes: [held(over)], routeNotes: [] }); };
  const now = () => get(hikes).get('h1')!;

  it('stays held when the hike is shared with others than before: the hiker was not asked about its line', async () => {
    await put();
    await updateHike('h1', { visibility: 'PUBLIC' });
    expect(now()).toMatchObject({ visibility: 'PUBLIC', pending: true, notTaken: 'line', line: { held: 'shared' } });
    await updateHike('h1', { visibility: 'FRIENDS' });
    expect(now()).toMatchObject({ visibility: 'FRIENDS', notTaken: 'line', line: { held: 'shared' } });
    // Nor when it is saved as it is, by a form that says who sees it.
    await updateHike('h1', { visibility: 'FRIENDS', title: 'Up' });
    expect(now()).toMatchObject({ title: 'Up', notTaken: 'line', line: { held: 'shared' } });
  });

  it('goes with the hike by "Share its line", to those the hike is shared with', async () => {
    await put({ visibility: 'PUBLIC' });
    await shareHeldLine('h1');
    expect(now()).toMatchObject({ visibility: 'PUBLIC', shareConfirmed: true, pending: true, line: { fileId: 'rec', untaken: true } });
    expect(now().line).not.toHaveProperty('held');
    expect(now()).not.toHaveProperty('notTaken');
  });

  it('goes with a hike that was the hiker’s alone and is shared here: they have its line before them', async () => {
    await put({ visibility: 'PRIVATE' });
    await updateHike('h1', { title: 'Up' });
    expect(now().line!.held).toBe('shared');
    await updateHike('h1', { visibility: 'FRIENDS' });
    expect(now().line).not.toHaveProperty('held');
    expect(now()).not.toHaveProperty('notTaken');
    // One logged by hand that nobody was shown yet is the hiker's alone too.
    await put({ startedAt: null, finishedAt: null, shareConfirmed: false });
    await updateHike('h1', { visibility: 'FRIENDS' });
    expect(now().line).not.toHaveProperty('held');
  });

  it('"Share its line" on a hike that is the hiker’s alone shares nothing', async () => {
    await put({ visibility: 'PRIVATE' });
    await shareHeldLine('h1');
    expect(now()).toMatchObject({ visibility: 'PRIVATE', line: { held: 'shared' } });
  });
});

describe('reviews', () => {
  const done = (id: string, over: Partial<Hike> = {}) =>
    hike(id, { date: '2026-05-05', startedAt: '2026-05-05T06:00:00.000Z', finishedAt: '2026-05-05T10:00:00.000Z', ...over });

  it('setReview saves the review and marks the hike pending', async () => {
    await replaceAll({ hikes: [done('h1')], routeNotes: [] });
    const out = await setReview('h1', { enjoyment: 4, water: 'SEASONAL' });
    expect(out.review).toEqual({ enjoyment: 4, water: 'SEASONAL' });
    expect(out.pending).toBe(true);
    expect(get(hikes).get('h1')!.review).toEqual({ enjoyment: 4, water: 'SEASONAL' });
    expect((await getAllHikes())[0].review).toEqual({ enjoyment: 4, water: 'SEASONAL' });
  });

  it('setReview(null) removes it', async () => {
    await replaceAll({ hikes: [done('h1', { review: { enjoyment: 2 } })], routeNotes: [] });
    const out = await setReview('h1', null);
    expect(out).not.toHaveProperty('review');
    expect(out.pending).toBe(true);
  });

  it('setReview on an active hike throws ReviewNotAllowedError', async () => {
    await replaceAll({ hikes: [done('h1', { finishedAt: null })], routeNotes: [] });
    await expect(setReview('h1', { enjoyment: 3 })).rejects.toBeInstanceOf(ReviewNotAllowedError);
  });

  it("setReview on another owner's hike throws LockedHikeError", async () => {
    await replaceAll({ hikes: [done('h1', { owner: 'u1' })], routeNotes: [] });
    await expect(setReview('h1', { enjoyment: 3 })).rejects.toBeInstanceOf(LockedHikeError);
  });

  it('setReview rejects reviews the server would refuse', async () => {
    await replaceAll({ hikes: [done('h1')], routeNotes: [] });
    const bad = [
      {}, { note: '   ' }, { safetyNote: 'rockfall' }, { enjoyment: 0 }, { enjoyment: 6 }, { enjoyment: 2.5 },
      { note: 'x'.repeat(2001) }, { safety: 'NO' as const, safetyNote: 'x'.repeat(1001) }
    ];
    for (const r of bad) await expect(setReview('h1', r)).rejects.toBeInstanceOf(InvalidReviewError);
    expect(get(hikes).get('h1')).not.toHaveProperty('review');
    await expect(setReview('h1', { safety: 'NO', safetyNote: 'rockfall' })).resolves.toBeTruthy();
  });

  it('setReview on a future-dated hike throws ReviewNotAllowedError', async () => {
    await replaceAll({ hikes: [done('h1', { date: '2999-01-01' })], routeNotes: [] });
    await expect(setReview('h1', { enjoyment: 3 })).rejects.toBeInstanceOf(ReviewNotAllowedError);
  });

  it.each(['Pacific/Kiritimati', 'Pacific/Pago_Pago'])('a review is allowed by the day in South Africa, which is the account’s, on a phone in %s', async (zone) => {
    const { saDate } = await import('./sa-date');
    const was = process.env.TZ;
    process.env.TZ = zone;
    try {
      const [today, tomorrow] = [saDate(Date.now()), saDate(Date.now() + 86_400_000)];
      await replaceAll({ hikes: [done('h1', { date: today }), done('h2', { date: tomorrow }), done('h3', { date: today, review: { enjoyment: 3 } })], routeNotes: [] });
      await expect(setReview('h1', { enjoyment: 3 })).resolves.toBeTruthy();
      await expect(setReview('h2', { enjoyment: 3 })).rejects.toBeInstanceOf(ReviewNotAllowedError);
      await expect(updateHike('h3', { title: 'Today' })).resolves.toBeUndefined();
      await expect(updateHike('h3', { date: tomorrow })).rejects.toBeInstanceOf(ReviewNotAllowedError);
    } finally {
      if (was === undefined) delete process.env.TZ;
      else process.env.TZ = was;
    }
  });

  it('setReview(null) on an active hike succeeds', async () => {
    await replaceAll({ hikes: [done('h1', { finishedAt: null, review: { enjoyment: 3 } })], routeNotes: [] });
    const out = await setReview('h1', null);
    expect(out).not.toHaveProperty('review');
  });

  it('updateHike to a future date on a reviewed hike throws and changes nothing', async () => {
    const h = done('h1', { review: { enjoyment: 3 } });
    await replaceAll({ hikes: [h], routeNotes: [] });
    await expect(updateHike('h1', { date: '2999-01-01' })).rejects.toBeInstanceOf(ReviewNotAllowedError);
    expect(get(hikes).get('h1')).toEqual(h);
  });

  it('deleteHike leaves no review on the tombstone', async () => {
    await replaceAll({ hikes: [done('h1', { review: { enjoyment: 3 } })], routeNotes: [] });
    await deleteHike('h1');
    expect(get(hikes).get('h1')).not.toHaveProperty('review');
  });

  it('canReview is false for a hike dated tomorrow', () => {
    expect(canReview(hike('h', { date: '2026-11-24' }), '2026-11-23')).toBe(false);
    expect(canReview(hike('h', { date: '2026-11-23' }), '2026-11-23')).toBe(true);
    expect(canReview(hike('h', { date: null }), '2026-11-23')).toBe(true);
  });
});

describe('localDate', () => {
  it('formats a given day in local time, padded; today by default', () => {
    expect(localDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, '0');
    expect(localDate()).toBe(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`);
  });
});

describe('setSummary', () => {
  const summary: MeasuredSummary = {
    version: 1, planned: null, pace: null, passed: [], shape: [], routeLine: null, profile: null,
    actual: { distanceM: 5120, ascentM: 310, elapsedS: 7200, movingS: 6100, stoppedS: 1100 }
  };

  it('stores it on the hike, pending, clearing the sync error, and notifies', async () => {
    await applyServerHike(hike('h1', { syncError: 'no' }));
    setClockForTests(() => '2026-05-05T10:00:00.000Z');
    const fn = vi.fn();
    const off = onLocalWrite(fn);
    const out = await setSummary('h1', summary);
    off();
    // The figures are the hike's own, and in one place.
    expect(out).toEqual(hike('h1', {
      summary: { ...summary, actual: { elapsedS: 7200, stoppedS: 1100 } }, distanceM: 5120, ascentM: 310, movingS: 6100,
      pending: true, updatedAt: '2026-05-05T10:00:00.000Z', measuredOn: undefined
    }));
    expect(measuredSummary(out)).toEqual(summary);
    expect(get(hikes).get('h1')).toBe(out);
    expect(await getAllHikes()).toEqual([out]);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("works on an account's hike signed out, as finishing it does", async () => {
    await applyServerHike(hike('h1', { owner: 'user-a' }));
    expect(await setSummary('h1', summary)).toMatchObject({ distanceM: 5120, owner: 'user-a' });
  });

  it('leaves a deleted hike alone', async () => {
    await applyServerHike(hike('h1', { deleted: true }));
    await setSummary('h1', summary);
    expect(get(hikes).get('h1')).not.toHaveProperty('summary');
  });

  it('deleting the hike drops it', async () => {
    await applyServerHike(hike('h1'));
    await setSummary('h1', summary);
    await deleteHike('h1');
    expect(get(hikes).get('h1')).not.toHaveProperty('summary');
  });
});

describe('the hikes walked, on a clock behind South Africa', () => {
  const TZ = process.env.TZ;
  beforeEach(() => {
    process.env.TZ = 'UTC';
    // Half past midnight on the 22nd in South Africa; still the 21st on this clock.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-21T22:30:00Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
    if (TZ === undefined) delete process.env.TZ;
    else process.env.TZ = TZ;
  });
  const walked = async (over: Partial<Hike>) => {
    await applyServerHike({
      id: 'h', routeId: null, title: 'Walk', description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false, date: null, notes: '', visibility: 'PRIVATE',
      notesVisibility: 'PRIVATE', startedAt: null, finishedAt: null, updatedAt: '2026-12-21T22:00:00.000Z', deleted: false, owner: null, pending: false, ...over
    });
    return get(walkedHikes).some((h) => h.id === 'h');
  };

  it('are by the day in South Africa: one logged for today there is walked, one for the day after is not', async () => {
    expect(localDate()).toBe('2026-12-21');
    expect(await walked({ date: '2026-12-22' })).toBe(true);
    expect(await walked({ date: '2026-12-23' })).toBe(false);
  });

  it('have one with a finish time in them whatever its date, and none still going', async () => {
    const startedAt = '2026-12-21T20:00:00.000Z';
    expect(await walked({ date: '2026-12-23', startedAt, finishedAt: '2026-12-21T22:00:00.000Z' })).toBe(true);
    expect(await walked({ date: '2026-12-21', startedAt })).toBe(false);
  });
});

describe('whether this phone has had a line for a hike', () => {
  const line = { fileId: 'f', source: 'recorded', startedAt: null, endedAt: null, bbox: [0, 0, 1, 1], uploaded: true } as Hike['line'];
  const bare = async () => logHike({ routeId: 'r1', date: '2026-07-21', notes: '' });
  const now = (id: string) => get(hikes).get(id)!;

  it('is kept when its line goes and when it is deleted, and is not said of one that never had any', async () => {
    const { id } = await bare();
    expect(now(id)).not.toHaveProperty('lineKnown');
    await applyServerHike({ ...now(id), line });
    expect(now(id)).not.toHaveProperty('lineKnown');
    await applyServerHike({ ...now(id), line: null });
    expect(now(id).lineKnown).toBe(true);
    const { lineKnown: _k, ...copy } = now(id);
    await applyServerHike(copy);
    await deleteHike(id);
    expect(now(id)).toMatchObject({ deleted: true, lineKnown: true });

    const other = (await bare()).id;
    await applyServerHike({ ...now(other), line });
    await deleteHike(other);
    expect(now(other)).toMatchObject({ deleted: true, line: null, lineKnown: true });

    const never = (await bare()).id;
    await deleteHike(never);
    expect(now(never)).not.toHaveProperty('lineKnown');
  });
});
