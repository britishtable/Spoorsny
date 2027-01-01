import { describe, it, expect, beforeEach, vi } from 'vitest';

const f = vi.hoisted(() => ({
  points: [] as unknown[],
  recording: true,
  state: null as unknown as import('svelte/store').Writable<unknown>,
  stopTrack: vi.fn(async () => {}),
  clearTrack: vi.fn(async () => {}),
  startTrack: vi.fn(async () => {}),
  flushTrack: vi.fn(async () => {}),
  saveRecording: vi.fn()
}));
vi.mock('../track/recorder', async () => {
  const { writable } = await import('svelte/store');
  f.state = writable({ recording: true, points: [] });
  return {
  stopTrack: f.stopTrack,
  startTrack: f.startTrack,
  flushTrack: f.flushTrack,
  clearTrack: f.clearTrack,
  trackReady: async () => {},
  trackState: f.state
  };
});
vi.mock('../tracks/save-recording', () => ({ saveRecording: f.saveRecording }));

import { get } from 'svelte/store';
import 'fake-indexeddb/auto';
import { claimRecording, fileRecording, hikeOnRecorder, recordingOwner, recordingPaused, releaseRecording, withoutLine } from './recording';
import { hikes, journalLoaded, viewer } from '../journal/store';
import type { Hike } from '../data/types';

const recorder = (over: object = {}) => f.state.set({ recording: true, points: [{ at: 1 }, { at: 2 }], ...over });
beforeEach(() => {
  localStorage.clear();
  recorder();
  for (const fn of [f.stopTrack, f.clearTrack, f.startTrack, f.flushTrack, f.saveRecording]) fn.mockClear();
  f.saveRecording.mockReset();
  f.saveRecording.mockResolvedValue({ hikeId: 'a' });
});

describe('recording ownership', () => {
  it('stops the recorder only for the hike that started it, once', async () => {
    claimRecording('a');
    await releaseRecording('b');
    expect(f.stopTrack).not.toHaveBeenCalled();
    expect(recordingOwner()).toBe('a');
    await releaseRecording('a');
    await releaseRecording('a');
    expect(f.stopTrack).toHaveBeenCalledTimes(1);
    expect(recordingOwner()).toBeNull();
  });
});

describe('what an ended hike leaves on the recorder', () => {
  it('is nothing when it recorded no line, so nothing goes on saying it is paused', async () => {
    recorder({ recording: false, points: [{ at: 1 }] });
    claimRecording('a');
    await releaseRecording('a');
    expect(f.clearTrack).toHaveBeenCalledTimes(1);
  });
  it('is its line, when that has not been filed', async () => {
    claimRecording('a');
    await releaseRecording('a');
    expect(f.clearTrack).not.toHaveBeenCalled();
  });
});

describe('the hike the recorder is on', () => {
  const hike = (over: Partial<Hike> = {}) => ({ id: 'a', owner: null, deleted: false, startedAt: '2026-12-26T06:00:00Z', finishedAt: null, ...over }) as Hike;
  const journal = (...list: Hike[]) => hikes.set(new Map(list.map((h) => [h.id, h])));
  beforeEach(async () => {
    // The storage was cleared under it: from none.
    claimRecording('x');
    await releaseRecording('x');
    journalLoaded.set(true);
    viewer.set(null);
    journal(hike());
  });

  it('is the one that started it, while it is under way', async () => {
    expect(get(hikeOnRecorder)).toBeNull();
    claimRecording('a');
    expect(get(hikeOnRecorder)).toBe('a');
    journal(hike({ finishedAt: '2026-12-26T09:00:00Z' }));
    expect(get(hikeOnRecorder)).toBeNull();
    journal(hike());
    await releaseRecording('a');
    expect(get(hikeOnRecorder)).toBeNull();
  });

  it("is none once the hike is gone, or is another account's: the line would be left with no way to save it", () => {
    claimRecording('a');
    journal();
    expect(get(hikeOnRecorder)).toBeNull();
    // Just opened, the journal is not read yet: not gone, only not known.
    journalLoaded.set(false);
    expect(get(hikeOnRecorder)).toBe('a');
    journalLoaded.set(true);
    journal(hike({ owner: 'u1' }));
    viewer.set('u2');
    expect(get(hikeOnRecorder)).toBeNull();
  });

  it('is paused when it is not recording, once the recorder has been read, and never the hiker’s own', () => {
    recorder({ recording: false });
    expect(get(recordingPaused)).toBe(false);
    claimRecording('a');
    expect(get(recordingPaused)).toBe(true);
    recorder({ recording: false, ready: false });
    expect(get(recordingPaused)).toBe(false);
    recorder();
    expect(get(recordingPaused)).toBe(false);
  });
});

