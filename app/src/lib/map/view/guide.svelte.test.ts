import { flushSync } from 'svelte';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { guidance } from '$lib/map/guidance';
import type { Point3 } from '$lib/map/profile';
import { currentRegion, regionById } from '$lib/map/region';
import { UnsavedTrackError } from '$lib/hike/unsaved-track';
import { NotMovedError } from '$lib/library/move-stores';
import { TrackNotReadError } from '$lib/track/recorder';
import { guideOn, type GuideData } from './guide.svelte';
import type { MapHost } from './host';

const h = vi.hoisted(() => ({ begin: vi.fn(), empty: vi.fn(), goto: vi.fn(), candidates: vi.fn(), tracks: [] as unknown[],
  live: null as unknown as import('svelte/store').Writable<unknown>, recording: null as unknown as import('svelte/store').Writable<unknown> }));
vi.mock('$app/navigation', () => ({ goto: h.goto }));
vi.mock('$app/paths', () => ({ base: '' }));
vi.mock('$lib/hike/session.svelte', () => ({ beginHike: h.begin, hikeSession: { subscribe: (run: (s: null) => void) => { run(null); return () => {}; } } }));
vi.mock('$lib/hike/unsaved-track', async (original) => ({ ...(await original<object>()), emptyRecorder: h.empty }));
vi.mock('$lib/hike/notables', () => ({ hikeCandidates: h.candidates, archiveTileFetch: () => async () => null }));
vi.mock('$lib/position/live', async (original) => {
  const { writable } = await import('svelte/store');
  h.live = writable({ on: true, fix: null, problem: null });
  return { ...(await original<object>()), livePosition: h.live };
});
vi.mock('$lib/track/recorder', async (original) => {
  const { writable } = await import('svelte/store');
  h.recording = writable({ recording: false, points: [], problem: null });
  return { ...(await original<object>()), trackState: h.recording };
});
vi.mock('$lib/tracks/store', async (original) => {
  const { writable } = await import('svelte/store');
  return { ...(await original<object>()), savedTracks: writable(h.tracks), tracksLoaded: writable(true) };
});

const day: Point3[] = [[18.41, -33.98, 100], [18.42, -33.98, 300], [18.43, -33.98, 500]];
h.tracks.push({ id: 't1', name: 'Sunday walk', segments: [[[18.41, -33.97, 10], [18.42, -33.97, 20]], [[18.43, -33.97, 30], [18.44, -33.97, 40]]] });

const data: GuideData = {
  trip: { features: [{ properties: { id: 'd2' }, geometry: { coordinates: day } }] },
  trailNetwork: null
};
const own = [{ name: 'Hut', kind: 'hut', lon: 18.42, lat: -33.98 }];

let stop = () => {};
function start() {
  let guide!: ReturnType<typeof guideOn>;
  stop = $effect.root(() => { guide = guideOn({ map: undefined, loaded: false } as unknown as MapHost, data); });
  flushSync();
  return guide;
}

beforeEach(() => {
  guidance.set(null);
  h.begin.mockReset().mockResolvedValue('hike-1');
  h.empty.mockReset().mockResolvedValue(undefined);
  h.goto.mockReset();
  h.candidates.mockReset().mockResolvedValue(['found']);
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ landmarks: own }))));
});
afterEach(() => { stop(); vi.unstubAllGlobals(); });

