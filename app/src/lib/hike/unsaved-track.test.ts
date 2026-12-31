import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { get } from 'svelte/store';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackPoint } from '$lib/track/track';
import type { HikePlan } from './plan';

vi.mock('svelte/store', (original) => original());
vi.mock('idb', (original) => original());
// The map's heights are read after a save, on their own, and nothing here is about them: the real
// ones load the map's modules, which were still loading as the next test began.
vi.mock('$lib/tracks/layer', () => ({ trackRegion: () => null }));
vi.mock('$lib/tracks/terrain-reader', () => ({ terrainReader: () => null }));
vi.mock('$lib/native/flag', () => ({ NATIVE: true }));
vi.mock('$lib/native/track-recorder-plugin', () => ({
  TrackRecorder: { setAlerts: async () => {}, clearAlerts: async () => {}, mark: async () => {} }
}));

let rec: typeof import('$lib/track/recorder');
let tracks: typeof import('$lib/tracks/store');
let journal: typeof import('$lib/journal/store');
let hiking: typeof import('./session.svelte');
let recording: typeof import('./recording');
let mod: typeof import('./unsaved-track');
let emit: (f: TrackPoint) => void;
const fresh = async () => {
  // Not while anything is still loading: a module half loaded at the reset can be handed, without
  // its exports, to those loaded after it (Svelte's own among them).
  await vi.dynamicImportSettled();
  vi.resetModules();
  await load();
};
const load = async () => {
  rec = await import('$lib/track/recorder');
  tracks = await import('$lib/tracks/store');
  journal = await import('$lib/journal/store');
  hiking = await import('./session.svelte');
  recording = await import('./recording');
  mod = await import('./unsaved-track');
};
beforeAll(load, 30_000);

const MIN = 60_000;
const p = (lat: number, min: number): TrackPoint => ({ lon: 18.4, lat, at: Date.UTC(2026, 11, 26, 6) + min * MIN, accuracy: 5 });
const free: HikePlan = { source: 'free', routeIds: [], label: 'Free walk', shape: null, coords: [], regionId: 'cape-town' };
const begin = () => hiking.beginHike(free, { routeId: null, record: true, candidates: [] });
const savedLines = async () => { await tracks.loadTracks(); return get(tracks.savedTracks); };
const lats = (t: { segments: (number | null)[][][] }) => t.segments.map((s) => s.map((q) => q[1]));

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
  await fresh();
  await rec.initTrack({ async start(onFix) { emit = onFix; return async () => {}; } });
});
async function ownTrack(): Promise<void> {
  await rec.startTrack();
  emit(p(-33.9, 0));
  emit(p(-33.901, 5));
}

