import { describe, it, expect, beforeEach, vi } from 'vitest';

const f = vi.hoisted(() => ({
  points: [] as unknown[],
  stopTrack: vi.fn(async () => {}),
  startTrack: vi.fn(async () => {}),
  flushTrack: vi.fn(async () => {}),
  saveRecording: vi.fn()
}));
vi.mock('../track/recorder', () => ({
  stopTrack: f.stopTrack,
  startTrack: f.startTrack,
  flushTrack: f.flushTrack,
  clearTrack: async () => {},
  trackState: { subscribe(run: (v: unknown) => void) { run({ recording: true, points: f.points }); return () => {}; } }
}));
vi.mock('../tracks/save-recording', () => {
  class HikeNotSavedError extends Error {}
  return { HikeNotSavedError, saveRecording: f.saveRecording };
});

import { claimRecording, fileRecording, recordingOwner, releaseRecording } from './recording';
import { HikeNotSavedError } from '../tracks/save-recording';

beforeEach(() => {
  localStorage.clear();
  f.points = [{ at: 1 }, { at: 2 }];
  for (const fn of [f.stopTrack, f.startTrack, f.flushTrack, f.saveRecording]) fn.mockClear();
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

describe('fileRecording', () => {
  it("files the hike's own recording as its track, through the recorder's Save path", async () => {
    claimRecording('a');
    await fileRecording('a', { routeId: 'r1', visibility: 'PUBLIC' });
    expect(f.stopTrack).toHaveBeenCalledTimes(1);
    expect(f.saveRecording).toHaveBeenCalledWith({
      name: '', asHike: true, routeId: 'r1', visibility: 'PUBLIC', hideEnds: true, activeHikeId: 'a'
    });
  });

  it('files a track alone for a hike that is no longer open', async () => {
    claimRecording('a');
    await fileRecording('a', null);
    expect(f.saveRecording).toHaveBeenCalledWith(expect.objectContaining({ asHike: false, activeHikeId: null }));
  });

  it("leaves a recording that is not this hike's, and one with nothing in it", async () => {
    claimRecording('a');
    await fileRecording('b', { routeId: null, visibility: 'PUBLIC' });
    f.points = [{ at: 1 }];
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

  it('does not throw when the track was filed but its hike was not saved', async () => {
    claimRecording('a');
    const warn = vi.spyOn(console, 'warn').mockImplementationOnce(() => {});
    f.saveRecording.mockRejectedValueOnce(new HikeNotSavedError('t1', new Error('no')));
    await expect(fileRecording('a', { routeId: null, visibility: 'PUBLIC' })).resolves.toBeUndefined();
    expect(f.startTrack).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});
