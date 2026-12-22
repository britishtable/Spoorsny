import { describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import { parseForecast, forecastUrl, shouldAutoRefresh, ageText, upcoming, heightText, updateForecast, forecast } from './forecast';
import { regionById } from './region';

const sample = {
  daily: {
    time: ['2026-12-09', '2026-12-10'],
    temperature_2m_max: [21.3, 14.2], temperature_2m_min: [9.1, 4.6],
    precipitation_sum: [0, 6.4], precipitation_probability_max: [5, 80],
    wind_speed_10m_max: [22.1, 48.6], wind_gusts_10m_max: [40.2, 81]
  }
};

describe('forecast', () => {
  it('asks Open-Meteo for a week at hut height for the region, to cover a trip away from signal', () => {
    const u = new URL(forecastUrl(regionById('hex-river')));
    expect(u.host).toBe('api.open-meteo.com');
    expect(u.searchParams.get('elevation')).toBe('1700');
    expect(u.searchParams.get('forecast_days')).toBe('7');
    expect(u.searchParams.get('timezone')).toBe('Africa/Johannesburg');
  });
  it('reads the daily rows', () => {
    expect(parseForecast(sample)[1]).toEqual({ date: '2026-12-10', tmin: 5, tmax: 14, rainMm: 6.4, rainPct: 80, windKmh: 49, gustKmh: 81 });
  });
  it('refreshes by itself only on Wi-Fi and only when over 3 hours old', () => {
    const h = 3600_000;
    expect(shouldAutoRefresh(0, 4 * h, 'wifi')).toBe(true);
    expect(shouldAutoRefresh(0, 2 * h, 'wifi')).toBe(false);
    expect(shouldAutoRefresh(0, 9 * h, 'cellular')).toBe(false);
    expect(shouldAutoRefresh(0, 9 * h, undefined)).toBe(false);
    expect(shouldAutoRefresh(null, 0, 'wifi')).toBe(true);
  });
  it('says how old it is', () => {
    expect(ageText(0, 50 * 60_000)).toBe('50 min ago');
    expect(ageText(0, 5 * 3600_000)).toBe('5 h ago');
    expect(ageText(0, 50 * 3600_000)).toBe('2 days ago');
  });

  it('shows only today and later from a saved forecast', () => {
    const days = parseForecast(sample);
    expect(upcoming(days, new Date(2026, 11, 10, 8)).map((d) => d.date)).toEqual(['2026-12-10']);
  });

  it("asks at the region's own height", () => {
    expect(new URL(forecastUrl(regionById('overberg'))).searchParams.get('elevation')).toBe('900');
    expect(new URL(forecastUrl(regionById('cape-town'))).searchParams.get('elevation')).toBe('1000');
  });

  it('keeps the height the numbers are for with the saved forecast', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(sample))));
    expect(await updateForecast(regionById('overberg'))).toBe(true);
    expect(get(forecast)?.heightM).toBe(900);
    expect(JSON.parse(localStorage.getItem('kaapspoor.forecast.overberg')!).heightM).toBe(900);
    vi.unstubAllGlobals();
  });

  it('writes a height with a thousands separator', () => {
    expect(heightText(1700)).toBe('1,700 m');
    expect(heightText(900)).toBe('900 m');
  });
});