describe("a track of the hiker's own on the recorder as a hike starts", () => {
  it('is none with nothing recorded, and none for a recording that is a hike’s', async () => {
    expect(get(mod.unsavedTrack)).toBeNull();
    await begin();
    emit(p(-33.9, 0));
    emit(p(-33.901, 5));
    expect(get(rec.trackState).points).toHaveLength(2);
    expect(get(mod.unsavedTrack)).toBeNull();
  });

  it('paused, stops the start before anything has begun, and is told by its figures', async () => {
    await ownTrack();
    await rec.stopTrack();
    expect(get(mod.unsavedTrack)).toEqual({ figures: '111 m · 5 min', running: false });
    await expect(begin()).rejects.toBeInstanceOf(mod.UnsavedTrackError);
    expect(get(journal.activeHike)).toBeNull();
    expect(get(hiking.hikeSession)).toBeNull();
    expect(get(rec.trackState).points).toHaveLength(2);
  });

  it('saved, is a hike of its own that only the hiker sees, and the next hike’s line has only its own points', async () => {
    await ownTrack();
    await rec.stopTrack();
    await mod.saveUnsavedTrack();
    expect((await savedLines()).map(lats)).toEqual([[[-33.9, -33.901]]]);
    const [kept] = (await savedLines());
    expect([...get(journal.hikes).values()]).toEqual([expect.objectContaining({ id: kept.id, line: expect.objectContaining({ fileId: kept.id }), visibility: 'PRIVATE' })]);
    const id = await begin();
    expect(get(rec.trackState)).toMatchObject({ recording: true, points: [] });
    emit(p(-34, 1500));
    emit(p(-34.001, 1510));
    await hiking.endHike({ visibility: 'FRIENDS' });
    const hike = get(journal.hikes).get(id)!;
    const own = (await savedLines()).find((t) => t.id === hike.line?.fileId)!;
    expect((await savedLines())).toHaveLength(2);
    expect(lats(own)).toEqual([[-34, -34.001]]);
    expect(own.distanceM).toBeCloseTo(111, 0);
  });

  it('cleared, is gone, and the hike starts on an empty recorder', async () => {
    await ownTrack();
    await rec.stopTrack();
    await mod.clearUnsavedTrack();
    expect((await savedLines())).toEqual([]);
    await begin();
    expect(get(rec.trackState)).toMatchObject({ recording: true, points: [] });
  });

  it('that cannot be saved is still there, still paused, and still stops the start', async () => {
    await ownTrack();
    await rec.stopTrack();
    const full = vi.spyOn(journal, 'logHike').mockRejectedValue(new Error('disk full'));
    await expect(mod.saveUnsavedTrack()).rejects.toThrow('disk full');
    expect(get(rec.trackState)).toMatchObject({ recording: false });
    expect(get(rec.trackState).points).toHaveLength(2);
    await expect(begin()).rejects.toBeInstanceOf(mod.UnsavedTrackError);
    expect(get(journal.activeHike)).toBeNull();
    full.mockRestore();
  });

  it('running, is asked about too and runs on until it is answered; then it is stopped, saved, and the hike records its own', async () => {
    await ownTrack();
    expect(get(mod.unsavedTrack)).toMatchObject({ running: true });
    await expect(begin()).rejects.toBeInstanceOf(mod.UnsavedTrackError);
    expect(get(rec.trackState).recording).toBe(true);
    await mod.saveUnsavedTrack();
    expect(get(rec.trackState)).toMatchObject({ recording: false, points: [] });
    const id = await begin();
    expect(recording.recordingOwner()).toBe(id);
    expect(get(rec.trackState)).toMatchObject({ recording: true, points: [] });
  });

  it('running and not saved, runs on', async () => {
    await ownTrack();
    const full = vi.spyOn(journal, 'logHike').mockRejectedValue(new Error('disk full'));
    await expect(mod.saveUnsavedTrack()).rejects.toThrow();
    expect(get(rec.trackState).recording).toBe(true);
    full.mockRestore();
  });

  it('with no line to keep is cleared without a question, running or not', async () => {
    await rec.startTrack();
    emit(p(-33.9, 0));
    await rec.stopTrack();
    await begin();
    expect(get(rec.trackState)).toMatchObject({ recording: true, points: [] });
    emit(p(-34, 1500));
    expect(get(rec.trackState).points[0].resumed).toBeUndefined();
  });

  describe('during a hike that was started without recording', () => {
    const HOUR = 60 * MIN;
    const choice = { name: '', visibility: 'FRIENDS' as const, hideEnds: true };
    /** A track paused before the hike, and a hike begun `min` minutes after its first point. */
    async function hikeOver(startedMin: number, how: 'app' | 'website') {
      await ownTrack();
      await rec.stopTrack();
      const id = how === 'app'
        ? await hiking.beginHike(free, { routeId: null, record: false, candidates: [] })
        : (await journal.startHike('r1')).id;
      // The website's hike comes with the account, already under way.
      const hike = { ...get(journal.hikes).get(id)!, startedAt: new Date(p(0, startedMin).at).toISOString() };
      await journal.replaceAll({ hikes: [hike], routeNotes: [] });
      return id;
    }
    for (const how of ['app', 'website'] as const) {
      it(`an older track is saved as a hike of its own, and today's goes on (started in the ${how})`, async () => {
        const id = await hikeOver(24 * 60, how);
        expect(get(mod.olderTrack)).toBe(true);
        await mod.saveFromMap(choice);
        const today = get(journal.hikes).get(id)!;
        expect(today).toMatchObject({ finishedAt: null, line: null, distanceM: null, ascentM: null, movingS: null, visible: false });
        const [own] = [...get(journal.hikes).values()].filter((h) => h.id !== id);
        expect(own).toMatchObject({ routeId: null, startedAt: new Date(p(0, 0).at).toISOString() });
        expect(own.line?.fileId).toBe((await savedLines())[0].id);
      });
      it(`recording over an older track is asked about first, then starts clean (started in the ${how})`, async () => {
        await hikeOver(24 * 60, how);
        expect(await mod.readyToRecord()).toBe(false);
        expect(get(rec.trackState).points).toHaveLength(2);
        await mod.saveUnsavedTrack();
        expect(await mod.readyToRecord()).toBe(true);
        await rec.startTrack();
        emit(p(-34, 25 * 60));
        emit(p(-34.001, 25 * 60 + 10));
        expect(get(mod.olderTrack)).toBe(false);
        await mod.saveFromMap(choice);
        expect((await savedLines()).map(lats)).toContainEqual([[-34, -34.001]]);
      });
    }
    it("a track recorded since it started is that hike's, and ends it; carrying it on asks nothing", async () => {
      // The phone's first fix may be a moment older than the hike.
      const id = await hikeOver(0.5, 'app');
      expect(get(mod.olderTrack)).toBe(false);
      expect(await mod.readyToRecord()).toBe(true);
      expect(get(rec.trackState).points).toHaveLength(2);
      await mod.saveFromMap(choice);
      expect(get(journal.hikes).get(id)).toMatchObject({ line: { fileId: (await savedLines())[0].id } });
      expect(get(journal.hikes).get(id)!.finishedAt).not.toBeNull();
      expect(get(journal.hikes).size).toBe(1);
    });
    describe('a recording started from the record button', () => {
      /** Under way since `startedMin`, started without recording, along a line. */
      async function hikeFrom(startedMin: number) {
        const line: HikePlan = { ...free, source: 'track', shape: 'one-way', coords: [[18.4, -34], [18.4, -34.1]] };
        const id = await hiking.beginHike(line, { routeId: null, record: false, candidates: [] });
        await journal.replaceAll({ hikes: [{ ...get(journal.hikes).get(id)!, startedAt: new Date(p(0, startedMin).at).toISOString() }], routeNotes: [] });
        return id;
      }
      it("is that hike's: ending the hike saves it as the hike's line", async () => {
        const id = await hikeFrom(0);
        await hiking.startFromButton();
        expect(recording.recordingOwner()).toBe(id);
        expect(get(recording.hikeOnRecorder)).toBe(id);
        // The phone's first fix may be a moment older than the hike.
        emit(p(-34, -0.5));
        emit(p(-34.001, 10));
        expect(recording.recordingOf(get(journal.hikes).get(id)!)).toBe('own');
        await hiking.endHike({ visibility: 'FRIENDS' });
        const [track] = (await savedLines());
        expect(lats(track)).toEqual([[-34, -34.001]]);
        expect(get(journal.hikes).get(id)).toMatchObject({ line: { fileId: track.id } });
        expect(get(journal.hikes).get(id)!.finishedAt).not.toBeNull();
        expect(get(rec.trackState)).toMatchObject({ recording: false, points: [] });
        expect(recording.recordingOwner()).toBeNull();
      });
      it('goes with the hike when it is discarded', async () => {
        const id = await hikeFrom(0);
        await hiking.startFromButton();
        emit(p(-34, 1));
        emit(p(-34.001, 10));
        await hiking.discardHike(id);
        expect(get(rec.trackState)).toMatchObject({ recording: false, points: [] });
        expect((await savedLines())).toEqual([]);
      });
      it.each(['on the screen', 'only saved on the phone'])('can alert in the pocket, hiking mode %s', async (where) => {
        const plugin = (await import('$lib/native/track-recorder-plugin')).TrackRecorder;
        const alerts = vi.spyOn(plugin, 'setAlerts');
        localStorage.setItem('ks-pocket-alerts', '1');
        await fresh();
        await rec.initTrack({ async start(onFix) { emit = onFix; return async () => {}; } });
        const id = await hikeFrom(0);
        if (where !== 'on the screen') {
          // The app closed and opened again.
          await fresh();
          await rec.initTrack({ async start(onFix) { emit = onFix; return async () => {}; } });
          await journal.hydrate();
        }
        await hiking.startFromButton();
        await vi.waitFor(() => expect(alerts).toHaveBeenCalledWith(expect.objectContaining({ hikeId: id })));
        if (where === 'on the screen') expect(get(hiking.hikeSession)).toMatchObject({ record: true });
        else expect(get(hiking.hikeSession)).toBeNull();
        expect(JSON.parse(localStorage.getItem(hiking.HIKE_SESSION_KEY)!)).toMatchObject({ hikeId: id, record: true });
        alerts.mockRestore();
      });
      it.each(['on the screen', 'only saved on the phone'])("is this phone's hike's, not one that came in from the website, hiking mode %s", async (where) => {
        const id = await hikeFrom(0);
        const here = get(journal.hikes).get(id)!;
        const web = { ...here, id: 'web', startedAt: new Date(p(0, -120).at).toISOString() };
        // First in the journal, so the one it calls under way.
        await journal.replaceAll({ hikes: [web, here], routeNotes: [] });
        if (where !== 'on the screen') {
          await fresh();
          await rec.initTrack({ async start(onFix) { emit = onFix; return async () => {}; } });
          await journal.hydrate();
          const all = get(journal.hikes);
          await journal.replaceAll({ hikes: [all.get('web')!, all.get(id)!], routeNotes: [] });
        }
        expect(get(journal.activeHike)!.id).toBe('web');
        await hiking.startFromButton();
        expect(recording.recordingOwner()).toBe(id);
        emit(p(-34, 1));
        emit(p(-34.001, 10));
        await hiking.finishAnyHike(id, { visibility: 'FRIENDS' });
        expect(get(journal.hikes).get(id)!.line?.fileId).toBe((await savedLines())[0].id);
        expect(get(journal.hikes).get('web')).toMatchObject({ finishedAt: null, line: null, distanceM: null, ascentM: null, movingS: null, visible: false });
        // This phone's hike over, the website's is the one under way.
        await hiking.startFromButton();
        expect(recording.recordingOwner()).toBe('web');
      });
      it("is the journal's hike's when the one in hiking mode has ended elsewhere", async () => {
        const id = await hikeFrom(0);
        const here = get(journal.hikes).get(id)!;
        await journal.replaceAll({ hikes: [{ ...here, finishedAt: new Date(p(0, 30).at).toISOString() }, { ...here, id: 'web' }], routeNotes: [] });
        await hiking.startFromButton();
        expect(recording.recordingOwner()).toBe('web');
      });
      it("carried on from before the hike, stays the hiker's own", async () => {
        await ownTrack();
        await rec.stopTrack();
        const id = await hikeFrom(24 * 60);
        await hiking.startFromButton();
        expect(recording.recordingOwner()).toBeNull();
        emit(p(-34, 24 * 60 + 5));
        expect(recording.recordingOf(get(journal.hikes).get(id)!)).toBe('other');
      });
      it("that could not start is not the hike's, and with no hike on, is nobody's but the hiker's", async () => {
        await hikeFrom(0);
        const full = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => { throw new Error('full'); });
        await expect(hiking.startFromButton()).rejects.toThrow('full');
        full.mockRestore();
        expect(recording.recordingOwner()).toBeNull();
        await journal.replaceAll({ hikes: [], routeNotes: [] });
        await hiking.startFromButton();
        expect(recording.recordingOwner()).toBeNull();
        expect(get(rec.trackState).recording).toBe(true);
      });
    });
    it('older points that make no line are cleared without a question', async () => {
      await rec.startTrack();
      emit(p(-33.9, 0));
      await rec.stopTrack();
      const hike = await journal.startHike('r1');
      await journal.replaceAll({ hikes: [{ ...hike, startedAt: new Date(p(0, 0).at + HOUR).toISOString() }], routeNotes: [] });
      expect(await mod.readyToRecord()).toBe(true);
      expect(get(rec.trackState).points).toEqual([]);
    });
    it('with no hike on, the hiker carries their own track on as always', async () => {
      await ownTrack();
      await rec.stopTrack();
      expect(await mod.readyToRecord()).toBe(true);
      expect(get(rec.trackState).points).toHaveLength(2);
    });
  });

  describe('as the app opens, before the recorder has been read', () => {
    /** The app closed with a track paused, and opened again: nothing has reached the recorder yet. */
    async function reopened(): Promise<void> {
      await ownTrack();
      await rec.stopTrack();
      await rec.flushTrack();
      await fresh();
    }
    const connect = () => rec.initTrack({ async start(onFix) { emit = onFix; return async () => {}; } });
    /** Whether it has settled, given time to. */
    const settled = async (work: Promise<unknown>) => {
      let done = false;
      work.then(() => (done = true), () => (done = true));
      await new Promise((r) => setTimeout(r, 50));
      return done;
    };

    it('a hike waits for it, and the question is still asked', async () => {
      await reopened();
      const starting = begin();
      starting.catch(() => {});
      expect(await settled(starting)).toBe(false);
      expect(get(journal.activeHike)).toBeNull();
      await connect();
      await expect(starting).rejects.toBeInstanceOf(mod.UnsavedTrackError);
      expect(get(journal.activeHike)).toBeNull();
      expect(get(rec.trackState)).toMatchObject({ recording: false });
      expect(get(rec.trackState).points).toHaveLength(2);
    });
    it('the record button waits too, and asks in a hike that is on', async () => {
      await reopened();
      const hike = await journal.startHike('r1');
      await journal.replaceAll({ hikes: [{ ...hike, startedAt: new Date(p(0, 24 * 60).at).toISOString() }], routeNotes: [] });
      const ready = mod.readyToRecord();
      expect(await settled(ready)).toBe(false);
      await connect();
      expect(await ready).toBe(false);
    });
    /** A hike with a line recorded, and the app closed and opened again on it. */
    async function reopenedOnHike(): Promise<string> {
      const id = await begin();
      emit(p(-34, 0));
      emit(p(-34.001, 10));
      await rec.flushTrack();
      await fresh();
      await journal.hydrate();
      return id;
    }
    it('ending the hike waits for it, and saves the line', async () => {
      const id = await reopenedOnHike();
      const ending = hiking.finishAnyHike(id, { visibility: 'FRIENDS' });
      expect(await settled(ending)).toBe(false);
      expect(get(journal.hikes).get(id)!.finishedAt).toBeNull();
      await connect();
      await ending;
      expect(get(journal.hikes).get(id)!.finishedAt).not.toBeNull();
      expect(get(journal.hikes).get(id)!.line?.fileId).toBe((await savedLines())[0].id);
    });
    it.each([undefined, '2026-12-26T07:00:00.000Z'])('a hike whose recorder cannot be read is not ended (ended at %s)', async (at) => {
      const id = await reopenedOnHike();
      const broken = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(() => { throw new Error('damaged'); });
      await connect().catch(() => {});
      broken.mockRestore();
      await expect(hiking.finishAnyHike(id, { visibility: 'FRIENDS', at })).rejects.toBeInstanceOf(rec.TrackNotReadError);
      expect(get(journal.hikes).get(id)!.finishedAt).toBeNull();
      expect(recording.recordingOwner()).toBe(id);
    });
    it('a hike ended on another phone meanwhile leaves its line on the recorder', async () => {
      const id = await reopenedOnHike();
      await journal.replaceAll({ hikes: [{ ...get(journal.hikes).get(id)!, finishedAt: new Date().toISOString() }], routeNotes: [] });
      expect(hiking.restoreHike(id)).toBe(false);
      await new Promise((r) => setTimeout(r, 50));
      await connect();
      await vi.waitFor(() => expect(recording.recordingOwner()).toBeNull());
      expect(get(rec.trackState)).toMatchObject({ recording: false });
      expect(get(rec.trackState).points).toHaveLength(2);
    });
    it('with a recorder that cannot be read, no hike starts, and it says so', async () => {
      const { IDBDatabase } = globalThis;
      await reopened();
      const broken = vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(() => { throw new Error('damaged'); });
      const init = connect().catch(() => {});
      await init;
      broken.mockRestore();
      await expect(begin()).rejects.toBeInstanceOf(rec.TrackNotReadError);
      expect(get(journal.activeHike)).toBeNull();
    });
  });

  it('a hike under way when the update could not be finished is neither ended nor discarded, and its recording runs on', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const id = await begin();
    emit(p(-34, 0));
    emit(p(-34.001, 10));
    const db = await import('$lib/journal/db');
    db.waitForMove(() => Promise.reject(new Error('not moved')));
    await expect(hiking.finishAnyHike(id, { visibility: 'FRIENDS' })).rejects.toThrow('not moved');
    await expect(hiking.discardHike(id)).rejects.toThrow('not moved');
    expect(get(rec.trackState)).toMatchObject({ recording: true });
    expect(get(rec.trackState).points).toHaveLength(2);
    expect(recording.recordingOwner()).toBe(id);
    expect(get(journal.hikes).get(id)).toMatchObject({ finishedAt: null, deleted: false, line: null });
    // Finished after all, the hike has its line.
    db.waitForMove(() => null);
    await hiking.finishAnyHike(id, { visibility: 'FRIENDS' });
    expect(get(journal.hikes).get(id)).toMatchObject({ line: { source: 'recorded' }, finishedAt: expect.any(String) });
  });

  it('a hike does not start, and the recorder keeps every point, while the hikes cannot be read', async () => {
    const id = await begin();
    emit(p(-34, 0));
    emit(p(-34.001, 10));
    // The app opened again on an update that could not be finished: whose the recording is cannot be told.
    const db = await import('$lib/journal/db');
    db.waitForMove(() => Promise.reject(new Error('not moved')));
    journal.hikes.set(new Map());
    journal.journalLoaded.set(false);
    const [stop, clear] = [vi.spyOn(rec, 'stopTrack'), vi.spyOn(rec, 'clearTrack')];
    await expect(begin()).rejects.toThrow('not moved');
    expect(get(rec.trackState)).toMatchObject({ recording: true });
    expect(get(rec.trackState).points).toHaveLength(2);
    expect([stop.mock.calls.length, clear.mock.calls.length, recording.recordingOwner()]).toEqual([0, 0, id]);
  });

  it('is left alone by a hike that does not record', async () => {
    await ownTrack();
    await hiking.beginHike(free, { routeId: null, record: false, candidates: [] });
    expect(get(rec.trackState)).toMatchObject({ recording: true });
    expect(get(rec.trackState).points).toHaveLength(2);
  });

  it('a start refused because a hike is under way leaves that hike’s recording alone', async () => {
    await begin();
    emit(p(-33.9, 0));
    await expect(begin()).rejects.toBeInstanceOf(journal.ActiveHikeError);
    expect(get(rec.trackState)).toMatchObject({ recording: true });
    expect(get(rec.trackState).points).toHaveLength(1);
  });
});
