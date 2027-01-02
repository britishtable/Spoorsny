import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { get } from 'svelte/store';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackPoint } from '$lib/track/track';

let rec: typeof import('$lib/track/recorder');
let store: typeof import('./store');
let save: typeof import('./save-recording');
let journal: typeof import('$lib/journal/store');
let emit: (f: TrackPoint) => void;
const p = (lat: number, at: number): TrackPoint => ({ lon: 19.32, lat, at, accuracy: 5, alt: 800 });
const input = (name: string, more: Partial<Parameters<typeof save.saveRecording>[0]> = {}) =>
  ({ name, routeId: null, visibility: 'FRIENDS' as const, hideEnds: false, ...more });

// Svelte's store runtime and idb hold nothing of a test's: a mocked module is kept across
// resetModules, so each test evaluates only the modules under test, not those again as well.
vi.mock('svelte/store', (original) => original());
vi.mock('idb', (original) => original());
// The map's heights are read after a save, on their own, and nothing here is about them: the real
// ones load the map's modules, which can still be loading as the next test begins.
vi.mock('./layer', () => ({ trackRegion: () => null }));
vi.mock('./terrain-reader', () => ({ terrainReader: () => null }));

// Pays the one-off transform of the modules under test before the first test, so a loaded machine
// cannot spend a test's hook on it.
beforeAll(async () => {
  await Promise.all([import('$lib/track/recorder'), import('./store'), import('./save-recording'), import('$lib/journal/store')]);
}, 30_000);

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  // Not while anything is still loading: a module half loaded at the reset can be handed, without
  // its exports, to those loaded after it.
  await vi.dynamicImportSettled();
  vi.resetModules();
  rec = await import('$lib/track/recorder');
  store = await import('./store');
  save = await import('./save-recording');
  journal = await import('$lib/journal/store');
  await store.loadTracks();
  await journal.hydrate();
  await rec.initTrack({ async start(onFix) { emit = onFix; return async () => {}; } });
  await rec.startTrack();
  emit(p(-33.48, 1_000));
  emit(p(-33.481, 60_000));
  await rec.addWaypoint({ lon: 19.32, lat: -33.4805, at: 30_000, note: 'Spring' });
  await rec.addWaypoint({ lon: 19.0, lat: -33.0, at: 999_000, note: 'From another day' });
  await rec.stopTrack();
});

