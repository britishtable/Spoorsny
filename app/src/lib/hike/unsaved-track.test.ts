import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { get } from 'svelte/store';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackPoint } from '$lib/track/track';
import type { HikePlan } from './plan';

vi.mock('svelte/store', (original) => original());
vi.mock('idb', (original) => original());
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
const lats = (t: { segments: (number | null)[][][] }) => t.segments.map((s) => s.map((q) => q[1]));

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  localStorage.clear();
  vi.resetModules();
  await load();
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

  it('saved, is a track of its own, and the hike’s line has only its own points', async () => {
    await ownTrack();
    await rec.stopTrack();
    await mod.saveUnsavedTrack();
    expect(get(tracks.savedTracks).map(lats)).toEqual([[[-33.9, -33.901]]]);
    expect(get(journal.hikes).size).toBe(0);
    const id = await begin();
    expect(get(rec.trackState)).toMatchObject({ recording: true, points: [] });
    emit(p(-34, 1500));
    emit(p(-34.001, 1510));
    await hiking.endHike({ visibility: 'FRIENDS' });
    const hike = get(journal.hikes).get(id)!;
    const own = get(tracks.savedTracks).find((t) => t.id === hike.trackId)!;
    expect(get(tracks.savedTracks)).toHaveLength(2);
    expect(lats(own)).toEqual([[-34, -34.001]]);
    expect(own.distanceM).toBeCloseTo(111, 0);
  });

  it('cleared, is gone, and the hike starts on an empty recorder', async () => {
    await ownTrack();
    await rec.stopTrack();
    await mod.clearUnsavedTrack();
    expect(get(tracks.savedTracks)).toEqual([]);
    await begin();
    expect(get(rec.trackState)).toMatchObject({ recording: true, points: [] });
  });

  it('that cannot be saved is still there, still paused, and still stops the start', async () => {
    await ownTrack();
    await rec.stopTrack();
    const full = vi.spyOn(tracks, 'addTracks').mockRejectedValue(new Error('disk full'));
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
    const full = vi.spyOn(tracks, 'addTracks').mockRejectedValue(new Error('disk full'));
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
