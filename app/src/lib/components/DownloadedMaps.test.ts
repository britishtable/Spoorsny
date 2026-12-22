import { render, screen, fireEvent, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  s: {} as Record<string, import('svelte/store').Writable<never>>,
  downloadPack: vi.fn(async () => {}),
  deletePack: vi.fn(async () => {}),
  packsAvailable: true
}));
vi.mock('$lib/map/region-packs', async () => {
  const { writable } = await import('svelte/store');
  h.s.packs = writable({}) as never;
  h.s.on = writable(true) as never;
  h.s.used = writable(0) as never;
  return {
    regionPacks: h.s.packs,
    regionPacksOn: h.s.on,
    usedBytes: h.s.used,
    offeredRegions: writable([
        { id: 'cape-town', bytes: 10_718_452, version: 'a', files: [] },
        { id: 'hex-river', bytes: 56_901_465, version: 'b', files: [] }
      ]),
    downloadRegionPack: vi.fn(),
    deleteRegionPack: vi.fn()
  };
});
vi.mock('$lib/map/packs', async () => {
  const { writable } = await import('svelte/store');
  h.s.sat = writable({}) as never;
  return { packs: h.s.sat, packsAvailable: () => h.packsAvailable, downloadPack: h.downloadPack, deletePack: h.deletePack };
});

import DownloadedMaps from './DownloadedMaps.svelte';
import { imagery } from '$lib/map/imagery';
import { get } from 'svelte/store';
import { downloadRegionPack } from '$lib/map/region-packs';
import { currentRegion, regionById } from '$lib/map/region';

const set = (k: string, v: unknown) => (h.s[k] as unknown as import('svelte/store').Writable<unknown>).set(v);

beforeEach(() => {
  set('on', true);
  set('packs', {});
  set('used', 0);
  set('sat', {});
  h.packsAvailable = true;
  h.downloadPack.mockClear();
  h.deletePack.mockClear();
  imagery.set('map');
  vi.mocked(downloadRegionPack).mockClear();
  currentRegion.set(regionById('cape-town'));
});

describe('DownloadedMaps', () => {
  it('lists every region the manifest offers, with its size', () => {
    set('packs', { 'cape-town': { status: 'absent', progress: 0 }, 'hex-river': { status: 'absent', progress: 0 } });
    render(DownloadedMaps, { connection: async () => 'wifi' as const });
    expect(screen.getByRole('heading', { name: 'Downloaded maps' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download (11 MB)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download (57 MB)' })).toBeTruthy();
  });

  it('lists a region that is on the phone but no longer offered, after the offered ones', () => {
    set('packs', {
      'cape-town': { status: 'absent', progress: 0 },
      cederberg: { status: 'ready', progress: 1, version: 'v1', bytes: 29_426_618 }
    });
    render(DownloadedMaps, { connection: async () => 'wifi' as const });
    const rows = [...document.querySelectorAll('[data-region]')].map((r) => r.getAttribute('data-region'));
    expect(rows).toEqual(['cape-town', 'hex-river', 'cederberg']);
    expect(screen.getByText(/no longer offered/)).toBeTruthy();
  });

  it('adds up what is on the phone, maps and satellite imagery', () => {
    set('used', 56_901_465);
    set('sat', { 'hex-river': { state: 'ready', progress: 1 } });
    render(DownloadedMaps);
    expect(screen.getByText('Using 117 MB on this phone')).toBeTruthy();
  });

  it("offers the satellite imagery under its region, and only there", async () => {
    render(DownloadedMaps);
    const rows = screen.getAllByRole('listitem');
    expect(within(rows[0]).queryByText('Satellite imagery')).toBeNull();
    const hex = within(rows[1]);
    expect(hex.getByText('Satellite imagery')).toBeTruthy();
    await fireEvent.click(hex.getByRole('button', { name: 'Download satellite imagery (60 MB)' }));
    expect(h.downloadPack).toHaveBeenCalledWith('hex-river');
  });

  it('deletes the satellite imagery, switching the map back from it first', async () => {
    set('sat', { 'hex-river': { state: 'ready', progress: 1 } });
    imagery.set('sat-offline');
    render(DownloadedMaps);
    await fireEvent.click(screen.getByRole('button', { name: 'Delete satellite imagery' }));
    expect(get(imagery)).toBe('map');
    expect(h.deletePack).toHaveBeenCalledWith('hex-river');
  });

  const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  const absent = { 'cape-town': { status: 'absent', progress: 0 }, 'hex-river': { status: 'absent', progress: 0 } };
  const primaries = () => [...document.querySelectorAll('.ks-btn-primary')].map((b) => norm(b.textContent));

  it('with no maps on the phone, says so and offers the open region, its size from the manifest', async () => {
    set('packs', absent);
    const { container } = render(DownloadedMaps, { connection: async () => 'wifi' as const });
    expect(norm(container.querySelector('.empty p')?.textContent)).toBe('No maps on this phone yet.');
    expect(primaries()).toEqual(['Download Cape Town (11 MB)']);
    await fireEvent.click(screen.getByRole('button', { name: 'Download Cape Town (11 MB)' }));
    await vi.waitFor(() => expect(downloadRegionPack).toHaveBeenCalledWith('cape-town'));
  });

  it('offers the region open on the map, not always Cape Town', () => {
    set('packs', absent);
    currentRegion.set(regionById('hex-river'));
    render(DownloadedMaps, { connection: async () => 'wifi' as const });
    expect(primaries()).toEqual(['Download Hex River (57 MB)']);
  });

  it('on mobile data, asks before the download, still in one sentence and one action', async () => {
    set('packs', absent);
    const { container } = render(DownloadedMaps, { connection: async () => 'cellular' as const });
    await fireEvent.click(screen.getByRole('button', { name: 'Download Cape Town (11 MB)' }));
    await vi.waitFor(() => expect(norm(container.querySelector('.empty p')?.textContent)).toBe('You are on mobile data. Download Cape Town (11 MB)?'));
    expect(downloadRegionPack).not.toHaveBeenCalled();
    expect(primaries()).toEqual(['Download']);
    await fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(downloadRegionPack).toHaveBeenCalledWith('cape-town');
  });

  it('with a map on the phone, there is no empty line', () => {
    set('packs', { 'cape-town': { status: 'ready', progress: 1, version: 'a', bytes: 10_718_452 } });
    set('used', 10_718_452);
    const { container } = render(DownloadedMaps);
    expect(container.querySelector('.empty')).toBeNull();
    expect(screen.getByText('Using 11 MB on this phone')).toBeTruthy();
  });

  it('is not there on the website', () => {
    set('on', false);
    const { container } = render(DownloadedMaps);
    expect(container.textContent?.trim()).toBe('');
  });
});
