import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { get } from 'svelte/store';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackPoint } from '$lib/track/track';

let rec: typeof import('$lib/track/recorder');
let store: typeof import('./store');
let save: typeof import('./save-recording');
let journal: typeof import('$lib/journal/store');
let saving: typeof import('./being-saved');
let emit: (f: TrackPoint) => void;
const p = (lat: number, at: number): TrackPoint => ({ lon: 19.32, lat, at, accuracy: 5, alt: 800 });
const input = (name: string, more: Partial<Parameters<typeof save.saveRecording>[0]> = {}) =>
  ({ name, asHike: false, routeId: null, visibility: 'FRIENDS' as const, hideEnds: false, ...more });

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
  saving = await import('./being-saved');
  await rec.initTrack({ async start(onFix) { emit = onFix; return async () => {}; } });
  await rec.startTrack();
  emit(p(-33.48, 1_000));
  emit(p(-33.481, 60_000));
  await rec.addWaypoint({ lon: 19.32, lat: -33.4805, at: 30_000, note: 'Spring' });
  await rec.addWaypoint({ lon: 19.0, lat: -33.0, at: 999_000, note: 'From another day' });
  await rec.stopTrack();
});

describe('saving a recording into My tracks', () => {
  it('names a track for the day it was recorded', () => {
    expect(save.defaultTrackName([p(-33.48, Date.UTC(2026, 11, 17, 8))])).toBe('Track 17 Dec 2026');
  });

  it('files the track with the spots marked during it, then empties the recorder', async () => {
    const out = await save.saveRecording(input('Morning loop'));
    const [t] = get(store.savedTracks);
    expect(t).toMatchObject({ name: 'Morning loop', source: 'recorded', startedAt: 1_000, endedAt: 60_000 });
    expect(t.segments[0]).toEqual([[19.32, -33.48, 800, 1_000], [19.32, -33.481, 800, 60_000]]);
    expect(t.marks).toEqual([{ lon: 19.32, lat: -33.4805, name: 'Spring' }]);
    expect(get(rec.trackState).points).toEqual([]);
    expect(out).toEqual({ trackId: t.id, hikeId: null });
    expect(get(journal.hikes).size).toBe(0);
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

  it('as a hike, makes the track and a hike pointing at it, dated by the first point in SA time', async () => {
    await rec.clearTrack();
    await rec.startTrack();
    // 23:30 UTC on 16 Dec is 01:30 on 17 Dec in South Africa.
    const start = Date.UTC(2026, 11, 16, 23, 30);
    emit(p(-33.48, start));
    emit(p(-33.481, start + 3_600_000));
    await rec.stopTrack();
    const out = await save.saveRecording(input('Morning loop', { asHike: true, routeId: 'r1', hideEnds: true }));
    const [t] = get(store.savedTracks);
    expect(out).toEqual({ trackId: t.id, hikeId: expect.any(String) });
    expect(get(journal.hikes).get(out.hikeId!)).toMatchObject({
      routeId: 'r1', title: 'Morning loop', trackId: t.id, visibility: 'FRIENDS', hideEnds: true,
      date: '2026-12-17', startedAt: new Date(start).toISOString(), finishedAt: new Date(start + 3_600_000).toISOString(),
      notes: '', deleted: false
    });
    expect(get(rec.trackState).points).toEqual([]);
  });

  it('with a hike in progress, gives that hike the track and finishes it, making no other', async () => {
    const started = await journal.startHike('r1');
    const out = await save.saveRecording(input('Morning loop', { asHike: true, routeId: 'r1', activeHikeId: started.id, visibility: 'PUBLIC', hideEnds: true }));
    const [t] = get(store.savedTracks);
    expect(out).toEqual({ trackId: t.id, hikeId: started.id });
    expect([...get(journal.hikes).values()]).toHaveLength(1);
    const h = get(journal.hikes).get(started.id)!;
    expect(h).toMatchObject({ routeId: 'r1', trackId: t.id, visibility: 'PUBLIC', hideEnds: true, title: '' });
    expect(h.finishedAt).not.toBeNull();
    expect(get(journal.activeHike)).toBeNull();
  });

  it.each([
    ['left alone', {}, true], ['an old answer', { hideEnds: false }, true], ['turned off by the hiker', { hideEnds: false, showEndsChosen: true as const }, false]
  ])('a hike in progress that hides its ends: %s', async (_what, answer, hidden) => {
    const started = await journal.startHike('r1');
    await journal.applyServerHike({ ...get(journal.hikes).get(started.id)!, hideEnds: true });
    await save.saveRecording({ name: '', asHike: true, routeId: 'r1', visibility: 'FRIENDS', activeHikeId: started.id, ...answer });
    expect(get(journal.hikes).get(started.id)).toMatchObject({ hideEnds: hidden, trackId: get(store.savedTracks)[0].id });
  });

  it("signed out of the account of a hike in progress that hides its ends, logs one of its own as the switch showed", async () => {
    const started = await journal.startHike('r1');
    await journal.applyServerHike({ ...get(journal.hikes).get(started.id)!, hideEnds: true, owner: 'u1' });
    const out = await save.saveRecording(input('', { asHike: true, activeHikeId: started.id, hideEnds: true }));
    expect(out.hikeId).not.toBe(started.id);
    expect(get(journal.hikes).get(out.hikeId!)!.hideEnds).toBe(true);
    expect(get(journal.hikes).get(started.id)).toMatchObject({ hideEnds: true, finishedAt: null });
  });

  it('ended while paused, the hike ends when it was ended, and never before its last point', async () => {
    const started = await journal.startHike('r1');
    const later = Date.parse(started.startedAt!) + 2 * 3_600_000;
    await save.saveRecording(input('', { asHike: true, activeHikeId: started.id, endedAt: later }));
    expect(get(journal.hikes).get(started.id)!.finishedAt).toBe(new Date(later).toISOString());
    // The track's own times are its points'.
    expect(get(store.savedTracks)[0]).toMatchObject({ startedAt: 1_000, endedAt: 60_000 });

    const next = await journal.startHike('r1');
    const last = later + 3_600_000;
    await rec.startTrack();
    emit(p(-33.48, last - 60_000));
    emit(p(-33.481, last));
    await save.saveRecording(input('', { asHike: true, activeHikeId: next.id, endedAt: last - 30_000 }));
    expect(get(journal.hikes).get(next.id)!.finishedAt).toBe(new Date(last).toISOString());
  });

  it('with a hike in progress on no route and untitled, names it after the track', async () => {
    const started = await journal.startHike('r1');
    await journal.applyServerHike({ ...get(journal.hikes).get(started.id)!, routeId: null });
    await save.saveRecording(input('Morning loop', { asHike: true, activeHikeId: started.id }));
    expect(get(journal.hikes).get(started.id)).toMatchObject({ title: 'Morning loop', finishedAt: expect.any(String) });
  });

  it('shares the hike as asked', async () => {
    const out = await save.saveRecording(input('x', { asHike: true, visibility: 'PRIVATE' }));
    expect(get(journal.hikes).get(out.hikeId!)!.visibility).toBe('PRIVATE');
  });

  it('keeps the track and says so when the hike could not be saved', async () => {
    const boom = vi.spyOn(journal, 'logHike').mockRejectedValue(new Error('disk full'));
    await expect(save.saveRecording(input('x', { asHike: true }))).rejects.toBeInstanceOf(save.HikeNotSavedError);
    expect(get(store.savedTracks)).toHaveLength(1);
    expect(get(rec.trackState).points).toEqual([]);
    boom.mockRestore();
  });

  it('empties nothing when the track could not be filed', async () => {
    const boom = vi.spyOn(store, 'addTracks').mockRejectedValue(new Error('disk full'));
    await expect(save.saveRecording(input('x'))).rejects.toThrow();
    expect(get(rec.trackState).points).toHaveLength(2);
    boom.mockRestore();
  });

  it.each([true, false])('says the track is being saved from before it is filed until all is saved (as a hike: %s)', async (asHike) => {
    const seen: [string, boolean][] = [];
    store.trackRecords.subscribe(([t]) => { if (t) seen.push(['track', saving.beingSaved(t.id)]); });
    journal.hikes.subscribe((all) => { for (const h of all.values()) seen.push(['hike', saving.beingSaved(h.trackId!)]); });
    const { trackId } = await save.saveRecording(input('x', { asHike }));
    expect(seen).toEqual(asHike ? [['track', true], ['hike', true]] : [['track', true]]);
    expect(saving.beingSaved(trackId)).toBe(false);
  });

  it('no longer says so once saving the track or its hike has failed', async () => {
    const noHike = vi.spyOn(journal, 'logHike').mockRejectedValue(new Error('disk full'));
    await expect(save.saveRecording(input('x', { asHike: true }))).rejects.toBeInstanceOf(save.HikeNotSavedError);
    expect(saving.beingSaved(get(store.savedTracks)[0].id)).toBe(false);
    noHike.mockRestore();

    await rec.startTrack();
    emit(p(-33.48, 1_000));
    emit(p(-33.481, 60_000));
    let during: [string, boolean] | null = null;
    const noTrack = vi.spyOn(store, 'addTracks').mockImplementation(async (_tracks, _source, ids) => {
      during = [ids![0], saving.beingSaved(ids![0])];
      throw new Error('disk full');
    });
    await expect(save.saveRecording(input('x'))).rejects.toThrow('disk full');
    expect(during).toEqual([expect.any(String), true]);
    expect(saving.beingSaved(during![0])).toBe(false);
    noTrack.mockRestore();
  });

  it('saves nothing from a recording of fewer than two points', async () => {
    await rec.clearTrack();
    await expect(save.saveRecording(input('x'))).rejects.toThrow();
    expect(get(store.savedTracks)).toEqual([]);
  });
});
