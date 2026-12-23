import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writable } from 'svelte/store';

const f = vi.hoisted(() => ({
  onFixes: vi.fn(),
  session: null as unknown as import('svelte/store').Writable<unknown>,
  live: null as unknown as import('svelte/store').Writable<unknown>,
  track: null as unknown as import('svelte/store').Writable<unknown>
}));
vi.mock('./session.svelte', async () => {
  const { writable } = await import('svelte/store');
  f.session = writable(null);
  return { hikeSession: f.session, onFixes: f.onFixes };
});
vi.mock('../position/live', async () => {
  const { writable } = await import('svelte/store');
  f.live = writable({ on: true, fix: null, problem: null });
  return { livePosition: f.live };
});
vi.mock('../track/recorder', async () => {
  const { writable } = await import('svelte/store');
  f.track = writable({ recording: true, points: [], problem: null });
  return { trackState: f.track };
});

import { feedHike } from './feed';

const T0 = Date.parse('2026-12-22T08:00:00Z');
const fix = (s: number) => ({ lon: 18.4, lat: -34 + s / 1e5, accuracy: 8, at: T0 + s * 1000 });
let visibility: DocumentVisibilityState = 'visible';

describe('feedHike', () => {
  beforeEach(() => {
    f.onFixes.mockClear();
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
    f.session.set({ hikeId: 'h', startedAt: T0 });
    f.live.set({ on: true, fix: null, problem: null });
    f.track.set({ recording: true, points: [], problem: null });
  });
  afterEach(() => vi.restoreAllMocks());

  it('feeds each new live fix, once, and nothing without a session', () => {
    const stop = feedHike();
    f.live.set({ on: true, fix: fix(1), problem: null });
    f.live.set({ on: true, fix: fix(1), problem: 'unavailable' });
    f.live.set({ on: true, fix: fix(2), problem: null });
    expect(f.onFixes.mock.calls.map((c) => c[0])).toEqual([[fix(1)], [fix(2)]]);
    f.session.set(null);
    f.live.set({ on: true, fix: fix(3), problem: null });
    expect(f.onFixes).toHaveBeenCalledTimes(2);
    stop();
    f.session.set({ hikeId: 'h', startedAt: T0 });
    f.live.set({ on: true, fix: fix(4), problem: null });
    expect(f.onFixes).toHaveBeenCalledTimes(2);
  });

  it("on the screen's return, the recorder's points from while it was off go in one batch", () => {
    const stop = feedHike();
    f.live.set({ on: true, fix: fix(10), problem: null });
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    f.live.set({ on: true, fix: null, problem: null });
    // Recorded before the hike started, before the last fix fed, and while the screen was off.
    const late = Array.from({ length: 30 }, (_, i) => fix(30 + i * 20));
    f.track.set({ recording: true, points: [fix(-100), fix(5), ...late], problem: null });
    expect(f.onFixes).toHaveBeenCalledTimes(1);
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(f.onFixes).toHaveBeenCalledTimes(2);
    expect(f.onFixes.mock.calls[1][0]).toEqual(late);
    stop();
  });

  it('a batch the recorder delivers after the screen came on still goes in, as one', async () => {
    const stop = feedHike();
    f.live.set({ on: true, fix: fix(10), problem: null });
    visibility = 'hidden';
    document.dispatchEvent(new Event('visibilitychange'));
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    expect(f.onFixes).toHaveBeenCalledTimes(1);
    const late = Array.from({ length: 30 }, (_, i) => fix(30 + i * 20));
    let points = [fix(5)];
    for (const p of late) {
      points = [...points, p];
      f.track.set({ recording: true, points, problem: null });
    }
    await Promise.resolve();
    expect(f.onFixes).toHaveBeenCalledTimes(2);
    expect(f.onFixes.mock.calls[1][0]).toEqual(late);
    stop();
  });

  it("the first live fix after screen-on waits for the recorder's late batch, and goes in with it", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const stop = feedHike();
      f.live.set({ on: true, fix: fix(10), problem: null });
      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      f.live.set({ on: true, fix: null, problem: null });
      visibility = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      // Live position restarts on the flip: its first fix is stamped now, after the whole batch.
      f.live.set({ on: true, fix: fix(1000), problem: null });
      expect(f.onFixes).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1500);
      const late = Array.from({ length: 30 }, (_, i) => fix(30 + i * 20));
      let points = [fix(5)];
      for (const p of late) {
        points = [...points, p];
        f.track.set({ recording: true, points, problem: null });
      }
      await Promise.resolve();
      expect(f.onFixes).toHaveBeenCalledTimes(2);
      expect(f.onFixes.mock.calls[1][0]).toEqual([...late, fix(1000)]);
      // Then as ever: each live fix as it comes.
      f.live.set({ on: true, fix: fix(1010), problem: null });
      expect(f.onFixes.mock.calls[2][0]).toEqual([fix(1010)]);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('with no batch from the recorder, the held live fix goes in after 3 s', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const stop = feedHike();
      f.live.set({ on: true, fix: fix(10), problem: null });
      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      visibility = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      f.live.set({ on: true, fix: fix(1000), problem: null });
      await vi.advanceTimersByTimeAsync(2999);
      expect(f.onFixes).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(f.onFixes).toHaveBeenCalledTimes(2);
      expect(f.onFixes.mock.calls[1][0]).toEqual([fix(1000)]);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("on start, the recorder's points since the hike began go in one batch (a reload mid-hike)", () => {
    f.track.set({ recording: true, points: [fix(-5), fix(5), fix(25)], problem: null });
    const stop = feedHike();
    expect(f.onFixes).toHaveBeenCalledTimes(1);
    expect(f.onFixes.mock.calls[0][0]).toEqual([fix(5), fix(25)]);
    stop();
  });
});
