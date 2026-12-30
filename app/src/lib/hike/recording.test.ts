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
vi.mock('../tracks/save-recording', () => {
  class HikeNotSavedError extends Error {}
  return { HikeNotSavedError, saveRecording: f.saveRecording };
});

import { get } from 'svelte/store';
import 'fake-indexeddb/auto';
import { claimRecording, fileRecording, hikeOnRecorder, recordingOwner, recordingPaused, releaseRecording } from './recording';
import { hikes, journalLoaded, viewer } from '../journal/store';
import type { Hike } from '../data/types';
import { HikeNotSavedError } from '../tracks/save-recording';

const recorder = (over: object = {}) => f.state.set({ recording: true, points: [{ at: 1 }, { at: 2 }], ...over });
beforeEach(() => {
  localStorage.clear();
  recorder();
  for (const fn of [f.stopTrack, f.clearTrack, f.startTrack, f.flushTrack, f.saveRecording]) fn.mockClear();
  f.saveRecording.mockReset();
  f.saveRecording.mockResolvedValue({ trackId: 't1', hikeId: 'a' });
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

describe('fileRecording', () => {
  it("files the hike's own recording as its track, through the recorder's Save path", async () => {
    claimRecording('a');
    await fileRecording('a', { routeId: 'r1', visibility: 'PUBLIC' });
    expect(f.stopTrack).toHaveBeenCalledTimes(1);
    expect(f.saveRecording).toHaveBeenCalledWith({
      name: '', asHike: true, routeId: 'r1', visibility: 'PUBLIC', hideEnds: false, activeHikeId: 'a'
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

  it('files a track alone for a hike that is no longer open', async () => {
    claimRecording('a');
    await fileRecording('a', null);
    expect(f.saveRecording).toHaveBeenCalledWith(expect.objectContaining({ asHike: false, activeHikeId: null }));
  });

  it("leaves a recording that is not this hike's, and one with nothing in it", async () => {
    claimRecording('a');
    await fileRecording('b', { routeId: null, visibility: 'PUBLIC' });
    recorder({ points: [{ at: 1 }] });
    await fileRecording('a', { routeId: null, visibility: 'PUBLIC' });
    expect(f.saveRecording).not.toHaveBeenCalled();
    expect(f.stopTrack).not.toHaveBeenCalled();
  });

  it('keeps the points and the recording running when the track cannot be filed', async () => {
    claimRecording('a');
    f.saveRecording.mockRejectedValueOnce(new Error('disk full'));
    await expect(fileRecording('a', { routeId: null, visibility: 'PUBLIC' })).rejects.toThrow('disk full');
    expect(f.startTrack).toHaveBeenCalledTimes(1);
    expect(recordingOwner()).toBe('a');
  });

  it('leaves a paused recording paused when the track cannot be filed', async () => {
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
    expect(f.saveRecording).toHaveBeenCalledWith(expect.objectContaining({ asHike: true, activeHikeId: 'a' }));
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

  it('does not throw when the track was filed but its hike was not saved', async () => {
    claimRecording('a');
    const warn = vi.spyOn(console, 'warn').mockImplementationOnce(() => {});
    f.saveRecording.mockRejectedValueOnce(new HikeNotSavedError('t1', new Error('no')));
    await expect(fileRecording('a', { routeId: null, visibility: 'PUBLIC' })).resolves.toBeUndefined();
    expect(f.startTrack).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
