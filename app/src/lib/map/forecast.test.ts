import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ageText, fetchForecast, forecast, forecastKey, forecastRow, forecastUpdate, loadSavedForecast, regionForecastKey, routeForecast, savedForecast,
  shouldAutoRefresh, upcoming, updateForecast, heightText
} from './forecast';
import { currentRegion, regionById } from './region';

const body = {
  fetchedAt: '2026-12-22T06:00:00Z', expires: '2026-12-22T07:00:00Z', lat: -33.99, lon: 18.43, altitudeM: 1050,
  hours: [{ time: '2026-12-22T07:00:00Z', stepH: 1, tempC: 18, windKmh: 40, windFromDeg: 135, lowCloudPct: 80 }],
  days: [{ date: '2026-12-22', minC: 14, maxC: 24, rainMm: 0, maxWindKmh: 52 }],
  credit: 'Weather data: MET Norway', licence: 'https://creativecommons.org/licenses/by/4.0/'
};
const KEY = '-33.99,18.43,1050';
const ok = () => vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body)));
const down = () => vi.fn(async () => new Response('', { status: 503, headers: { 'Retry-After': '60' } }));

let visibility: DocumentVisibilityState = 'visible';
beforeEach(() => {
  localStorage.clear();
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  vi.stubEnv('VITE_API_BASE_URL', 'http://srv');
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('forecastKey', () => {
  it("rounds as the server does: down to 2 decimals, altitude to the nearest 50 m", () => {
    expect(forecastKey(-33.98563, 18.43013, 1038)).toBe(KEY);
    expect(forecastKey(-34.2, 18.4, 1024)).toBe('-34.20,18.40,1000');
    // Already on the step: binary float noise must not move it down one.
    expect(forecastKey(-34.02, 18.43, 75)).toBe('-34.02,18.43,100');
    expect(forecastKey(-34.0200001, 18.4299999, 0)).toBe('-34.03,18.42,0');
    expect(forecastKey(0.57, -0.001, 0)).toBe('0.57,-0.01,0');
  });
});

describe('fetchForecast', () => {
  it('asks our server with the rounded position, and saves under the key', async () => {
    const f = ok();
    vi.stubGlobal('fetch', f);
    const got = await fetchForecast(-33.98563, 18.43013, 1038);
    expect(f.mock.calls[0][0]).toBe('http://srv/api/v1/forecast?lat=-33.99&lon=18.43&alt=1050');
    // Only what the app reads is kept: the store is shared with the website's session.
    const { stepH: _, ...hour } = body.hours[0];
    expect(got).toEqual({ key: KEY, fetchedAt: Date.parse(body.fetchedAt), altitudeM: 1050, hours: [hour], days: body.days });
    expect(savedForecast(KEY)).toEqual(got);
    expect(localStorage.getItem(`kaapspoor.forecast.${KEY}`)).not.toBeNull();
  });

  it('gives the saved one when the fetch fails', async () => {
    vi.stubGlobal('fetch', ok());
    const first = await fetchForecast(-33.99, 18.43, 1050);
    vi.stubGlobal('fetch', down());
    expect(await fetchForecast(-33.99, 18.43, 1050)).toEqual(first);
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    expect(await fetchForecast(-33.99, 18.43, 1050)).toEqual(first);
    expect(await fetchForecast(-32, 19, 500)).toBeNull();
  });

  it('does not fetch while the page is hidden, or in a build with no server', async () => {
    const f = ok();
    vi.stubGlobal('fetch', f);
    visibility = 'hidden';
    expect(await fetchForecast(-33.99, 18.43, 1050)).toBeNull();
    visibility = 'visible';
    vi.stubEnv('VITE_API_BASE_URL', '');
    expect(await fetchForecast(-33.99, 18.43, 1050)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it('treats an unreadable or old-shape saved value as nothing saved', () => {
    localStorage.setItem(`kaapspoor.forecast.${KEY}`, JSON.stringify({ regionId: 'hex-river', fetchedAt: 1, heightM: 1700, days: [] }));
    expect(savedForecast(KEY)).toBeNull();
    localStorage.setItem(`kaapspoor.forecast.${KEY}`, '{nonsense');
    expect(savedForecast(KEY)).toBeNull();
  });
});

describe('saved forecasts', () => {
  const NOW = Date.parse('2026-12-22T06:00:00Z');
  const put = (key: string, ageH: number) =>
    localStorage.setItem(`kaapspoor.forecast.${key}`, JSON.stringify({ key, fetchedAt: NOW - ageH * 3600_000, altitudeM: 0, hours: [], days: [] }));
  const kept = () => Object.keys(localStorage).filter((k) => k.startsWith('kaapspoor.forecast.'));
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
    vi.stubGlobal('fetch', ok());
  });

  it('are removed on a save once over 3 days old, and nothing else is', async () => {
    put('old', 73);
    put('recent', 71);
    localStorage.setItem('kaapspoor.forecast.broken', '{nonsense');
    localStorage.setItem('kaapspoor.other', 'x');
    await fetchForecast(-33.99, 18.43, 1050);
    expect(kept().sort()).toEqual([`kaapspoor.forecast.${KEY}`, 'kaapspoor.forecast.recent']);
    expect(localStorage.getItem('kaapspoor.other')).toBe('x');
  });

  it('number at most 30, the newest', async () => {
    for (let i = 1; i <= 35; i++) put(`k${i}`, i);
    await fetchForecast(-33.99, 18.43, 1050);
    expect(kept()).toHaveLength(30);
    expect(savedForecast(KEY)).not.toBeNull();
    expect(savedForecast('k29')).not.toBeNull();
    expect(savedForecast('k30')).toBeNull();
  });
});

describe('routeForecast', () => {
  it('starts with the saved one, then fetches', async () => {
    localStorage.setItem(`kaapspoor.forecast.${KEY}`, JSON.stringify({ key: KEY, fetchedAt: 5, altitudeM: 1050, hours: [], days: [] }));
    vi.stubGlobal('fetch', ok());
    const seen: (number | undefined)[] = [];
    const stop = routeForecast(-33.98563, 18.43013, 1038).subscribe((v) => seen.push(v?.fetchedAt));
    await vi.waitFor(() => expect(seen).toEqual([5, Date.parse(body.fetchedAt)]));
    stop();
  });

  it('waits for the page to be visible', async () => {
    const f = ok();
    vi.stubGlobal('fetch', f);
    visibility = 'hidden';
    const store = routeForecast(-33.99, 18.43, 1050);
    const stop = store.subscribe(() => {});
    expect(f).not.toHaveBeenCalled();
    visibility = 'visible';
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(get(store)?.key).toBe(KEY));
    expect(f).toHaveBeenCalledTimes(1);
    stop();
  });

  it('keeps the saved one on failure', async () => {
    localStorage.setItem(`kaapspoor.forecast.${KEY}`, JSON.stringify({ key: KEY, fetchedAt: 5, altitudeM: 1050, hours: [], days: [] }));
    const f = down();
    vi.stubGlobal('fetch', f);
    const store = routeForecast(-33.99, 18.43, 1050);
    const stop = store.subscribe(() => {});
    await vi.waitFor(() => expect(f).toHaveBeenCalled());
    expect(get(store)?.fetchedAt).toBe(5);
    stop();
  });
});

describe('a saved forecast', () => {
  it('reaches a routeForecast already subscribed to its key, and no other', async () => {
    vi.stubGlobal('fetch', down());
    const same = routeForecast(-33.99, 18.43, 1050);
    const other = routeForecast(-32, 19, 500);
    const stops = [same.subscribe(() => {}), other.subscribe(() => {})];
    vi.stubGlobal('fetch', ok());
    await fetchForecast(-33.99, 18.43, 1050);
    expect(get(same)?.fetchedAt).toBe(Date.parse(body.fetchedAt));
    expect(get(other)).toBeNull();
    stops.forEach((stop) => stop());
  });
});

describe('region forecast', () => {
  it("asks for the region's centre at hut height, keeps it, and says whether it worked", async () => {
    const region = regionById('hex-river');
    currentRegion.set(region);
    const f = ok();
    vi.stubGlobal('fetch', f);
    expect(await updateForecast(region)).toBe(true);
    const u = new URL(f.mock.calls[0][0]);
    const b = region.focus ?? region.bbox;
    expect(u.pathname).toBe('/api/v1/forecast');
    expect(u.searchParams.get('alt')).toBe('1700');
    expect(Number(u.searchParams.get('lat'))).toBeCloseTo((b.south + b.north) / 2, 1);
    expect(Number(u.searchParams.get('lon'))).toBeCloseTo((b.west + b.east) / 2, 1);
    forecast.set(null);
    loadSavedForecast('hex-river');
    expect(get(forecast)?.key).toBe(regionForecastKey(region));

    vi.stubGlobal('fetch', down());
    expect(await updateForecast(region)).toBe(false);
    expect(get(forecast)?.key).toBe(regionForecastKey(region));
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
    expect(ageText(0, 23 * 3600_000)).toBe('23 h ago');
    expect(ageText(0, 24 * 3600_000)).toBe('1 day ago');
    expect(ageText(0, 47 * 3600_000)).toBe('1 day ago');
    expect(ageText(0, 50 * 3600_000)).toBe('2 days ago');
  });

  it('shows only today and later from a saved forecast', () => {
    const days = [{ ...body.days[0], date: '2026-12-09' }, { ...body.days[0], date: '2026-12-10' }];
    expect(upcoming(days, new Date(2026, 11, 10, 8)).map((d) => d.date)).toEqual(['2026-12-10']);
  });

  it("asks at the region's own height", async () => {
    const f = ok();
    vi.stubGlobal('fetch', f);
    await updateForecast(regionById('overberg'));
    await updateForecast(regionById('cape-town'));
    expect(f.mock.calls.map(([url]) => new URL(url).searchParams.get('alt'))).toEqual(['900', '1000']);
    expect(regionForecastKey(regionById('overberg')).endsWith(',900')).toBe(true);
  });

  it('writes a height with a thousands separator', () => {
    expect(heightText(1700)).toBe('1,700 m');
    expect(heightText(900)).toBe('900 m');
  });
});

describe('forecastRow', () => {
  const day = (date: string, over = {}) => ({ date, minC: 11.6, maxC: 23.5, rainMm: 0.44, maxWindKmh: 19.6, ...over });
  const NOW = new Date('2026-12-25T09:00:00');
  const idle = { updating: false, failed: false };
  const saved = (days: ReturnType<typeof day>[], ageH = 1) => ({ key: 'k', fetchedAt: NOW.getTime() - ageH * 3600_000, altitudeM: 1000, hours: [], days });
  const row = (f: ReturnType<typeof saved> | null, update = idle, now = NOW) => forecastRow(f, update, now);

  it("gives today's figures and how many days there are", () =>
    expect(row(saved([day('2026-12-25'), day('2026-12-26')]))).toEqual({
      weather: 'fair', day: 'today', note: null, figures: '12–24°, rain 0.4 mm, wind 20 km/h', days: '2 days',
      name: 'Forecast: Today 12–24°, rain 0.4 mm, wind 20 km/h, 2 days'
    }));

  it('names the day when the first one is not today, and counts one as a day', () => {
    const r = row(saved([day('2026-12-26')]), idle, new Date('2026-12-25T10:30:00'));
    expect([r.day, r.days]).toEqual(['Sat', '1 day']);
    expect(r.name).toMatch(/^Forecast: Sat 12–24°/);
  });

  it('passes over the days already gone, and does not count them', () => {
    const r = row(saved([day('2026-12-24', { maxC: 40 }), day('2026-12-25')]));
    expect([r.figures, r.days]).toEqual(['12–24°, rain 0.4 mm, wind 20 km/h', '1 day']);
  });

  it('draws a strong wind before rain, rain from 1 mm, and else neither', () => {
    const of = (over: object) => row(saved([day('2026-12-25', over)])).weather;
    expect(of({ maxWindKmh: 45, rainMm: 5 })).toBe('wind');
    expect(of({ maxWindKmh: 35, rainMm: 1 })).toBe('rain');
    expect(of({ rainMm: 0.9 })).toBe('fair');
  });

  it('shows 100 mm and more to the whole millimetre, and says it in full', () => {
    const r = row(saved([day('2026-12-25', { rainMm: 112.4 })]));
    expect(r.figures).toBe('12–24°, rain 112 mm, wind 20 km/h');
    expect(r.name).toContain('rain 112.4 mm');
    expect(row(saved([day('2026-12-25', { rainMm: 99.94 })])).figures).toContain('rain 99.9 mm');
  });

  it('says how old it is once it is over 3 hours old, or could not be updated', () => {
    const f = [day('2026-12-25')];
    expect(row(saved(f, 3)).note).toBeNull();
    expect(row(saved(f, 5)).note).toBe('5 h old');
    expect(row(saved(f, 5)).name).toBe('Forecast: Today 12–24°, rain 0.4 mm, wind 20 km/h, 5 h old, 1 day');
    expect(row(saved(f, 50)).note).toBe('2 days old');
    expect(row(saved(f, 0.5), { updating: false, failed: true }).note).toBe('30 min old');
  });

  it('says when a new one is on its way', () => {
    const r = row(saved([day('2026-12-25')], 5), { updating: true, failed: false });
    expect(r.note).toBe('updating…');
    expect(r.name).toContain('5 h old, updating…, 1 day');
  });

  it('says so when there is none, and why', () => {
    const none = { weather: null, day: null, note: null, figures: 'No forecast saved', days: null, name: 'Forecast: No forecast saved' };
    expect(row(null)).toEqual(none);
    expect(row(saved([day('2026-12-24')]))).toEqual(none);
    expect(row(null, { updating: false, failed: true }).name).toBe('Forecast: No forecast saved, no signal');
    expect(row(null, { updating: true, failed: true }).name).toBe('Forecast: No forecast saved, updating…');
  });
});

describe('forecastUpdate', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it('says an update is on its way, then that it failed, until a region is loaded again', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://srv');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    currentRegion.set(regionById('cape-town'));
    loadSavedForecast('cape-town');
    const done = updateForecast(regionById('cape-town'));
    expect(get(forecastUpdate)).toEqual({ updating: true, failed: false });
    await done;
    expect(get(forecastUpdate)).toEqual({ updating: false, failed: true });
    loadSavedForecast('cape-town');
    expect(get(forecastUpdate).failed).toBe(false);
  });

  /** Opens a region as the map's bar does. */
  const openRegion = (id: string) => {
    currentRegion.set(regionById(id));
    loadSavedForecast(id);
  };
  /** A server that answers each request when told to, in the order they were asked. */
  const slow = () => {
    const answers: ((r: Response) => void)[] = [];
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => answers.push(resolve))));
    return answers;
  };

  it('keeps an answer for a region no longer open for that region, and off the screen', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://srv');
    const [hex, cape] = [regionById('hex-river'), regionById('cape-town')];
    const saved = { key: regionForecastKey(cape), fetchedAt: Date.now(), altitudeM: 1000, hours: [], days: body.days };
    localStorage.setItem(`kaapspoor.forecast.${saved.key}`, JSON.stringify(saved));
    const answers = slow();
    openRegion('hex-river');
    const done = updateForecast(hex);
    openRegion('cape-town');
    // The new region can ask for its own: nothing of its is on the way.
    expect(get(forecastUpdate)).toEqual({ updating: false, failed: false });
    answers[0](new Response(JSON.stringify(body)));
    expect(await done).toBe(true);
    expect(get(forecast)?.key).toBe(regionForecastKey(cape));
    expect(savedForecast(regionForecastKey(hex))?.days).toEqual(body.days);
  });

  it("says nothing of a failure for a region no longer open, nor ends the open one's update", async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://srv');
    const answers = slow();
    openRegion('hex-river');
    const old = updateForecast(regionById('hex-river'));
    openRegion('cape-town');
    const current = updateForecast(regionById('cape-town'));
    answers[0](new Response('', { status: 503 }));
    expect(await old).toBe(false);
    expect(get(forecastUpdate)).toEqual({ updating: true, failed: false });
    answers[1](new Response(JSON.stringify(body)));
    await current;
    expect(get(forecastUpdate)).toEqual({ updating: false, failed: false });
    expect(get(forecast)?.key).toBe(regionForecastKey(regionById('cape-town')));
  });
});

it('no source file names the old weather service', () => {
  // Split, so this file does not match itself.
  const old = new RegExp(['open', 'meteo'].join('[-_. ]?'), 'i');
  const found = readdirSync('src', { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(ts|js|svelte|json|html|css)$/.test(e.name))
    .map((e) => join(e.parentPath, e.name))
    .filter((p) => old.test(readFileSync(p, 'utf8')));
  expect(found).toEqual([]);
});
