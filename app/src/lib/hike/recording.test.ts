import { describe, it, expect, beforeEach, vi } from 'vitest';

const stopTrack = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('../track/recorder', () => ({ stopTrack }));

import { claimRecording, recordingOwner, releaseRecording } from './recording';

beforeEach(() => {
  localStorage.clear();
  stopTrack.mockClear();
});

describe('recording ownership', () => {
  it('stops the recorder only for the hike that started it, once', async () => {
    claimRecording('a');
    await releaseRecording('b');
    expect(stopTrack).not.toHaveBeenCalled();
    expect(recordingOwner()).toBe('a');
    await releaseRecording('a');
    await releaseRecording('a');
    expect(stopTrack).toHaveBeenCalledTimes(1);
    expect(recordingOwner()).toBeNull();
  });
});