describe('saving a recording as a hike', () => {
  it('names a hike for the day it was recorded', () => {
    expect(save.defaultTrackName([p(-33.48, Date.UTC(2026, 11, 17, 8))])).toBe('Hike 17 Dec 2026');
  });

  it('keeps the line with the spots marked during it, then empties the recorder', async () => {
    const out = await save.saveRecording(input('Morning loop'));
    const [t] = get(store.savedTracks);
    expect(t).toMatchObject({ name: 'Morning loop', source: 'recorded', startedAt: 1_000, endedAt: 60_000 });
    expect(t.segments[0]).toEqual([[19.32, -33.48, 800, 1_000], [19.32, -33.481, 800, 60_000]]);
    expect(t.marks).toEqual([{ lon: 19.32, lat: -33.4805, name: 'Spring' }]);
    expect(get(rec.trackState).points).toEqual([]);
    // The line is the hike's, under the hike's own id.
    expect(out).toEqual({ hikeId: t.id });
  });

  it('files a paused recording as a segment for each stretch: the pause is neither line, distance nor walking', async () => {
    await rec.startTrack();
    emit(p(-33.5, 120_000)); // 2 km on, a minute later
    emit(p(-33.501, 180_000));
    await rec.stopTrack();
    await rec.startTrack();
    emit(p(-33.6, 240_000)); // a stretch of one point is no line
    await rec.stopTrack();
    await save.saveRecording(input('With a rest'));
    const [t] = get(store.savedTracks);
    expect(t.segments.map((s) => s.map((q) => q[3]))).toEqual([[1_000, 60_000], [120_000, 180_000]]);
    expect(t.distanceM).toBeCloseTo(222, 0);
    expect(t.movingS).toBe(119);
    expect(store.trackGpx(t).match(/<trkseg>/g)).toHaveLength(2);
  });

  it('a saved recording is one hike with its line and its points', async () => {
    await rec.clearTrack();
    await rec.startTrack();
    // 23:30 UTC on 16 Dec is 01:30 on 17 Dec in South Africa.
    const start = Date.UTC(2026, 11, 16, 23, 30);
    emit(p(-33.48, start));
    emit(p(-33.481, start + 3_600_000));
    await rec.stopTrack();
    const out = await save.saveRecording(input('Morning loop', { routeId: 'r1', hideEnds: true }));
    const [t] = get(store.savedTracks);
    const hike = get(journal.hikes).get(out.hikeId)!;
    expect([...get(journal.hikes).values()]).toEqual([hike]);
    expect(hike).toMatchObject({
      id: out.hikeId, routeId: 'r1', title: 'Morning loop', visibility: 'FRIENDS', hideEnds: true, visible: true, pending: true,
      line: { fileId: out.hikeId, source: 'recorded', startedAt: start, endedAt: start + 3_600_000, uploaded: false },
      distanceM: t.distanceM, ascentM: t.ascentM, movingS: t.movingS,
      // 23:30 UTC on the 16th is the 17th in South Africa.
      date: '2026-12-17', startedAt: new Date(start).toISOString(), finishedAt: new Date(start + 3_600_000).toISOString(),
      notes: '', deleted: false
    });
    // And so it is on the device.
    const db = await import('$lib/journal/db');
    expect(await db.getAllHikes()).toEqual([hike]);
    expect(await db.getAllPoints()).toEqual([{ id: out.hikeId, segments: t.segments, marks: t.marks }]);
    expect(await db.getAllOwnRoutes()).toEqual([]);
    expect(get(rec.trackState).points).toEqual([]);
  });

  it('with a hike in progress, gives that hike the line and finishes it, making no other', async () => {
    const started = await journal.startHike('r1');
    const out = await save.saveRecording(input('Morning loop', { routeId: 'r1', activeHikeId: started.id, visibility: 'PUBLIC', hideEnds: true }));
    const [t] = get(store.savedTracks);
    expect(out).toEqual({ hikeId: started.id });
    expect(t.id).toBe(started.id);
    expect([...get(journal.hikes).values()]).toHaveLength(1);
    const h = get(journal.hikes).get(started.id)!;
    expect(h).toMatchObject({ routeId: 'r1', line: { fileId: started.id }, visibility: 'PUBLIC', hideEnds: true, title: '' });
    expect(h.finishedAt).not.toBeNull();
    expect(get(journal.activeHike)).toBeNull();
  });

  it.each([
    ['left alone', {}, true], ['an old answer', { hideEnds: false }, true], ['turned off by the hiker', { hideEnds: false, showEndsChosen: true as const }, false]
  ])('a hike in progress that hides its ends: %s', async (_what, answer, hidden) => {
    const started = await journal.startHike('r1');
    await journal.applyServerHike({ ...get(journal.hikes).get(started.id)!, hideEnds: true });
    await save.saveRecording({ name: '', routeId: 'r1', visibility: 'FRIENDS', activeHikeId: started.id, ...answer });
    expect(get(journal.hikes).get(started.id)).toMatchObject({ hideEnds: hidden, line: { fileId: started.id } });
  });

  it("signed out of the account of a hike in progress that hides its ends, logs one of its own as the switch showed", async () => {
    const started = await journal.startHike('r1');
    await journal.applyServerHike({ ...get(journal.hikes).get(started.id)!, hideEnds: true, owner: 'u1' });
    const out = await save.saveRecording(input('', { activeHikeId: started.id, hideEnds: true }));
    expect(out.hikeId).not.toBe(started.id);
    expect(get(journal.hikes).get(out.hikeId)!.hideEnds).toBe(true);
    expect(get(journal.hikes).get(started.id)).toMatchObject({ hideEnds: true, finishedAt: null });
  });

  it('ended while paused, the hike ends when it was ended, and never before its last point', async () => {
    const started = await journal.startHike('r1');
    const later = Date.parse(started.startedAt!) + 2 * 3_600_000;
    await save.saveRecording(input('', { activeHikeId: started.id, endedAt: later }));
    expect(get(journal.hikes).get(started.id)!.finishedAt).toBe(new Date(later).toISOString());
    // The track's own times are its points'.
    expect(get(store.savedTracks)[0]).toMatchObject({ startedAt: 1_000, endedAt: 60_000 });

    const next = await journal.startHike('r1');
    const last = later + 3_600_000;
    await rec.startTrack();
    emit(p(-33.48, last - 60_000));
    emit(p(-33.481, last));
    await save.saveRecording(input('', { activeHikeId: next.id, endedAt: last - 30_000 }));
    expect(get(journal.hikes).get(next.id)!.finishedAt).toBe(new Date(last).toISOString());
  });

  it('with a hike in progress on no route and untitled, names it after the recording', async () => {
    const started = await journal.startHike('r1');
    await journal.applyServerHike({ ...get(journal.hikes).get(started.id)!, routeId: null });
    await save.saveRecording(input('Morning loop', { activeHikeId: started.id }));
    expect(get(journal.hikes).get(started.id)).toMatchObject({ title: 'Morning loop', finishedAt: expect.any(String) });
  });

  /** With no hike form filled in: nothing was asked. */
  const unasked = { name: '', routeId: null };

  it('a recording kept without the form is a private hike titled by its day', async () => {
    const { hikeId } = await save.saveRecording(unasked);
    expect([...get(journal.hikes).values()]).toEqual([expect.objectContaining({
      id: hikeId, line: expect.objectContaining({ fileId: hikeId }), routeId: null, title: 'Hike 1 Jan 1970', visibility: 'PRIVATE', shareConfirmed: true,
      date: '1970-01-01', startedAt: new Date(1_000).toISOString(), finishedAt: new Date(60_000).toISOString()
    })]);
  });

  describe('a hike said to have ended before its recording did', () => {
    const iso = (ms: number) => new Date(ms).toISOString();
    /** A hike started at the epoch and still recording, with fixes 1, 60, 120 and 180 s after that. */
    async function going() {
      await rec.clearTrack();
      journal.setClockForTests(() => iso(0));
      const { id } = await journal.startHike(null, undefined, { title: 'Walk' });
      (await import('$lib/hike/recording')).claimRecording(id);
      await rec.startTrack();
      [1, 60, 120, 180].forEach((s, i) => emit(p(-33.48 - i / 1000, s * 1000)));
      return id;
    }
    const finish = async (id: string, at: number) =>
      (await import('$lib/hike/session.svelte')).finishAnyHike(id, { visibility: 'FRIENDS', at: iso(at) });
    const others = (id: string) => [...get(journal.hikes).values()].filter((h) => h.id !== id);

    it('a hike said to have ended earlier has its recording, and ends on it there', async () => {
      const id = await going();
      await finish(id, 90_000);
      expect(others(id)).toEqual([]);
      const hike = get(journal.hikes).get(id)!;
      expect(hike).toMatchObject({
        visibility: 'FRIENDS', shareConfirmed: true, startedAt: iso(0), finishedAt: iso(90_000), movingS: 59,
        line: { fileId: id, startedAt: 1_000, endedAt: 60_000, part: { from: null, to: 90_000, movedAt: 0 }, partWaiting: true }
      });
      const [shown] = get(store.savedTracks);
      expect(shown.segments.flat().map((q) => q[3])).toEqual([1_000, 60_000]);
      expect(hike.distanceM).toBeCloseTo(111, 0);
      const db = await import('$lib/journal/db');
      expect((await db.getAllPoints()).map((x) => x.segments.flat().length)).toEqual([4]);
      expect(await db.getAllHikes()).toEqual([hike]);
      expect(get(rec.trackState)).toMatchObject({ points: [], recording: false });
      // And no more than that is sent for others to see.
      const { toWrite } = await import('$lib/sync/sync');
      expect(toWrite(hike).line!.line!.flat()).toHaveLength(2);
    });

    it('what it came to is of the part too', async () => {
      const id = await going();
      await finish(id, 90_000);
      const pass = (name: string, at: number) => ({ id: name, name, kind: 'cave', at, alongM: 0 });
      const { summariseFinished } = await import('$lib/hike/summary-view');
      await summariseFinished(id, { passed: [pass('Before', 30_000), pass('After', 150_000)], plan: null });
      const { summary } = get(journal.hikes).get(id)!;
      expect(summary).toMatchObject({ part: { from: null, to: 90_000 }, actual: { elapsedS: 90 } });
      expect(summary!.passed.map((x) => x.name)).toEqual(['Before']);
      expect(summary!.shape.flat()).toHaveLength(2);
    });

    it('ended earlier than its second point, its recording is a hike of its own as before', async () => {
      const { getMeta, setMeta } = await import('$lib/journal/db');
      const id = await going();
      // The hikes split from their recordings were joined once on this phone: this pair is looked at with the next run.
      await setMeta('joined:none', true);
      await finish(id, 30_000);
      expect(await getMeta('joined:none')).toBe(false);
      expect(get(journal.hikes).get(id)).toMatchObject({ line: null, visibility: 'FRIENDS', finishedAt: iso(30_000) });
      const [other, ...more] = others(id);
      expect(more).toEqual([]);
      expect(other).toMatchObject({ visibility: 'PRIVATE', routeId: null, finishedAt: iso(180_000), line: { fileId: other.id, endedAt: 180_000 } });
      expect(other.line).not.toHaveProperty('part');
      expect(get(rec.trackState).points).toEqual([]);
    });

    it('said to have ended after its last point, it has no mark', async () => {
      const id = await going();
      await finish(id, 300_000);
      expect(others(id)).toEqual([]);
      const hike = get(journal.hikes).get(id)!;
      expect(hike).toMatchObject({ finishedAt: iso(300_000), line: { endedAt: 180_000 } });
      expect(hike.line).not.toHaveProperty('part');
      expect(hike.line).not.toHaveProperty('partWaiting');
    });

    it('where the hike cannot take it, the recording is for the hiker alone, whoever sees the hike', async () => {
      const id = await going();
      await journal.applyServerHike({ ...get(journal.hikes).get(id)!, owner: 'u1' });
      const { hikeId } = await save.saveRecording(input('', { routeId: 'r1', activeHikeId: id, endAt: 90_000 }));
      expect(hikeId).not.toBe(id);
      expect(get(journal.hikes).get(hikeId)).toMatchObject({ visibility: 'PRIVATE', routeId: null, line: { endedAt: 180_000 } });
      expect(get(journal.hikes).get(id)).toMatchObject({ line: null, finishedAt: null });
    });

    it('a recording saved already as another hike is not shared by the answer', async () => {
      const id = await going();
      const boom = vi.spyOn(rec, 'clearTrack').mockRejectedValueOnce(new Error('busy'));
      const first = await save.saveRecording(unasked);
      boom.mockRestore();
      expect(await save.saveRecording(input('', { activeHikeId: id, endAt: 90_000 }))).toEqual(first);
      expect(get(journal.hikes).get(first.hikeId)!.visibility).toBe('PRIVATE');
    });
  });

  it('shares the hike as asked', async () => {
    const out = await save.saveRecording(input('x', { visibility: 'PRIVATE' }));
    expect(get(journal.hikes).get(out.hikeId)!.visibility).toBe('PRIVATE');
  });

  /** The device refuses the write, whatever it is. */
  async function full() {
    const { IDBObjectStore } = await import('fake-indexeddb');
    const put = IDBObjectStore.prototype.put;
    return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args) {
      if (this.name === 'points') throw new DOMException('Full.', 'QuotaExceededError');
      return put.apply(this, args);
    });
  }

  it.each(['on its own', 'of a hike in progress'])('a failed save leaves the recording in the recorder: one %s', async (what) => {
    const started = what === 'on its own' ? null : await journal.startHike('r1');
    const boom = await full();
    await expect(save.saveRecording(input('x', { activeHikeId: started?.id }))).rejects.toThrow('Full.');
    boom.mockRestore();
    expect(get(rec.trackState).points).toHaveLength(2);
    // Nothing of it was kept, in memory or on the device: neither half a hike nor a line without one.
    const db = await import('$lib/journal/db');
    expect([...get(journal.hikes).values()]).toEqual(started ? [started] : []);
    expect(await db.getAllHikes()).toEqual(started ? [started] : []);
    expect(get(store.savedTracks)).toEqual([]);
    // Asked again, it is saved once.
    await save.saveRecording(input('x', { activeHikeId: started?.id }));
    expect(await db.getAllHikes()).toHaveLength(1);
    expect(get(rec.trackState).points).toEqual([]);
  });

  it('one saved that could not be taken off the recorder is not saved twice', async () => {
    const boom = vi.spyOn(rec, 'clearTrack').mockRejectedValueOnce(new Error('busy'));
    const first = await save.saveRecording(input('x'));
    expect(get(rec.trackState).points).toHaveLength(2);
    expect(await save.saveRecording(input('x'))).toEqual(first);
    expect(get(journal.hikes).size).toBe(1);
    expect(get(rec.trackState).points).toEqual([]);
    boom.mockRestore();
  });

  it('a recording whose hike was trimmed is not saved twice', async () => {
    const boom = vi.spyOn(rec, 'clearTrack').mockRejectedValueOnce(new Error('busy'));
    await rec.startTrack();
    emit(p(-33.482, 120_000));
    emit(p(-33.483, 180_000));
    emit(p(-33.484, 240_000));
    await rec.stopTrack();
    const first = await save.saveRecording(input('x'));
    const { movePart } = await import('$lib/hike/move-part');
    await movePart(first.hikeId, { from: null, to: 180_000 });
    expect(get(journal.hikes).get(first.hikeId)!.line!.endedAt).toBe(180_000);
    expect(await save.saveRecording(input('x'))).toEqual(first);
    expect(get(journal.hikes).size).toBe(1);
    boom.mockRestore();
  });

  it('one saved as the app was closed, before the recorder was emptied, is cleared and not saved again', async () => {
    const boom = vi.spyOn(rec, 'clearTrack').mockRejectedValueOnce(new Error('closed'));
    // The lone point is no part of the line, so the line ends before the recording does.
    await rec.startTrack();
    emit(p(-33.6, 240_000));
    await rec.stopTrack();
    const first = await save.saveRecording(input('Morning loop'));
    boom.mockRestore();
    await rec.flushTrack();
    // The app opened again.
    await vi.dynamicImportSettled();
    vi.resetModules();
    rec = await import('$lib/track/recorder');
    save = await import('./save-recording');
    journal = await import('$lib/journal/store');
    await rec.initTrack({ async start(onFix) { emit = onFix; return async () => {}; } });
    expect(get(rec.trackState).points).toHaveLength(3);
    expect(await save.saveRecording({ name: '', routeId: null })).toEqual(first);
    expect([...get(journal.hikes).values()]).toMatchObject([{ id: first.hikeId, title: 'Morning loop' }]);
    const db = await import('$lib/journal/db');
    expect([(await db.getAllHikes()).length, (await db.getAllPoints()).length]).toEqual([1, 1]);
    expect(get(rec.trackState).points).toEqual([]);
  });

  it('saved again with the form filled in, the hike is as the form says; without one it is left alone', async () => {
    const boom = vi.spyOn(rec, 'clearTrack').mockRejectedValue(new Error('busy'));
    const { hikeId } = await save.saveRecording(input('Morning loop'));
    const { newSummary } = { newSummary: { version: 1, planned: null, pace: 1, passed: [], shape: [[[19.32, -33.48], [19.32, -33.481]]], routeLine: null, profile: null,
      actual: { distanceM: 111, ascentM: 0, elapsedS: 59, movingS: 59, stoppedS: 0 } } } as unknown as { newSummary: Parameters<typeof journal.setSummary>[1] };
    await journal.setSummary(hikeId, newSummary);
    const before = get(journal.hikes).get(hikeId);
    expect(await save.saveRecording({ name: 'Not asked', routeId: null })).toEqual({ hikeId });
    expect(get(journal.hikes).get(hikeId)).toBe(before);

    expect(await save.saveRecording(input(' ', { visibility: 'PRIVATE', hideEnds: true, routeFirst: true }))).toEqual({ hikeId });
    expect(get(journal.hikes).get(hikeId)).toMatchObject({ title: 'Morning loop', visibility: 'PRIVATE', hideEnds: true, routeFirst: true, pending: true });
    // The ends are out of what it came to as well.
    expect(get(journal.hikes).get(hikeId)!.summary!.shape).not.toEqual(newSummary.shape);
    // The name the form is filled in with is nobody's answer.
    await save.saveRecording(input(save.defaultTrackName(get(rec.trackState).points)));
    expect(get(journal.hikes).get(hikeId)!.title).toBe('Morning loop');
    await save.saveRecording(input('Evening loop', { hideEnds: false, showEndsChosen: true }));
    expect(get(journal.hikes).get(hikeId)).toMatchObject({ title: 'Evening loop', visibility: 'FRIENDS', hideEnds: false });

    // Saved to an account signed out of since, it is not to be changed.
    await journal.applyServerHike({ ...get(journal.hikes).get(hikeId)!, owner: 'someone' });
    expect(await save.saveRecording(input('Nobody’s', { visibility: 'PRIVATE' }))).toEqual({ hikeId });
    expect(get(journal.hikes).get(hikeId)).toMatchObject({ title: 'Evening loop', visibility: 'FRIENDS' });
    expect(get(journal.hikes).size).toBe(1);
    boom.mockRestore();
  });

  it('one like a hike that was deleted is saved', async () => {
    const boom = vi.spyOn(rec, 'clearTrack').mockRejectedValueOnce(new Error('busy'));
    const first = await save.saveRecording(input('x'));
    boom.mockRestore();
    await journal.deleteHike(first.hikeId);
    const again = await save.saveRecording(input('x'));
    expect(again.hikeId).not.toBe(first.hikeId);
    expect(get(journal.hikes).get(again.hikeId)).toMatchObject({ deleted: false, title: 'x' });
  });

  it('recording still works while the move has failed, and its recording waits', async () => {
    const db = await import('$lib/journal/db');
    const move = await import('$lib/library/move-stores');
    // The old lines cannot be read, so the hikes cannot be moved.
    const open = indexedDB.open.bind(indexedDB);
    const spy = vi.spyOn(indexedDB, 'open').mockImplementation((n, v) => {
      if (n === 'spoorsny-tracks') throw new DOMException('No.', 'UnknownError');
      return open(n, v);
    });
    expect(await move.moveStores()).toBe('failed');
    await rec.startTrack();
    emit(p(-33.482, 120_000));
    await rec.stopTrack();
    await expect(save.saveRecording(input('x'))).rejects.toBeInstanceOf(move.NotMovedError);
    expect(get(rec.trackState).points).toHaveLength(3);
    spy.mockRestore();
    expect(await move.moveStores()).toBe('done');
    const { hikeId } = await save.saveRecording(input('x'));
    expect((await db.getAllHikes()).map((h) => h.id)).toEqual([hikeId]);
    expect(get(rec.trackState).points).toEqual([]);
  });

  it('a save asked for before the move is made waits for it, and is not lost to it', async () => {
    const db = await import('$lib/journal/db');
    const move = await import('$lib/library/move-stores');
    // Asked for first of all: it starts the move itself.
    const { hikeId } = await save.saveRecording(input('x'));
    expect(get(move.moveState)).toBe('done');
    expect(await move.moveStores()).toBe('done');
    expect((await db.getAllHikes()).map((h) => h.id)).toEqual([hikeId]);
    expect((await db.getAllPoints()).map((x) => x.id)).toEqual([hikeId]);
  });

  it('saves nothing from a recording of fewer than two points', async () => {
    await rec.clearTrack();
    await expect(save.saveRecording(input('x'))).rejects.toThrow();
    expect(get(store.savedTracks)).toEqual([]);
  });
});
