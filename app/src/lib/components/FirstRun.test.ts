import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

const h = vi.hoisted(() => ({
  regions: [
    { id: 'cape-town', bytes: 61_200_000, version: 'v3', files: [] },
    { id: 'cape-winelands', bytes: 45_738_611, version: 'v2', files: [] }
  ],
  available: true,
  download: vi.fn(async () => {}),
  finish: vi.fn(),
  start: vi.fn(() => Symbol('live')),
  stop: vi.fn(),
  stores: {} as {
    on: import('svelte/store').Writable<boolean>;
    packs: import('svelte/store').Writable<Record<string, unknown>>;
    live: import('svelte/store').Writable<{ on: boolean; fix: unknown; problem: string | null }>;
  }
}));


vi.mock('$lib/map/region-packs', async () => {
  const { writable } = await import('svelte/store');
  h.stores.on = writable(true);
  h.stores.packs = writable({});
  return {
    regionPacksAvailable: () => h.available,
    regionPacksOn: h.stores.on,
    regionPacks: h.stores.packs,
    offeredRegions: writable(h.regions),
    manifest: () => ({ regions: h.regions }),
    downloadRegionPack: h.download
  };
});
vi.mock('$lib/position/live', async () => {
  const { writable } = await import('svelte/store');
  h.stores.live = writable({ on: false, fix: null, problem: null });
  return { startLive: h.start, stopLive: h.stop, livePosition: h.stores.live };
});
vi.mock('$lib/first-run', async (orig) => ({
  ...(await orig<typeof import('$lib/first-run')>()),
  finishFirstRun: h.finish
}));

import FirstRun from './FirstRun.svelte';
import { currentRegion, regionById } from '$lib/map/region';

type Via = 'wifi' | 'cellular' | 'none' | 'unknown';
function show(via: Via = 'wifi', whenOnline = vi.fn()) {
  const onclose = vi.fn();
  render(FirstRun, { onclose, connection: async () => via, whenOnline });
  return { onclose, whenOnline };
}
const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const next = () => fireEvent.click(screen.getByRole('button', { name: 'Next' }));

beforeEach(() => {
  h.available = true;
  h.stores.on.set(true);
  h.stores.packs.set({});
  // An answer ends any prompt an earlier test left waiting, so its stop is not counted here.
  h.stores.live.set({ on: true, fix: null, problem: 'denied' });
  h.stores.live.set({ on: false, fix: null, problem: null });
  h.download.mockClear();
  h.finish.mockClear();
  h.start.mockClear();
  h.stop.mockClear();
  currentRegion.set(regionById('cape-town'));
});

