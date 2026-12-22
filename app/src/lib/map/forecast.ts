import { writable } from 'svelte/store';
import type { Region } from './region';

/**
 * The last forecast fetched, kept on the phone so it can be read with no signal. Open-Meteo, no
 * key, a few kB. Fetched on the hiker's tap, or by itself on Wi-Fi when over 3 hours old: never in
 * the background over mobile data.
 */
export interface ForecastDay {
  date: string; tmin: number; tmax: number; rainMm: number; rainPct: number | null; windKmh: number; gustKmh: number;
}
export interface Forecast { regionId: string; fetchedAt: number; heightM: number; days: ForecastDay[] }

const KEY = (id: string) => `kaapspoor.forecast.${id}`;

export function forecastUrl(region: Region): string {
  const b = region.focus ?? region.bbox;
  const q = new URLSearchParams({
    latitude: ((b.south + b.north) / 2).toFixed(3),
    longitude: ((b.west + b.east) / 2).toFixed(3),
    elevation: String(region.forecastHeightM),
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,wind_gusts_10m_max',
    timezone: 'Africa/Johannesburg',
    forecast_days: '7'
  });
  return `https://api.open-meteo.com/v1/forecast?${q}`;
}

/** A height as the forecast names it: 1,700 m. */
export function heightText(m: number): string {
  return `${Math.round(m).toLocaleString('en-US')} m`;
}

export function parseForecast(json: { daily: Record<string, (number | string | null)[]> }): ForecastDay[] {
  const d = json.daily;
  return (d.time as string[]).map((date, i) => ({
    date,
    tmin: Math.round(Number(d.temperature_2m_min[i])),
    tmax: Math.round(Number(d.temperature_2m_max[i])),
    rainMm: Math.round(Number(d.precipitation_sum[i]) * 10) / 10,
    rainPct: d.precipitation_probability_max?.[i] == null ? null : Number(d.precipitation_probability_max[i]),
    windKmh: Math.round(Number(d.wind_speed_10m_max[i])),
    gustKmh: Math.round(Number(d.wind_gusts_10m_max[i]))
  }));
}

export function shouldAutoRefresh(fetchedAt: number | null, now: number, connection: string | undefined): boolean {
  if (connection !== 'wifi') return false;
  return fetchedAt == null || now - fetchedAt > 3 * 3600_000;
}

export function ageText(fetchedAt: number, now: number): string {
  const min = Math.round((now - fetchedAt) / 60_000);
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 36) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export const forecast = writable<Forecast | null>(null);

export function loadSavedForecast(regionId: string): void {
  try {
    const raw = globalThis.localStorage?.getItem(KEY(regionId));
    forecast.set(raw ? JSON.parse(raw) : null);
  } catch {
    forecast.set(null);
  }
}

/** Fetches and saves; resolves false (keeping the saved one) when there is no signal. */
export async function updateForecast(region: Region): Promise<boolean> {
  // One bar of signal can hang a request for minutes: give up after 15 s.
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15_000);
  try {
    const res = await fetch(forecastUrl(region), { signal: ctl.signal });
    if (!res.ok) return false;
    const f: Forecast = { regionId: region.id, fetchedAt: Date.now(), heightM: region.forecastHeightM, days: parseForecast(await res.json()) };
    forecast.set(f);
    try {
      globalThis.localStorage?.setItem(KEY(region.id), JSON.stringify(f));
    } catch {
      /* shown now, not kept */
    }
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** Today and later: a forecast saved days ago starts with days already gone. */
export function upcoming(days: ForecastDay[], now = new Date()): ForecastDay[] {
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return days.filter((d) => d.date >= today);
}

/** The connection type where the WebView says (Android: 'wifi', 'cellular'), else undefined. */
export function connectionType(): string | undefined {
  return (navigator as Navigator & { connection?: { type?: string } }).connection?.type;
}
