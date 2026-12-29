import { render, screen } from '@testing-library/svelte';
import { tick } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hike } from '../data/types';
import type { Point3 } from '../map/profile';

const h = vi.hoisted(() => ({
  track: null as unknown as import('svelte/store').Writable<{ recording: boolean; points: unknown[]; problem: null }>,
  live: null as unknown as import('svelte/store').Writable<{ on: boolean; fix: unknown; problem: null }>,
  plan: null as unknown
}));
vi.mock('../track/recorder', async () => ({ trackState: (h.track = (await import('svelte/store')).writable({ recording: true, points: [], problem: null })) }));
vi.mock('../position/live', async () => ({ livePosition: (h.live = (await import('svelte/store')).writable({ on: false, fix: null, problem: null })) }));
vi.mock('../hike/session.svelte', async () => ({ hikeSession: (await import('svelte/store')).readable(null) }));
vi.mock('../hike/recording', () => ({ FIRST_FIX_MS: 60_000 }));
vi.mock('../hike/summary-view', () => ({ routePlan: async () => h.plan }));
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
    expect(said()).toEqual(['300 m', 'Elevation 603 m', '1 h 05']);
  });
});