describe('FirstRun', () => {
  it('speaks for the whole country, not one province: the app covers far more than the Western Cape', () => {
    show();
    const first = text(screen.getAllByRole('listitem')[0]);
    expect(first).toBe("Local. South Africa's mountains, area by area.");
    expect(text(screen.getByRole('dialog'))).not.toContain('Western Cape');
  });

  it('is a dialog that steps through three screens', async () => {
    show();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(text(screen.getByRole('heading'))).toBe('Spoorsny: local, sourced write-ups, and safety first.');
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    await next();
    expect(text(screen.getByRole('heading'))).toBe('Pick your area');
    await next();
    expect(text(screen.getByText(/Your position shows/))).toBe(
      'Your position shows where you are on the trail. It stays on your phone unless you share a hike.'
    );
    expect(screen.getByRole('button', { name: 'Allow location' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Not now' })).toBeTruthy();
  });

  it.each([0, 1, 2])('Skip on screen %i finishes first run', async (n) => {
    const { onclose } = show();
    for (let i = 0; i < n; i++) await next();
    await fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(h.finish).toHaveBeenCalledTimes(1);
    expect(onclose).toHaveBeenCalledTimes(1);
  });

  it('picking an area puts it on the map', async () => {
    show();
    await next();
    await fireEvent.click(screen.getByRole('button', { name: 'Cape Winelands' }));
    expect(get(currentRegion).id).toBe('cape-winelands');
    expect(screen.getByRole('button', { name: 'Cape Winelands' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('in the app, shows the map size from the manifest before anything downloads', async () => {
    show();
    await next();
    expect(screen.getByRole('button', { name: 'Download its map (61 MB)' })).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Cape Winelands' }));
    expect(screen.getByRole('button', { name: 'Download its map (46 MB)' })).toBeTruthy();
    expect(h.download).not.toHaveBeenCalled();
  });

  it('downloads the picked area on the tap', async () => {
    show('wifi');
    await next();
    await fireEvent.click(screen.getByRole('button', { name: 'Cape Winelands' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Download its map (46 MB)' }));
    await waitFor(() => expect(h.download).toHaveBeenCalledWith('cape-winelands'));
  });

  it('with no signal, says the map will download when there is a connection, and Skip still works', async () => {
    const { onclose, whenOnline } = show('none');
    await next();
    await fireEvent.click(screen.getByRole('button', { name: 'Download its map (61 MB)' }));
    expect(text(await screen.findByRole('status'))).toBe("No signal. The map will download when there's a connection.");
    expect(h.download).not.toHaveBeenCalled();
    expect(whenOnline).toHaveBeenCalledTimes(1);
    // The connection comes back later, after first run is long gone.
    await fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(h.finish).toHaveBeenCalledTimes(1);
    expect(onclose).toHaveBeenCalledTimes(1);
    whenOnline.mock.calls[0][0]();
    expect(h.download).toHaveBeenCalledWith('cape-town');
  });

  it('a failed download keeps its error and offers Try again, which downloads again', async () => {
    show('wifi');
    await next();
    await fireEvent.click(screen.getByRole('button', { name: 'Download its map (61 MB)' }));
    await waitFor(() => expect(h.download).toHaveBeenCalledTimes(1));
    h.stores.packs.set({ 'cape-town': { status: 'error', error: 'network down', progress: 0 } });
    expect(text(await screen.findByText(/Download failed/))).toBe('Download failed: network down');
    await fireEvent.click(screen.getByRole('button', { name: 'Try again (61 MB)' }));
    await waitFor(() => expect(h.download).toHaveBeenCalledTimes(2));
    expect(h.download).toHaveBeenLastCalledWith('cape-town');
  });

  it('on the web, screen 2 is only the areas: no download line', async () => {
    h.available = false;
    h.stores.on.set(false);
    show();
    await next();
    expect(text(screen.getByRole('heading'))).toBe('Pick your area');
    expect(screen.getByRole('button', { name: 'Cape Town' })).toBeTruthy();
    expect(screen.queryByText(/Download/)).toBeNull();
    expect(screen.queryByText(/MB/)).toBeNull();
  });

  it('asks for location only on the tap of Allow location', async () => {
    const { onclose } = show();
    await next();
    await next();
    expect(h.start).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('button', { name: 'Allow location' }));
    expect(h.start).toHaveBeenCalledTimes(1);
    expect(h.finish).toHaveBeenCalledTimes(1);
    expect(onclose).toHaveBeenCalledTimes(1);
  });

  it('a refused prompt still finishes first run', async () => {
    const { onclose } = show();
    await next();
    await next();
    await fireEvent.click(screen.getByRole('button', { name: 'Allow location' }));
    h.stores.live.set({ on: true, fix: null, problem: 'denied' });
    expect(h.finish).toHaveBeenCalledTimes(1);
    expect(onclose).toHaveBeenCalledTimes(1);
    expect(h.stop).toHaveBeenCalledTimes(1);
  });

  it('Not now finishes without asking', async () => {
    const { onclose } = show();
    await next();
    await next();
    await fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(h.start).not.toHaveBeenCalled();
    expect(h.finish).toHaveBeenCalledTimes(1);
    expect(onclose).toHaveBeenCalledTimes(1);
  });
});
