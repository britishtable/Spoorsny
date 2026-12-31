import { describe, expect, it, vi, beforeEach } from 'vitest';

const f = vi.hoisted(() => ({ beginHike: vi.fn() }));
vi.mock('./session.svelte', () => ({ beginHike: f.beginHike }));
vi.mock('../position/live', async () => {
  const { writable } = await import('svelte/store');
  return { livePosition: writable({ on: true, fix: { lon: 18.42, lat: -33.98, accuracy: 5, at: 0 }, problem: null }) };
});

import { get } from 'svelte/store';
import { ActiveHikeError } from '../journal/store';
import { currentRegion, regionById } from '../map/region';
import { FREE_WALK_LABEL, startFreeWalk } from './free-walk';
import { TrackNotReadError } from '../track/recorder';
import { UnsavedTrackError } from './unsaved-track';
import { NotMovedError } from '../library/move-stores';

const bench = { name: 'Bench', kind: 'viewpoint', lon: 18.421, lat: -33.981, text: '', sources: [] };

beforeEach(() => {
  // Braced: a function returned from beforeEach is called as its teardown.
  f.beginHike.mockReset().mockResolvedValue('hike-1');
});

describe('startFreeWalk', () => {
  it("begins a recorded hike with no line, carrying the region's own landmarks", async () => {
    const read = vi.fn().mockResolvedValue([bench]);
    expect(await startFreeWalk(read)).toEqual({ hikeId: 'hike-1' });
    const [plan, opts] = f.beginHike.mock.calls[0];
    expect(plan).toMatchObject({ source: 'free', label: FREE_WALK_LABEL, shape: null, coords: [], regionId: read.mock.calls[0][0] });
    expect(opts).toMatchObject({ routeId: null, record: true });
    expect(opts.candidates.map((c: { name: string; own: boolean }) => [c.name, c.own])).toEqual([['Bench', true]]);
  });

  it("puts the map on the walk's region, whose landmarks it carries", async () => {
    currentRegion.set(regionById('hex-river'));
    const read = vi.fn().mockResolvedValue([]);
    await startFreeWalk(read);
    expect(get(currentRegion).id).toBe(read.mock.calls[0][0]);
    expect(get(currentRegion).id).not.toBe('hex-river');
  });

  it('starts without landmarks when they cannot be read', async () => {
    expect(await startFreeWalk(() => Promise.reject(new Error('offline')))).toEqual({ hikeId: 'hike-1' });
    expect(f.beginHike.mock.calls[0][1].candidates).toEqual([]);
  });

  it("asks for the hiker's own track to be saved or cleared first", async () => {
    f.beginHike.mockRejectedValue(new UnsavedTrackError());
    expect(await startFreeWalk(async () => [])).toEqual({ unsaved: true });
  });

  it('says so when the recorder cannot be read', async () => {
    f.beginHike.mockRejectedValue(new TrackNotReadError());
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    expect(await startFreeWalk(async () => [])).toEqual({
      error: "Spoorsny couldn't read its recorder, so nothing has started. Close the app and open it again."
    });
  });

  it('says where to finish the update when that is why it cannot start', async () => {
    f.beginHike.mockRejectedValue(new NotMovedError());
    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    expect(await startFreeWalk(async () => [])).toEqual({ error: 'The update could not be finished, so this cannot be saved yet. Open Hikes and choose Try again.' });
  });

  it('says so when a hike is already open', async () => {
    f.beginHike.mockImplementation(async () => {
      throw new ActiveHikeError();
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await startFreeWalk(async () => [])).toEqual({ error: "You're already on a hike." });
  });
});
