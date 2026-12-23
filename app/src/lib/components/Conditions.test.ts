import { render, screen } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hour } from '$lib/conditions/words';
import { forecastKey } from '$lib/map/forecast';
import Conditions from './Conditions.svelte';

// 10:00 in Johannesburg.
const NOW = Date.parse('2026-12-22T08:00:00Z');
const AT = { lat: -33.96, lon: 18.4, topM: 800 };
const exposure = { se: true, note: 'exposed on the contour path' };
const WINDY = 'Today: Strong south-easter, 45 km/h at the top: exposed on the contour path.';

const hour = (day: string, local: number, extra: Partial<Hour> = {}): Hour => ({
  time: new Date(Date.parse(`${day}T00:00:00Z`) + (local - 2) * 3600_000).toISOString(),
  tempC: 20, windKmh: 10, windFromDeg: 135, lowCloudPct: 0, ...extra
});

function save(hours: Hour[], agoH = 2, where = AT) {
  const key = forecastKey(where.lat, where.lon, where.topM);
  localStorage.setItem(`kaapspoor.forecast.${key}`, JSON.stringify({ key, fetchedAt: NOW - agoH * 3600_000, altitudeM: 800, hours, days: [] }));
}

const text = () => document.body.textContent!.replace(/\s+/g, ' ');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('no signal'); }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Conditions', () => {
  it("names Cape Town's wind on a Cape Town route, and gives the compass point on a route elsewhere", () => {
    // Table Mountain: the south-easter by name.
    save([hour('2026-12-22', 10, { windKmh: 45 })]);
    const { unmount } = render(Conditions, AT);
    expect(screen.getByText('Today: Strong south-easter, 45 km/h at the top.')).toBeTruthy();
    unmount();
    // Cathedral Peak, in the Northern Drakensberg: the same wind, said plainly.
    const berg = { lat: -28.95, lon: 29.2, topM: 3000 };
    save([hour('2026-12-22', 10, { windKmh: 45 })], 2, berg);
    render(Conditions, berg);
    expect(screen.getByText('Today: Strong south-east wind, 45 km/h at the top.')).toBeTruthy();
    expect(text()).not.toContain('south-easter');
  });

  it("says today's line with the saved forecast's age, and credits MET Norway", () => {
    save([hour('2026-12-22', 10, { windKmh: 45 })]);
    render(Conditions, { ...AT, exposure });
    expect(screen.getByText(WINDY)).toBeTruthy();
    expect(screen.getByText('from 2 h ago')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Weather data: MET Norway' }).getAttribute('href')).toBe('https://creativecommons.org/licenses/by/4.0/');
    expect(text()).toContain('Values are converted and summarised.');
  });

  it("reads today's hours from a forecast saved yesterday", () => {
    save([hour('2026-12-21', 10, { tempC: 35 }), hour('2026-12-22', 10, { windKmh: 45 })], 24);
    render(Conditions, { ...AT, exposure });
    expect(screen.getByText(WINDY)).toBeTruthy();
    expect(screen.getByText('from 1 day ago')).toBeTruthy();
    expect(text()).not.toContain('Hot');
  });

  it('names the next day with hours when today has none', () => {
    save([hour('2026-12-22', 22), hour('2026-12-23', 10)]);
    render(Conditions, AT);
    expect(screen.getByText('Tomorrow: Good walking weather.')).toBeTruthy();
    expect(text()).not.toContain('Today');
  });

  it('names a later day by its date', () => {
    save([hour('2026-12-24', 10)]);
    render(Conditions, AT);
    expect(text()).toMatch(/Thu,? 24 Dec: Good walking weather\./);
  });

  it('says the planned day', () => {
    save([hour('2026-12-22', 10), hour('2026-12-23', 10, { tempC: 33 })]);
    render(Conditions, { ...AT, day: '2026-12-23' });
    expect(screen.getByText('Tomorrow: Hot: 33 °C by noon on the way up.')).toBeTruthy();
    expect(text()).not.toContain('Today');
  });

  it('shows only the age and the credit when the saved forecast has run out', () => {
    save([hour('2026-12-18', 10)], 100);
    render(Conditions, AT);
    expect(screen.getByText('Forecast from 4 days ago')).toBeTruthy();
    expect(text()).not.toContain('Good walking weather');
    expect(screen.getByRole('link', { name: 'Weather data: MET Norway' })).toBeTruthy();
  });

  it('says it is getting the forecast while the first one is on its way', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://srv');
    let fail = () => {};
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((_, reject) => (fail = () => reject(new Error('no signal'))))));
    render(Conditions, AT);
    expect(await screen.findByText('Getting the forecast…')).toBeTruthy();
    expect(screen.queryByText('No forecast saved yet.')).toBeNull();
    fail();
    expect(await screen.findByText('No forecast saved yet.')).toBeTruthy();
    expect(screen.queryByText('Getting the forecast…')).toBeNull();
    vi.unstubAllEnvs();
  });

  it('shows the empty state offline with nothing saved', async () => {
    render(Conditions, AT);
    expect(await screen.findByText('No forecast saved yet.')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('shows only the first line when short, still credited', () => {
    save([hour('2026-12-22', 10, { windKmh: 45, tempC: 33 })]);
    render(Conditions, { ...AT, exposure, short: true });
    expect(screen.getByText(WINDY)).toBeTruthy();
    expect(text()).not.toContain('Hot');
    expect(screen.getByRole('link', { name: 'Weather data: MET Norway' })).toBeTruthy();
  });
});
