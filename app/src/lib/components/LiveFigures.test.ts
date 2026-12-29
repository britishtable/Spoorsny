import { render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hike } from '../data/types';
import { formatDistance, type Point3 } from '../map/profile';

const h = vi.hoisted(() => ({
  track: null as unknown as import('svelte/store').Writable<{ recording: boolean; points: unknown[]; problem: null }>,
  live: null as unknown as import('svelte/store').Writable<{ on: boolean; fix: unknown; problem: string | null }>,
  plan: null as unknown,
  saved: null as unknown
}));
vi.mock('../track/recorder', async () => ({ trackState: (h.track = (await import('svelte/store')).writable({ recording: true, points: [], problem: null })) }));
vi.mock('../position/live', async () => ({ livePosition: (h.live = (await import('svelte/store')).writable({ on: false, fix: null as unknown, problem: null as string | null })) }));
vi.mock('../hike/session.svelte', async () => ({ hikeSession: (await import('svelte/store')).readable(null), savedPlan: () => h.saved }));
vi.mock('../hike/recording', () => ({ FIRST_FIX_MS: 60_000 }));
vi.mock('../hike/summary-view', () => ({ routePlan: async () => h.plan }));
import { trackDistanceM, trackSummary } from '../track/track';
import LiveFigures from './LiveFigures.svelte';

const START = Date.now() - 65 * 60_000;
const hike = { id: 'h1', routeId: 'r1', startedAt: new Date(START).toISOString() } as Hike;
/** North from the start, a point every 100 m or so, one a minute. */
const point = (i: number, over = {}) => ({ lon: 18.4, lat: -34 + i * 0.0009, at: START + i * 60_000, accuracy: 6, ...over });
const coords = Array.from({ length: 41 }, (_, i): Point3 => [18.4, -34 + i * 0.0009, 300 + i * 10]);
const said = () => [...screen.getByRole('group', { name: 'This hike so far' }).querySelectorAll('span')].map((s) => s.textContent);
const show = async () => {
  render(LiveFigures, { hike });
  await new Promise((r) => setTimeout(r));
  await tick();
};

beforeEach(() => {
  h.track.set({ recording: true, points: [], problem: null });
  h.live.set({ on: false, fix: null, problem: null });
  h.plan = { source: 'route', shape: 'one-way', coords };
  h.saved = null;
});

describe('LiveFigures', () => {
  it("says the whole recording's distance, both ends of it in, the line's height and the time", async () => {
    h.track.set({ recording: true, points: Array.from({ length: 21 }, (_, i) => point(i)), problem: null });
    await show();
    expect(said()).toEqual(['2.0 km of 4.0 km', 'Elevation 500 m', '1 h 05']);
    h.track.set({ recording: true, points: Array.from({ length: 41 }, (_, i) => point(i)), problem: null });
    await tick();
    expect(said()).toEqual(['4.0 km of 4.0 km', 'Elevation 700 m', '1 h 05']);
  });
  it('says the distance the record button and the finished hike say, the wander of a rest left out', async () => {
    h.plan = null;
    // A kilometre north, then half an hour's rest with fixes up to 8 m to one side or the other.
    const points = [
      ...Array.from({ length: 101 }, (_, i) => ({ lon: 18.4, lat: -34 + i * 0.00009, at: START + i * 8000, accuracy: 6 })),
      ...Array.from({ length: 180 }, (_, i) => ({ lon: 18.4 + (i % 2 ? 0.00008 : -0.00008), lat: -34 + 0.009, at: START + 810_000 + i * 10_000, accuracy: 8 }))
    ];
    h.track.set({ recording: true, points, problem: null });
    await show();
    expect(said()[0]).toBe(trackSummary(points).split(' · ')[0]);
    expect(said()[0]).not.toBe(formatDistance(trackDistanceM(points)));
  });
  it('paused, says no height once the last place it knows is minutes old, and says it again with a new fix', async () => {
    const points = Array.from({ length: 21 }, (_, i) => point(i));
    // At rest while recording there is no new point, and the hiker is still there.
    h.track.set({ recording: true, points, problem: null });
    await show();
    expect(said()).toEqual(['2.0 km of 4.0 km', 'Elevation 500 m', '1 h 05']);
    h.track.set({ recording: false, points, problem: null });
    await tick();
    expect(said()).toEqual(['2.0 km of 4.0 km', '1 h 05']);
    h.live.set({ on: true, fix: { lon: 18.4, lat: -34 + 30 * 0.0009, at: Date.now(), accuracy: 6 }, problem: null });
    await tick();
    expect(said()).toEqual(['2.0 km of 4.0 km', 'Elevation 600 m', '1 h 05']);
  });
  it("with Don't record, says the time, and how high only while a position comes in", async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    try {
      h.track.set({ recording: false, points: [], problem: null });
      await show();
      expect(said()).toEqual(['1 h 05']);
      const fix = { lon: 18.4, lat: -34 + 10 * 0.0009, at: Date.now(), accuracy: 6 };
      h.live.set({ on: true, fix, problem: null });
      await tick();
      expect(said()).toEqual(['Elevation 400 m', '1 h 05']);
      // No signal: the last place is not where the hiker is any more.
      h.live.set({ on: true, fix, problem: 'unavailable' });
      vi.advanceTimersByTime(180_000);
      await tick();
      expect(said()).toEqual(['1 h 08']);
      h.live.set({ on: false, fix: null, problem: null });
      await tick();
      expect(said()).toEqual(['1 h 08']);
    } finally {
      vi.useRealTimers();
    }
  });
  it("after a restart, measures against the way the hiker chose, not the route's own", async () => {
    h.plan = { source: 'route', shape: 'out-and-back', coords };
    h.saved = { source: 'route', shape: 'one-way', coords };
    await show();
    expect(said()[0]).toBe('0 m of 4.0 km');
  });
  it('on a free walk, says how far without a whole', async () => {
    h.plan = null;
    h.saved = { source: 'free', shape: null, coords: [] };
    h.track.set({ recording: true, points: Array.from({ length: 21 }, (_, i) => point(i)), problem: null });
    await show();
    expect(said()).toEqual(['2.0 km', '1 h 05']);
  });
  it("following a track, takes its length but the phone's height, as the track's own is a phone's of another day", async () => {
    h.saved = { source: 'track', shape: 'one-way', coords };
    h.track.set({ recording: true, points: Array.from({ length: 21 }, (_, i) => point(i, { alt: 831 })), problem: null });
    await show();
    expect(said()).toEqual(['2.0 km of 4.0 km', 'Elevation 800 m', '1 h 05']);
  });
  it('counts the line twice where the walk is there and back', async () => {
    h.plan = { source: 'route', shape: 'out-and-back', coords };
    await show();
    expect(said()[0]).toBe('0 m of 8.0 km');
  });
  it("leaves out what was recorded before the hike, and says no distance when nothing records it", async () => {
    h.track.set({ recording: false, points: [point(-500), point(-480)], problem: null });
    await show();
    expect(said()).toEqual(['1 h 05']);
  });
  it('off the line, or with no line, says the height the phone agrees on', async () => {
    h.plan = null;
    h.track.set({ recording: true, points: [630, 2900, 629, 631].map((alt, i) => point(i, { alt })), problem: null });
    await show();
    expect(said()).toEqual(['300 m', 'Elevation 600 m', '1 h 05']);
  });
});
