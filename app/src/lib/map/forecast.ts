import { get, readable, writable, type Readable } from 'svelte/store';
import { apiBaseUrl } from '$lib/api/config';
import { STRONG_KMH, type Hour } from '$lib/conditions/words';
import { currentRegion, regionById, type Region } from './region';

/**
 * MET Norway's forecast, through our own server. The last one fetched is kept on the phone so it
 * can be read with no signal. Nothing is fetched while the page is not on screen; the region's is
 * fetched on the hiker's tap, or by itself on Wi-Fi when over 3 hours old.
 */
export interface ForecastDay { date: string; minC: number; maxC: number; rainMm: number; maxWindKmh: number }
export interface Forecast { key: string; fetchedAt: number; altitudeM: number; hours: Hour[]; days: ForecastDay[] }

const PREFIX = 'kaapspoor.forecast.';
const STORE = (key: string) => PREFIX + key;
const KEEP = 30;
const KEEP_MS = 3 * 86_400_000;

/** Down to 2 decimals, as the server does it: exact, so -34.02 does not slip to -34.03 in binary. */
function floor2(degrees: number): number {
  let n = Math.floor(degrees * 100);
  if ((n + 1) / 100 <= degrees) n += 1;
  else if (n / 100 > degrees) n -= 1;
  return n / 100;
}

function position(lat: number, lon: number, altM: number) {
  return { lat: floor2(lat).toFixed(2), lon: floor2(lon).toFixed(2), alt: String(Math.round(altM / 50) * 50) };
}

export function forecastKey(lat: number, lon: number, altM: number): string {
  const p = position(lat, lon, altM);
  return `${p.lat},${p.lon},${p.alt}`;
}

export function savedForecast(key: string): Forecast | null {
  try {
    const f = JSON.parse(globalThis.localStorage?.getItem(STORE(key)) ?? 'null');
    return f && f.key === key && typeof f.fetchedAt === 'number' && Array.isArray(f.hours) && Array.isArray(f.days) ? f : null;
  } catch {
    return null;
  }
}

/** Makes room for `key`: drops saved ones over 3 days old, then all but the newest beside it. */
function prune(key: string): void {
  const store = globalThis.localStorage;
  const saved: { name: string; at: number }[] = [];
  for (let i = 0; i < store.length; i++) {
    const name = store.key(i)!;
    if (!name.startsWith(PREFIX) || name === STORE(key)) continue;
    let at = 0;
    try {
      at = Number(JSON.parse(store.getItem(name)!).fetchedAt) || 0;
    } catch {
      /* unreadable: as old as can be */
    }
    saved.push({ name, at });
  }
  const oldest = Date.now() - KEEP_MS;
  saved
    .sort((a, b) => b.at - a.at)
    .forEach(({ name, at }, i) => {
      if (at < oldest || i >= KEEP - 1) store.removeItem(name);
    });
}

/** Only what the app reads: the store is small, and shared with the website's session. */
const keptHour = ({ time, tempC, windKmh, windFromDeg, lowCloudPct, fogPct, humidityPct, rainMm }: Hour): Hour =>
  ({ time, tempC, windKmh, windFromDeg, lowCloudPct, fogPct, humidityPct, rainMm });
const keptDay = ({ date, minC, maxC, rainMm, maxWindKmh }: ForecastDay): ForecastDay =>
  ({ date, minC, maxC, rainMm, maxWindKmh });

// Whoever is showing a forecast, so that one fetched elsewhere reaches them too.
const listeners = new Set<(f: Forecast) => void>();

