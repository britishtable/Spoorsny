import { cleanup, render, screen, fireEvent, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ForecastPanel from './ForecastPanel.svelte';
import { currentRegion, regionById } from '$lib/map/region';
import { loadSavedForecast, regionForecastKey, updateForecast } from '$lib/map/forecast';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
// A saved forecast for Hex River, with today's date: a past day is rightly hidden as gone.
function save(ageMs: number, days: object[]) {
  const key = regionForecastKey(regionById('hex-river'));
  localStorage.setItem(`kaapspoor.forecast.${key}`, JSON.stringify({ key, fetchedAt: Date.now() - ageMs, altitudeM: 1700, hours: [], days }));
}
// The map's bar loads the region's saved forecast before the panel can be opened.
function open(regionId = 'hex-river', onclose = () => {}) {
  currentRegion.set(regionById(regionId));
  loadSavedForecast(regionId);
  render(ForecastPanel, { onclose });
  return screen.getByRole('dialog', { name: 'Forecast' });
}
function offline() {
  vi.stubEnv('VITE_API_BASE_URL', 'http://srv');
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
}

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('ForecastPanel', () => {
  it('shows the saved forecast with its age and credit, and updates it on a tap', async () => {
    save(5 * 3600_000, [{ date: today(), minC: 5, maxC: 14, rainMm: 6.4, maxWindKmh: 49 }]);
    vi.stubEnv('VITE_API_BASE_URL', 'http://srv');
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify({ fetchedAt: new Date().toISOString(), altitudeM: 1700, hours: [],
      days: [{ date: today(), minC: 6, maxC: 15, rainMm: 0, maxWindKmh: 20 }] })));
    vi.stubGlobal('fetch', fetchMock);
    const f = open();
    expect(within(f).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Day', 'Temp', 'Rain', 'Wind']);
    expect(within(f).getAllByRole('cell').map((c) => c.textContent)).toEqual(['5–14°', '6.4', '49']);
    expect(f.textContent).toContain('Rain in mm, wind in km/h');
    expect(f.textContent).toContain('Updated 5 h ago');
    expect(within(f).getByRole('link', { name: 'Weather data: MET Norway' }).getAttribute('href'))
      .toBe('https://creativecommons.org/licenses/by/4.0/');
    expect(f.textContent).toContain('converted and summarised');
    await fireEvent.click(within(f).getByRole('button', { name: 'Update forecast' }));
    expect(fetchMock).toHaveBeenCalled();
    expect(await within(f).findByText('6–15°')).toBeTruthy();
  });

  it('names the height the shown forecast was asked at, and never shows one asked at another height', () => {
    // Saved at 1,700 m before Cape Town moved to 1,000 m. The key holds the height, so that one is
    // not Cape Town's forecast now.
    const old = regionForecastKey({ ...regionById('cape-town'), forecastHeightM: 1700 });
    localStorage.setItem(`kaapspoor.forecast.${old}`, JSON.stringify({ key: old, fetchedAt: Date.now() - 3600_000, altitudeM: 1700, hours: [],
      days: [{ date: '2099-01-01', minC: 1, maxC: 2, rainMm: 0, maxWindKmh: 1 }] }));
    expect(regionForecastKey(regionById('cape-town'))).not.toBe(old);
    const f = open('cape-town');
    expect(f.textContent).toContain('Cape Town, at about 1,000 m');
    expect(within(f).queryByRole('table')).toBeNull();
  });

  it('says when an update fails, and keeps the saved forecast', async () => {
    save(3600_000, [{ date: '2020-01-01', minC: 1, maxC: 2, rainMm: 0, maxWindKmh: 1 },
      { date: today(), minC: 7, maxC: 19, rainMm: 0, maxWindKmh: 10 }]);
    offline();
    const f = open();
    expect(f.textContent).not.toContain('1–2°');
    await fireEvent.click(within(f).getByRole('button', { name: 'Update forecast' }));
    expect(await within(f).findByText('No signal: showing the saved one.')).toBeTruthy();
    expect(f.textContent).toContain('7–19°');
  });

  it('says so when nothing is saved, and offers an update; an old saved shape counts as nothing', () => {
    localStorage.setItem('kaapspoor.forecast.hex-river', JSON.stringify({ regionId: 'hex-river', fetchedAt: Date.now(), heightM: 1700,
      days: [{ date: today(), tmin: 5, tmax: 14, rainMm: 6.4, rainPct: 80, windKmh: 49, gustKmh: 81 }] }));
    const f = open();
    expect(within(f).queryByRole('table')).toBeNull();
    expect(within(f).getByText('No forecast saved yet.')).toBeTruthy();
    expect(within(f).getByRole('button', { name: 'Update forecast' })).toBeTruthy();
  });

  it('with nothing saved and no signal, says both and still offers an update', async () => {
    offline();
    const f = open();
    await fireEvent.click(within(f).getByRole('button', { name: 'Update forecast' }));
    expect(await within(f).findByText('No signal: no forecast saved yet.')).toBeTruthy();
    expect(within(f).getByRole('button', { name: 'Update forecast' })).toBeTruthy();
  });

  it('marks its update button busy while it updates, with or without a saved forecast', async () => {
    for (const saved of [false, true]) {
      if (saved) save(3600_000, [{ date: today(), minC: 7, maxC: 19, rainMm: 0, maxWindKmh: 10 }]);
      vi.stubEnv('VITE_API_BASE_URL', 'http://srv');
      let fail = () => {};
      vi.stubGlobal('fetch', vi.fn(() => new Promise((_, reject) => { fail = () => reject(new TypeError('offline')); })));
      const f = open();
      const button = within(f).getByRole('button', { name: 'Update forecast' });
      expect(button.getAttribute('aria-disabled')).toBe('false');
      await fireEvent.click(button);
      expect(within(f).getByRole('button', { name: 'Updating…' }).getAttribute('aria-disabled')).toBe('true');
      fail();
      expect((await within(f).findByRole('button', { name: 'Update forecast' })).getAttribute('aria-disabled')).toBe('false');
      cleanup();
    }
  });

  it('knows of an update that failed before it was opened', async () => {
    offline();
    currentRegion.set(regionById('hex-river'));
    loadSavedForecast('hex-river');
    await updateForecast(regionById('hex-river'));
    render(ForecastPanel, { onclose: () => {} });
    expect(screen.getByText('No signal: no forecast saved yet.')).toBeTruthy();
  });

  it('takes the focus as it opens, and keeps it when the first forecast arrives', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://srv');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ fetchedAt: new Date().toISOString(), altitudeM: 1700, hours: [],
      days: [{ date: today(), minC: 6, maxC: 15, rainMm: 0, maxWindKmh: 20 }] }))));
    const f = open();
    expect(document.activeElement).toBe(f);
    const update = within(f).getByRole('button', { name: 'Update forecast' });
    update.focus();
    await fireEvent.click(update);
    await within(f).findByRole('table');
    await vi.waitFor(() => expect(f.contains(document.activeElement)).toBe(true));
  });

  it('closes on Done and on Escape', async () => {
    const onclose = vi.fn();
    const f = open('hex-river', onclose);
    await fireEvent.click(within(f).getByRole('button', { name: 'Done' }));
    expect(onclose).toHaveBeenCalledTimes(1);
    await fireEvent.keyDown(f, { key: 'Escape' });
    expect(onclose).toHaveBeenCalledTimes(2);
  });

  it("closes on the phone's Back, which then does nothing more", () => {
    const onclose = vi.fn();
    const beneath = vi.fn();
    // A card open under the panel waits for the next press.
    window.addEventListener('kaapspoor:back', beneath);
    const back = () => window.dispatchEvent(new Event('kaapspoor:back', { cancelable: true }));
    currentRegion.set(regionById('hex-river'));
    const { unmount } = render(ForecastPanel, { onclose });
    expect(back()).toBe(false);
    expect(onclose).toHaveBeenCalledTimes(1);
    expect(beneath).not.toHaveBeenCalled();
    unmount();
    expect(back()).toBe(true);
    expect(onclose).toHaveBeenCalledTimes(1);
    expect(beneath).toHaveBeenCalledTimes(1);
    window.removeEventListener('kaapspoor:back', beneath);
  });
});
