import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const start = vi.hoisted(() => vi.fn());
vi.mock('$lib/track/recorder', async (real) => ({ ...(await real<typeof import('$lib/track/recorder')>()), startTrack: start }));

import { TrackNotReadError } from '$lib/track/recorder';
import { recording } from './recording.svelte';

beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}));
afterEach(() => void vi.restoreAllMocks());

describe('a recording that cannot start', () => {
  it('says so when it was started from the check, and no longer once one does', async () => {
    const rec = recording();
    start.mockRejectedValueOnce(new Error('disk full'));
    rec.startAnyway();
    await vi.waitFor(() => expect(rec.problem).toBe("The track couldn't start recording. Try again."));
    start.mockResolvedValueOnce(undefined);
    rec.startAnyway();
    expect(rec.problem).toBeNull();
    await Promise.resolve();
    expect(rec.problem).toBeNull();
  });

  it('says what the recorder says, where it knows why', async () => {
    const rec = recording();
    await rec.attempt(() => Promise.reject(new TrackNotReadError()));
    expect(rec.problem).toBe(new TrackNotReadError().message);
  });
});
