import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  native: true,
  packs: null as unknown as import('svelte/store').Writable<Record<string, unknown>>,
  download: vi.fn(async (_id: string) => {}),
  fetch: vi.fn(async (_lat: number, _lon: number, _alt: number) => null as unknown),
  health: vi.fn(async () => ({ notifications: true, batteryUnrestricted: false, powerSave: false })),
  settings: vi.fn(async () => {}),
  allow: vi.fn(async () => {}),
  battery: vi.fn(async () => ({ level: 22, charging: false })),
  permissions: vi.fn(async () => ({ location: 'denied', coarseLocation: 'granted' }))
}));
vi.mock('$lib/native/flag', () => ({
  get NATIVE() {
    return h.native;
  }
}));
vi.mock('$lib/map/region-packs', async () => {
  const { writable } = await import('svelte/store');
  h.packs = writable({});
  return {
    regionPacks: h.packs,
    downloadRegionPack: h.download,
    manifest: () => ({ regions: [{ id: 'cape-town', bytes: 48_000_000 }] })
  };
});
vi.mock('$lib/map/forecast', async (original) => ({
  ...(await original<typeof import('$lib/map/forecast')>()),
  fetchForecast: h.fetch
}));
vi.mock('$lib/native/track-health', () => ({ trackHealth: h.health, openAppSettings: h.settings, askNotifications: h.allow }));
vi.mock('$lib/native/track-recorder-plugin', () => ({ TrackRecorder: { battery: h.battery } }));
vi.mock('@capacitor/geolocation', () => ({ Geolocation: { checkPermissions: h.permissions } }));

import ReadyCheck from './ReadyCheck.svelte';
import { forecastKey, routeForecast } from '$lib/map/forecast';

const coords = { lat: -33.96, lon: 18.41 };
const line: [number, number, number][] = [[18.4, -33.95, 100], [18.41, -33.96, 640]];
const texts = () => screen.queryAllByRole('listitem').map((li) => li.querySelector('.text')!.textContent!.replace(/\s+/g, ' ').trim());

beforeEach(() => {
  localStorage.clear();
  h.packs.set({ 'cape-town': { status: 'absent', progress: 0 } });
  vi.clearAllMocks();
  h.native = true;
});

describe('ReadyCheck', () => {
  it('in the app, lists each line with a fix button on the ones that can be put right', async () => {
    render(ReadyCheck, { coords, line });
    await screen.findByText('Battery 22%: charge before you go');
    await screen.findByText('Location is approximate');
    await screen.findByText('Set battery use to Unrestricted');
    expect(texts()).toEqual([
      'Map not downloaded (48 MB)', 'Route and write-up saved', 'No forecast saved', 'Location is approximate',
      'Set battery use to Unrestricted', 'Battery 22%: charge before you go'
    ]);
    await fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(h.download).toHaveBeenCalledWith('cape-town');
    await fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Open battery settings' }));
    await waitFor(() => expect(h.settings).toHaveBeenCalledTimes(2));
    expect(screen.getAllByRole('button')).toHaveLength(4);
  });

  it('a line with no heights gets no forecast line', async () => {
    render(ReadyCheck, { coords, line: [] });
    await screen.findByText('Battery 22%: charge before you go');
    expect(texts().join()).not.toContain('forecast');
  });

  it("Update asks for the forecast at the line's top, and the line then gives its age", async () => {
    h.fetch.mockImplementationOnce(async (lat, lon, alt) => {
      const key = forecastKey(lat, lon, alt);
      const f = { key, fetchedAt: Date.now() - 2 * 3600_000, altitudeM: alt, hours: [], days: [] };
      localStorage.setItem(`kaapspoor.forecast.${key}`, JSON.stringify(f));
      return f;
    });
    render(ReadyCheck, { coords, line });
    await fireEvent.click(screen.getByRole('button', { name: 'Update' }));
    expect(h.fetch).toHaveBeenCalledWith(-33.96, 18.41, 640);
    await screen.findByText('Forecast saved, from 2 h ago');
  });

  it("gives the new age when a forecast for the line's top is saved by something else", async () => {
    render(ReadyCheck, { coords, line });
    await screen.findByText('No forecast saved');
    vi.stubEnv('VITE_API_BASE_URL', 'http://srv');
    const body = { fetchedAt: new Date(Date.now() - 3 * 3600_000).toISOString(), hours: [], days: [] };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body))));
    const stop = routeForecast(-33.96, 18.41, 640).subscribe(() => {});
    await screen.findByText('Forecast saved, from 3 h ago');
    stop();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('a phone that cannot be asked leaves those lines out', async () => {
    h.health.mockRejectedValueOnce(new Error('no'));
    h.battery.mockRejectedValueOnce(new Error('no'));
    h.permissions.mockRejectedValueOnce({ code: 'OS-PLUG-GLOC-0007' });
    render(ReadyCheck, { coords, line });
    await screen.findByText('Location is switched off');
    await waitFor(() => expect(texts()).toHaveLength(4));
  });

  it("Allow asks for notifications, and opens the settings when Android will not ask again", async () => {
    const off = { notifications: false, batteryUnrestricted: true, powerSave: false };
    h.health.mockResolvedValueOnce(off).mockResolvedValueOnce(off).mockResolvedValueOnce(off);
    render(ReadyCheck, { coords, line });
    await fireEvent.click(await screen.findByRole('button', { name: 'Allow' }));
    await waitFor(() => expect(h.settings).toHaveBeenCalledOnce());
    expect(h.allow).toHaveBeenCalledOnce();
  });

  it.each(['prompt', 'prompt-with-rationale'])('location never answered (%s) is not called refused', async (state) => {
    h.permissions.mockResolvedValueOnce({ location: state, coarseLocation: state });
    render(ReadyCheck, { coords, line });
    await screen.findByText('Start hike will ask for location');
    expect(screen.queryByText('Location is not allowed')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull();
  });

  it('on the web, the map line only until location is known', () => {
    h.native = false;
    render(ReadyCheck, { coords, line });
    expect(texts()).toEqual(['Map needs a connection on the website']);
    expect(screen.queryByRole('button')).toBeNull();
    expect(h.health).not.toHaveBeenCalled();
  });
});
