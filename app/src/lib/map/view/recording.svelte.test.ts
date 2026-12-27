import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TrackNotReadError, trackState } from '$lib/track/recorder';
import { recording } from './recording.svelte';

beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}));
afterEach(() => void vi.restoreAllMocks());

describe('a recording that cannot start', () => {
  it('is said on the map, with the reason where there is one, and never thrown', async () => {
    const rec = recording();
    await rec.attempt(() => Promise.reject(new Error('disk full')));
    expect(get(trackState).problem).toBe("The track couldn't start recording. Try again.");
    await rec.attempt(async () => {});
    expect(get(trackState).problem).toBeNull();
    await rec.attempt(() => Promise.reject(new TrackNotReadError()));
    expect(get(trackState).problem).toBe(new TrackNotReadError().message);
  });
});