describe('guidance and hiking mode', () => {
  it('following a day or a track sets guidance and starts no hike', () => {
    const guide = start();
    guide.followDay('d2', 'Day 2');
    expect(get(guidance)).toEqual({ kind: 'day', id: 'd2', label: 'Day 2' });
    guide.followTrack(h.tracks[0] as never, true);
    expect(get(guidance)).toEqual({ kind: 'track', id: 't1', label: 'Sunday walk', reverse: true });
    expect(h.begin).not.toHaveBeenCalled();
  });

  it('allows time for a followed day until the pace of the walk is known, then says when they arrive at it', () => {
    const now = Date.UTC(2026, 11, 10, 7);
    vi.useFakeTimers({ toFake: ['Date'], now });
    try {
      const guide = start();
      guide.followDay('d2', 'Day 2');
      h.live.set({ on: true, fix: { lon: 18.41, lat: -33.98, accuracy: 5, at: now }, problem: null });
      flushSync();
      expect(guide.info!.detail).toMatch(/^allow 1 h 5\d · sunset/);
      // 3 km in the last 30 minutes on the flat, where 63 are allowed.
      h.recording.set({ recording: true, problem: null, points: Array.from({ length: 31 }, (_, i) =>
        ({ lon: 18.3 + (i * 100) / 92_300, lat: -33.98, at: now - (30 - i) * 60_000 + 11_000, accuracy: 5 })) });
      vi.setSystemTime(now + 12_000);
      h.live.set({ on: true, fix: { lon: 18.41, lat: -33.98, accuracy: 5, at: now + 12_000 }, problem: null });
      flushSync();
      expect(guide.info!.detail).toMatch(/^~5\d min left · arrive \d\d:5\d · sunset/);
    } finally {
      vi.useRealTimers();
      h.live.set({ on: true, fix: null, problem: null });
      h.recording.set({ recording: false, points: [], problem: null });
    }
  });

  it('offers no hiking mode for Navigate here', () => {
    const guide = start();
    guide.navigateTo('Peak', 18.4, -33.9);
    flushSync();
    expect(guide.info?.hike).toBeUndefined();
  });

  it('begins a hike from a followed day, which records, and clears the guidance', async () => {
    const guide = start();
    guide.followDay('d2', 'Day 2');
    flushSync();
    expect(await guide.info!.hike!()).toBeNull();
    const [plan, opts] = h.begin.mock.calls[0];
    expect(plan).toEqual({ source: 'day', routeIds: [], label: 'Day 2', shape: 'one-way', coords: day, regionId: 'cape-town' });
    expect(opts).toEqual({ routeId: null, record: true, candidates: ['found'] });
    expect(h.candidates.mock.calls[0].slice(2)).toEqual([own, []]);
    expect(get(guidance)).toBeNull();
    expect(h.goto).toHaveBeenCalledWith('/?hike=hike-1');
  });

  it("asks about a track of the hiker's own on the recorder before the map is read, and keeps guiding", async () => {
    h.empty.mockRejectedValue(new UnsavedTrackError());
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const guide = start();
    guide.followTrack(h.tracks[0] as never);
    flushSync();
    expect(await guide.info!.hike!()).toEqual({ unsaved: true });
    expect(h.candidates).not.toHaveBeenCalled();
    expect(h.begin).not.toHaveBeenCalled();
    expect(get(guidance)).not.toBeNull();
    expect(logged).not.toHaveBeenCalled();
    // One recorded while the map was being read is asked about too.
    h.empty.mockResolvedValue(undefined);
    h.begin.mockRejectedValueOnce(new UnsavedTrackError());
    expect(await guide.info!.hike!()).toEqual({ unsaved: true });
    expect(get(guidance)).not.toBeNull();
  });

  it('says so when the recorder cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const why = new TrackNotReadError();
    h.empty.mockRejectedValue(why);
    const guide = start();
    guide.followDay('d2', 'Day 2');
    flushSync();
    expect(await guide.info!.hike!()).toBe(why.message);
    expect(h.begin).not.toHaveBeenCalled();
  });

  it('begins a hike from a reversed track with the reversed line', async () => {
    const guide = start();
    guide.followTrack(h.tracks[0] as never, true);
    flushSync();
    await guide.info!.hike!();
    const [plan] = h.begin.mock.calls[0];
    expect(plan.source).toBe('track');
    expect(plan.label).toBe('Sunday walk');
    expect(plan.shape).toBe('one-way');
    expect(plan.coords.map((c: Point3) => c[0])).toEqual([18.44, 18.43, 18.42, 18.41]);
  });

  it('goes on with its own landmarks when the map cannot be read', async () => {
    h.candidates.mockRejectedValueOnce(new Error('no tiles')).mockResolvedValueOnce(['own only']);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const guide = start();
    guide.followDay('d2', 'Day 2');
    flushSync();
    await guide.info!.hike!();
    expect(h.begin.mock.calls[0][1].candidates).toEqual(['own only']);
    expect(await (h.candidates.mock.calls[1][1] as () => Promise<unknown>)()).toBeNull();
  });

  it('starts nothing if guiding was stopped while the map was being read', async () => {
    const guide = start();
    guide.followDay('d2', 'Day 2');
    flushSync();
    const hike = guide.info!.hike!;
    const going = hike();
    guidance.set(null);
    await going;
    expect(h.begin).not.toHaveBeenCalled();
  });

  it('starts the new line when the guidance changed during an earlier start', async () => {
    const guide = start();
    guide.followDay('d2', 'Day 2');
    flushSync();
    const first = guide.info!.hike!();
    guide.followTrack(h.tracks[0] as never);
    flushSync();
    const second = guide.info!.hike!();
    await Promise.all([first, second]);
    expect(h.begin).toHaveBeenCalledTimes(1);
    expect(h.begin.mock.calls[0][0].source).toBe('track');
  });

  it('files a line outside every region under the current one', async () => {
    currentRegion.set(regionById('overberg'));
    h.tracks.push({ id: 'far', name: 'Far', segments: [[[28, -26], [28.01, -26]]] });
    const guide = start();
    guide.followTrack(h.tracks.at(-1) as never);
    flushSync();
    await guide.info!.hike!();
    expect(h.begin.mock.calls[0][0].regionId).toBe('overberg');
    currentRegion.set(regionById('cape-town'));
  });

  it('does not call a failed navigation a failed start', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    h.goto.mockRejectedValue(new Error('nav'));
    const guide = start();
    guide.followDay('d2', 'Day 2');
    flushSync();
    expect(await guide.info!.hike!()).toBeNull();
    expect(logged).toHaveBeenCalled();
  });

  it('logs why a start failed', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const why = new Error('full');
    h.begin.mockRejectedValue(why);
    const guide = start();
    guide.followDay('d2', 'Day 2');
    flushSync();
    expect(await guide.info!.hike!()).toBe("Couldn't start the hike on this device.");
    expect(logged).toHaveBeenCalledWith(expect.any(String), why);
  });

  it('says where to finish the update when that is why the hike cannot start', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    h.begin.mockRejectedValue(new NotMovedError());
    const guide = start();
    guide.followDay('d2', 'Day 2');
    flushSync();
    expect(await guide.info!.hike!()).toBe('The update could not be finished, so this cannot be saved yet. Open Hikes and choose Try again.');
  });

  it('says why when the hike cannot start, and keeps guiding', async () => {
    const { ActiveHikeError } = await import('$lib/journal/store');
    h.begin.mockRejectedValue(new ActiveHikeError());
    const guide = start();
    guide.followDay('d2', 'Day 2');
    flushSync();
    expect(await guide.info!.hike!()).toBe("You're already on a hike.");
    expect(get(guidance)).not.toBeNull();
    expect(h.goto).not.toHaveBeenCalled();
  });
});