/** Calls back for each forecast saved; returns how to stop. */
export function onForecastSaved(listener: (f: Forecast) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const visible = () => typeof document !== 'undefined' && document.visibilityState === 'visible';

/** Fetches and saves; null when there is no signal, no server, or the page is not on screen. */
async function request(lat: number, lon: number, altM: number): Promise<Forecast | null> {
  const base = apiBaseUrl();
  if (!base || !visible()) return null;
  const p = position(lat, lon, altM);
  const key = forecastKey(lat, lon, altM);
  // One bar of signal can hang a request for minutes: give up after 15 s.
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15_000);
  try {
    const res = await fetch(`${base.replace(/\/$/, '')}/api/v1/forecast?${new URLSearchParams(p)}`, { signal: ctl.signal });
    if (!res.ok) return null;
    const json = await res.json();
    if (!Array.isArray(json.hours) || !Array.isArray(json.days)) return null;
    const f: Forecast = {
      key,
      // When the server got it from MET, which is the age that matters.
      fetchedAt: Date.parse(json.fetchedAt) || Date.now(),
      altitudeM: json.altitudeM ?? Number(p.alt),
      hours: json.hours.map(keptHour),
      days: json.days.map(keptDay)
    };
    try {
      prune(key);
      globalThis.localStorage?.setItem(STORE(key), JSON.stringify(f));
    } catch {
      /* shown now, not kept */
    }
    listeners.forEach((listener) => listener(f));
    return f;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** The new forecast, else the saved one. */
export async function fetchForecast(lat: number, lon: number, altM: number): Promise<Forecast | null> {
  return (await request(lat, lon, altM)) ?? savedForecast(forecastKey(lat, lon, altM));
}

/**
 * A route's forecast at its top: the saved one at once, then a new one when the page is on screen.
 * `asking` is true while that one is on its way.
 */
export function routeForecast(lat: number, lon: number, topM: number): Readable<Forecast | null> & { asking: Readable<boolean> } {
  const asking = writable(false);
  const store = readable<Forecast | null>(null, (set) => {
    const key = forecastKey(lat, lon, topM);
    set(savedForecast(key));
    let busy = false;
    let done = false;
    const off = onForecastSaved((f) => {
      if (f.key !== key) return;
      done = true;
      set(f);
    });
    const go = async () => {
      if (busy || done || !visible()) return;
      busy = true;
      asking.set(true);
      // A new one arrives through the listener above, as one fetched elsewhere does.
      await request(lat, lon, topM);
      busy = false;
      asking.set(false);
    };
    void go();
    // A page opened in the background, or a failed try: again when it comes to the front.
    globalThis.document?.addEventListener('visibilitychange', go);
    return () => {
      off();
      globalThis.document?.removeEventListener('visibilitychange', go);
    };
  });
  return { ...store, asking };
}

/** A height as the forecast names it: 1,700 m. */
export function heightText(m: number): string {
  return `${Math.round(m).toLocaleString('en-US')} m`;
}

export function shouldAutoRefresh(fetchedAt: number | null, now: number, connection: string | undefined): boolean {
  if (connection !== 'wifi') return false;
  return fetchedAt == null || now - fetchedAt > 3 * 3600_000;
}

export function ageText(fetchedAt: number, now: number): string {
  const min = Math.round((now - fetchedAt) / 60_000);
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.floor(h / 24);
  return days === 1 ? '1 day ago' : `${days} days ago`;
}

export const forecast = writable<Forecast | null>(null);

/** How the region's last update is going: the map's bar starts one by itself, the panel shows it. */
export const forecastUpdate = writable({ updating: false, failed: false });

/** Where the region's forecast is for: the middle of what the map shows, not the hiker. */
function regionPoint(region: Region): [number, number, number] {
  const b = region.focus ?? region.bbox;
  // The region's own height: up on its mountains, not at their foot.
  return [(b.south + b.north) / 2, (b.west + b.east) / 2, region.forecastHeightM];
}

export const regionForecastKey = (region: Region): string => forecastKey(...regionPoint(region));

export function loadSavedForecast(regionId: string): void {
  forecast.set(savedForecast(regionForecastKey(regionById(regionId))));
  // An update still on its way is another region's: this one can ask for its own.
  forecastUpdate.set({ updating: false, failed: false });
}

/**
 * Fetches and saves; resolves false (keeping the saved one) when there is no signal. An answer that
 * comes after another region was opened is saved for its own region, and changes nothing on screen.
 */
export async function updateForecast(region: Region): Promise<boolean> {
  forecastUpdate.update((u) => ({ ...u, updating: true }));
  const f = await request(...regionPoint(region));
  if (get(currentRegion).id === region.id) {
    forecastUpdate.set({ updating: false, failed: !f });
    if (f) forecast.set(f);
  }
  return f !== null;
}

/** The date where the phone is, as the forecast writes its days. */
const isoDay = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Today and later: a forecast saved days ago starts with days already gone. */
export function upcoming(days: ForecastDay[], now = new Date()): ForecastDay[] {
  const today = isoDay(now);
  return days.filter((d) => d.date >= today);
}

/** A day's figures as they are shown, in the table and in the line. */
export const dayFigures = (d: ForecastDay) => ({
  temp: `${Math.round(d.minC)}–${Math.round(d.maxC)}°`,
  rain: String(Math.round(d.rainMm * 10) / 10),
  wind: String(Math.round(d.maxWindKmh))
});

/** What a day's figures look like, worst first, as the route page words them: a gale, rain, or neither. */
export type Weather = 'wind' | 'rain' | 'fair';
const weatherOf = (d: ForecastDay): Weather => (d.maxWindKmh > STRONG_KMH ? 'wind' : d.rainMm >= 1 ? 'rain' : 'fair');

/** Over this it is old enough to say so: when the app itself would ask for a new one. */
const FRESH_MS = 3 * 3600_000;

export interface ForecastRow {
  /** Null with nothing saved. */
  weather: Weather | null;
  /** 'today', or the day's name where the first day to come is another. */
  day: string | null;
  /** What is to be known of the figures, or of there being none: their age, an update, no signal. */
  note: string | null;
  /** As shown: to the whole millimetre from 100 mm, to stay on one line. `name` has it in full. */
  figures: string;
  /** How many days the panel has, '5 days'. */
  days: string | null;
  /** All of it, for a screen reader. */
  name: string;
}

/** The way into the forecast, in the map's menu: the first day still to come, and what more there is. */
export function forecastRow(f: Forecast | null, update: { updating: boolean; failed: boolean }, now = new Date()): ForecastRow {
  const days = f ? upcoming(f.days, now) : [];
  const first = days[0];
  if (!f || !first) {
    const note = update.updating ? 'updating…' : update.failed ? 'no signal' : null;
    const figures = 'No forecast saved';
    return { weather: null, day: null, note, figures, days: null, name: ['Forecast: ' + figures, note].filter(Boolean).join(', ') };
  }
  const day = first.date === isoDay(now) ? 'today' : new Date(`${first.date}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short' });
  const { temp, rain, wind } = dayFigures(first);
  const line = (mm: string) => `${temp}, rain ${mm} mm, wind ${wind} km/h`;
  // Its age as the panel gives it, but 'old': beside a day's figures 'ago' could be read as theirs.
  const old = update.failed || now.getTime() - f.fetchedAt > FRESH_MS ? ageText(f.fetchedAt, now.getTime()).replace(/ ago$/, ' old') : null;
  const count = `${days.length} ${days.length === 1 ? 'day' : 'days'}`;
  return {
    weather: weatherOf(first),
    day,
    note: update.updating ? 'updating…' : old,
    figures: line(first.rainMm >= 100 ? String(Math.round(first.rainMm)) : rain),
    days: count,
    name: [`Forecast: ${day === 'today' ? 'Today' : day} ${line(rain)}`, old, update.updating ? 'updating…' : null, count].filter(Boolean).join(', ')
  };
}

/** The connection type where the WebView says (Android: 'wifi', 'cellular'), else undefined. */
export function connectionType(): string | undefined {
  return (navigator as Navigator & { connection?: { type?: string } }).connection?.type;
}