describe('withoutLine', () => {
  const track = (at: number[], over: object = {}) =>
    ({ recording: true, problem: null, points: at.map((s) => ({ lon: 18.4, lat: -33.9, at: s * 1000, accuracy: 5 })), ...over }) as Parameters<typeof withoutLine>[1];
  const hike = { id: 'a', line: null };
  const four = track([1, 60, 120, 180]);

  it.each([
    ['ended now', null, null], ['ended between two of its points', 90_000, null], ['ended after its last', 300_000, null],
    ['ended at its second', 60_000, null], ['ended before its second', 30_000, 'apart'], ['ended before its first', 0, 'apart']
  ] as const)('of a hike with a recording that %s', (_when, at, is) => {
    claimRecording('a');
    expect(withoutLine(hike, four, { at, locked: false })).toBe(is);
    // Signed out of its account, the hike takes no line.
    expect(withoutLine(hike, four, { at, locked: true })).toBe('apart');
  });

  it('two points with a pause between them are no line, so nothing of it is the hike', () => {
    claimRecording('a');
    const paused = track([1, 60, 120]);
    paused.points[1].resumed = true;
    expect(withoutLine(hike, paused, { at: 90_000, locked: false })).toBe('apart');
    expect(withoutLine(hike, paused, { at: 120_000, locked: false })).toBeNull();
  });

  it('with nothing recorded, or a recording that is not its own, when it ended is no matter', () => {
    for (const at of [null, 30_000, 90_000]) {
      localStorage.clear();
      expect(withoutLine(hike, four, { at, locked: false })).toBe('kept');
      claimRecording('a');
      expect(withoutLine(hike, track([1]), { at, locked: false })).toBe('nothing');
      expect(withoutLine(hike, track([], { ready: false }), { at, locked: false })).toBeNull();
    }
  });
});

describe('fileRecording', () => {
  it("files the hike's own recording as its line, through the recorder's Save path", async () => {
    claimRecording('a');
    await fileRecording('a', { routeId: 'r1', visibility: 'PUBLIC' });
    expect(f.stopTrack).toHaveBeenCalledTimes(1);
    expect(f.saveRecording).toHaveBeenCalledWith({
      name: '', routeId: 'r1', visibility: 'PUBLIC', hideEnds: false, activeHikeId: 'a'
    });
  });

  it('hides its ends only when the hiker said so', async () => {
    claimRecording('a');
    await fileRecording('a', { routeId: 'r1', visibility: 'FRIENDS', hideEnds: true });
    expect(f.saveRecording).toHaveBeenCalledWith(expect.objectContaining({ hideEnds: true }));
  });

  it('files it with the route first when the hiker said so', async () => {
    claimRecording('a');
    await fileRecording('a', { routeId: 'r1', visibility: 'FRIENDS', routeFirst: true });
    expect(f.saveRecording).toHaveBeenCalledWith(expect.objectContaining({ activeHikeId: 'a', routeFirst: true }));
  });

  it('says when the hike ended, where the hiker did', async () => {
    claimRecording('a');
    await fileRecording('a', { routeId: 'r1', visibility: 'FRIENDS', at: '1970-01-01T00:01:30.000Z' });
    expect(f.saveRecording).toHaveBeenCalledWith(expect.objectContaining({ activeHikeId: 'a', visibility: 'FRIENDS', endAt: 90_000 }));
  });

  it('saves a hike only the hiker sees for a hike that is no longer open: nobody was asked', async () => {
    claimRecording('a');
    await fileRecording('a', null);
    expect(f.saveRecording).toHaveBeenCalledWith({ name: '', routeId: null });
  });

  it("leaves a recording that is not this hike's, and one with nothing in it", async () => {
    claimRecording('a');
    await fileRecording('b', { routeId: null, visibility: 'PUBLIC' });
    recorder({ points: [{ at: 1 }] });
    await fileRecording('a', { routeId: null, visibility: 'PUBLIC' });
    expect(f.saveRecording).not.toHaveBeenCalled();
    expect(f.stopTrack).not.toHaveBeenCalled();
  });

  it('keeps the points and the recording running when it cannot be filed', async () => {
    claimRecording('a');
    f.saveRecording.mockRejectedValueOnce(new Error('disk full'));
    await expect(fileRecording('a', { routeId: null, visibility: 'PUBLIC' })).rejects.toThrow('disk full');
    expect(f.startTrack).toHaveBeenCalledTimes(1);
    expect(recordingOwner()).toBe('a');
  });

  it('leaves a paused recording paused when it cannot be filed', async () => {
    claimRecording('a');
    recorder({ recording: false });
    f.saveRecording.mockRejectedValueOnce(new Error('disk full'));
    await expect(fileRecording('a', { routeId: null, visibility: 'PUBLIC' })).rejects.toThrow('disk full');
    expect(f.startTrack).not.toHaveBeenCalled();
  });

  it('files a paused recording as it stands', async () => {
    claimRecording('a');
    recorder({ recording: false });
    await fileRecording('a', { routeId: 'r1', visibility: 'PUBLIC' });
    expect(f.saveRecording).toHaveBeenCalledWith(expect.objectContaining({ activeHikeId: 'a' }));
  });

  it('ended while paused, says when it ended; while recording, the last point does', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-26T11:00:00Z') });
    try {
      claimRecording('a');
      await fileRecording('a', { routeId: 'r1', visibility: 'FRIENDS' });
      expect(f.saveRecording.mock.calls[0][0].endedAt).toBeUndefined();
      recorder({ recording: false });
      await fileRecording('a', { routeId: 'r1', visibility: 'FRIENDS' });
      expect(f.saveRecording.mock.calls[1][0].endedAt).toBe(Date.parse('2026-12-26T11:00:00Z'));
    } finally {
      vi.useRealTimers();
    }
  });
});
