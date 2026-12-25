import { render, screen, fireEvent, within } from '@testing-library/svelte';
import { tick } from 'svelte';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MapToolbar from './MapToolbar.svelte';
import { currentRegion, regionById } from '$lib/map/region';
import { guideStripAside, guideStripHeight, mapButtonsTop } from '$lib/map/guidance';
import { emergencyOpen } from '$lib/map/emergency';
import { batterySaver } from '$lib/map/power';
import { regionForecastKey } from '$lib/map/forecast';
import { setPurposeState } from '$lib/map/purpose-state';
import { FULL_RANGE } from '$lib/data/purposes';
import { goto } from '$app/navigation';

vi.mock('$app/navigation', () => ({ goto: vi.fn(async () => {}) }));
const fw = vi.hoisted(() => ({ start: vi.fn(), session: null as unknown as import('svelte/store').Writable<unknown> }));
vi.mock('$lib/hike/free-walk', () => ({ startFreeWalk: fw.start }));
vi.mock('$lib/hike/session.svelte', async () => {
  const { writable } = await import('svelte/store');
  fw.session = writable(null);
  return { hikeSession: fw.session };
});

// The bar measures its row; jsdom has no ResizeObserver, and every size in it is 0 unless a test says.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

beforeEach(() => currentRegion.set(regionById('cape-town')));

describe('MapToolbar', () => {
  it('shows the region as one chip, and switches region from its menu', async () => {
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: /Region: Cape Town/ }));
    await fireEvent.click(screen.getByRole('menuitemradio', { name: 'Hex River' }));
    expect(get(currentRegion).id).toBe('hex-river');
    expect(screen.queryByRole('menuitemradio', { name: 'Hex River' })).toBeNull();
  });

  it('keeps Settings and Account in a menu', async () => {
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('menuitem', { name: 'Settings' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: 'My tracks' }).getAttribute('href')).toMatch(/\/tracks$/);
    expect(screen.getByRole('menuitem', { name: 'Account' })).toBeTruthy();
  });

  it('has one Search button, and gives search the bar while it is open', async () => {
    render(MapToolbar);
    expect(screen.queryByRole('combobox', { name: 'Search' })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(screen.getByRole('combobox', { name: 'Search' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Region:/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Layers' })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Close search' }));
    expect(screen.getByRole('button', { name: /Region: Cape Town/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Layers' })).toBeTruthy();
  });

  it('has Layers as a button, and 3D inside it rather than beside it', () => {
    render(MapToolbar);
    expect(screen.queryByRole('button', { name: '3D' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Layers' })).toBeTruthy();
  });

  it('has the way to Friends in the corner, before Layers', () => {
    render(MapToolbar, { social: true });
    const friends = screen.getByRole('link', { name: 'Friends' });
    const layers = screen.getByRole('button', { name: 'Layers' });
    expect(friends.compareDocumentPosition(layers) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('has nothing social when told so, and keeps Layers', () => {
    render(MapToolbar, { social: false });
    expect(screen.queryByRole('link', { name: /^Friends/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Layers' })).toBeTruthy();
  });

  it('has nothing social while a hike is under way, whatever the map is showing', () => {
    fw.session.set({ hikeId: 'h' });
    try {
      render(MapToolbar, { social: true });
      expect(screen.queryByRole('link', { name: /^Friends/ })).toBeNull();
      expect(screen.getByRole('button', { name: 'Layers' })).toBeTruthy();
    } finally {
      fw.session.set(null);
    }
  });

  it('keeps Layers under the corner, and asks the strip for the room, where the map is too short', async () => {
    const below = () => screen.getByRole('button', { name: 'Layers' }).closest<HTMLElement>('.right')!.style.getPropertyValue('--below-strip');
    try {
      const view = render(MapToolbar, { social: true });
      // jsdom puts the bar at 0: the corner 48, 8, the strip's 100, 8, Layers 44, and 8 clear of the buttons.
      mapButtonsTop.set(216);
      guideStripHeight.set(100);
      await tick();
      expect(get(guideStripAside)).toBe(false);
      expect(below()).toBe('108px');
      mapButtonsTop.set(215);
      await tick();
      expect(get(guideStripAside)).toBe(true);
      expect(below()).toBe('0px');
      // Layers in the bar's own row: no room needed.
      await view.rerender({ social: false });
      expect(get(guideStripAside)).toBe(false);
      await view.rerender({ social: true });
      expect(get(guideStripAside)).toBe(true);
      view.unmount();
      expect(get(guideStripAside)).toBe(false);
    } finally {
      guideStripHeight.set(0);
      mapButtonsTop.set(Infinity);
    }
  });

  // Layers under the corner ends at 100 (jsdom puts the bar at 0), and 8 clear of the buttons.
  const width = (bar: number, left: number) =>
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('bar') ? bar : this.classList.contains('left') ? left : 0;
    });

  it('moves Layers beside the corner where the map is too short to hold it beneath and the row has room', async () => {
    // Beside each other the two take 108 of the row.
    const spy = width(410, 300);
    try {
      render(MapToolbar);
      const right = () => screen.getByRole('button', { name: 'Layers' }).closest('.right')!;
      mapButtonsTop.set(108);
      await tick();
      expect(right().classList.contains('beside')).toBe(false);
      guideStripHeight.set(40);
      mapButtonsTop.set(107);
      await tick();
      expect(right().classList.contains('beside')).toBe(true);
      // In the row no strip reaches it, so the strip keeps its width (it ends at 52 + 40)...
      expect(get(guideStripAside)).toBe(false);
      // ...until it would lie over the buttons themselves.
      guideStripHeight.set(48);
      await tick();
      expect(get(guideStripAside)).toBe(true);
    } finally {
      spy.mockRestore();
      guideStripHeight.set(0);
      mapButtonsTop.set(Infinity);
    }
  });

  it('takes Layers away, its open list too, where neither place has room, until there is', async () => {
    const spy = width(308, 252);
    try {
      render(MapToolbar);
      await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
      expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy();
      mapButtonsTop.set(91);
      await tick();
      expect(screen.queryByRole('button', { name: 'Layers' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
      expect(screen.getByRole('link', { name: 'Friends' })).toBeTruthy();
      mapButtonsTop.set(278);
      await tick();
      expect(screen.getByRole('button', { name: 'Layers' }).getAttribute('aria-expanded')).toBe('false');
    } finally {
      spy.mockRestore();
      mapButtonsTop.set(Infinity);
    }
  });

  it('puts Layers below a strip under the bar, but not from the corner, which no strip reaches', async () => {
    const right = () => screen.getByRole('button', { name: 'Layers' }).closest<HTMLElement>('.right')!;
    const below = () => right().style.getPropertyValue('--below-strip');
    try {
      const view = render(MapToolbar, { social: true });
      expect(below()).toBe('0px');
      guideStripHeight.set(70);
      await tick();
      expect(below()).toBe('78px');
      await view.rerender({ social: false });
      expect(below()).toBe('0px');
    } finally {
      guideStripHeight.set(0);
    }
  });

  it('starts hiking mode with no route only when asked, from the menu', async () => {
    vi.mocked(goto).mockClear();
    fw.start.mockReset().mockResolvedValue({ hikeId: 'hike-9' });
    render(MapToolbar);
    expect(fw.start).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Free walk in hiking mode' }));
    await vi.waitFor(() => expect(vi.mocked(goto)).toHaveBeenCalledWith(expect.stringMatching(/\/\?hike=hike-9$/)));
  });

  it('offers no free walk while a hike is under way in hiking mode', async () => {
    fw.session.set({ hikeId: 'h' });
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.queryByRole('menuitem', { name: 'Free walk in hiking mode' })).toBeNull();
    fw.session.set(null);
  });

  it('says why a free walk could not start', async () => {
    fw.start.mockReset().mockResolvedValue({ error: "You're already on a hike." });
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Free walk in hiking mode' }));
    expect((await screen.findByRole('alert')).textContent).toBe("You're already on a hike.");
  });

  it('opens Emergency first from the menu', async () => {
    emergencyOpen.set(false);
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const items = screen.getAllByRole('menuitem');
    expect(items[0].textContent).toContain('Emergency');
    await fireEvent.click(items[0]);
    expect(get(emergencyOpen)).toBe(true);
  });

  it("switches the battery saver and shows today's sunset", async () => {
    batterySaver.set(false);
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const sw = screen.getByRole('menuitemcheckbox', { name: /Battery saver/ });
    expect(sw.getAttribute('aria-checked')).toBe('false');
    await fireEvent.click(sw);
    expect(get(batterySaver)).toBe(true);
    expect(screen.getByText(/^Sunset \d\d:\d\d$/)).toBeTruthy();
  });

  const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  // A saved forecast for Hex River, with today's date: a past day is rightly hidden as gone.
  function save(ageMs: number, days: object[]) {
    const key = regionForecastKey(regionById('hex-river'));
    localStorage.setItem(`kaapspoor.forecast.${key}`, JSON.stringify({ key, fetchedAt: Date.now() - ageMs, altitudeM: 1700, hours: [], days }));
  }
  async function openForecast() {
    currentRegion.set(regionById('hex-river'));
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    return screen.getByRole('region', { name: 'Forecast' });
  }

  it('shows the saved forecast with its age and credit, and updates it on a tap', async () => {
    localStorage.clear();
    save(5 * 3600_000, [{ date: today(), minC: 5, maxC: 14, rainMm: 6.4, maxWindKmh: 49 }]);
    vi.stubEnv('VITE_API_BASE_URL', 'http://srv');
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify({ fetchedAt: new Date().toISOString(), altitudeM: 1700, hours: [],
      days: [{ date: today(), minC: 6, maxC: 15, rainMm: 0, maxWindKmh: 20 }] })));
    vi.stubGlobal('fetch', fetchMock);
    const f = await openForecast();
    expect(within(f).getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Day', 'Temp', 'Rain', 'Wind']);
    expect(within(f).getAllByRole('cell').map((c) => c.textContent)).toEqual(['5–14°', '6.4', '49']);
    expect(f.textContent).toContain('Rain in mm, wind in km/h');
    expect(f.textContent).toContain('5 h ago');
    expect(within(f).getByRole('link', { name: 'Weather data: MET Norway' }).getAttribute('href'))
      .toBe('https://creativecommons.org/licenses/by/4.0/');
    expect(f.textContent).toContain('converted and summarised');
    await fireEvent.click(screen.getByRole('button', { name: 'Update forecast' }));
    expect(fetchMock).toHaveBeenCalled();
    expect(await within(f).findByText('6–15°')).toBeTruthy();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("names the height the shown forecast was asked at, and never shows one asked at another height", async () => {
    // Review Focus 3: saved at 1,700 m before Cape Town moved to 1,000 m. The key holds the height,
    // so that one is not Cape Town's forecast now.
    currentRegion.set(regionById('cape-town'));
    const old = regionForecastKey({ ...regionById('cape-town'), forecastHeightM: 1700 });
    localStorage.setItem(`kaapspoor.forecast.${old}`, JSON.stringify({ key: old, fetchedAt: Date.now() - 3600_000, altitudeM: 1700, hours: [],
      days: [{ date: '2099-01-01', minC: 1, maxC: 2, rainMm: 0, maxWindKmh: 1 }] }));
    const key = regionForecastKey(regionById('cape-town'));
    expect(key).not.toBe(old);
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const f = screen.getByRole('region', { name: 'Forecast' });
    expect(f.textContent).toContain('Cape Town, at about 1,000 m');
    expect(within(f).queryByRole('table')).toBeNull();
  });

  it("with no saved forecast, names the region's own height", async () => {
    currentRegion.set(regionById('cape-town'));
    localStorage.removeItem('kaapspoor.forecast.cape-town');
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('region', { name: 'Forecast' }).textContent).toContain('Cape Town, at about 1,000 m');
  });

  it('says when an update fails, and keeps the saved forecast', async () => {
    localStorage.clear();
    save(3600_000, [{ date: '2020-01-01', minC: 1, maxC: 2, rainMm: 0, maxWindKmh: 1 },
      { date: today(), minC: 7, maxC: 19, rainMm: 0, maxWindKmh: 10 }]);
    vi.stubEnv('VITE_API_BASE_URL', 'http://srv');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
    const f = await openForecast();
    expect(f.textContent).not.toContain('1–2°');
    await fireEvent.click(screen.getByRole('button', { name: 'Update forecast' }));
    expect(await screen.findByText(/No signal: showing the saved one/)).toBeTruthy();
    expect(f.textContent).toContain('7–19°');
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('says so when nothing is saved, and offers an update; an old saved shape counts as nothing', async () => {
    localStorage.clear();
    localStorage.setItem('kaapspoor.forecast.hex-river', JSON.stringify({ regionId: 'hex-river', fetchedAt: Date.now(), heightM: 1700,
      days: [{ date: today(), tmin: 5, tmax: 14, rainMm: 6.4, rainPct: 80, windKmh: 49, gustKmh: 81 }] }));
    const f = await openForecast();
    expect(within(f).queryByRole('table')).toBeNull();
    expect(within(f).getByText('No forecast saved yet.')).toBeTruthy();
    expect(within(f).getByRole('button', { name: 'Update forecast' })).toBeTruthy();
  });
});

describe('MapToolbar search picks under a purpose', () => {
  const route = (id: string, title: string, grade: string | null) => ({ id, title, area: ['table-mountain--x'],
    coords: { lat: -33.96, lon: 18.4, zoom: 14 }, coordsSource: 'line', coordsAccuracyM: null, coordsOsm: null, mentionedPaths: [],
    hasLine: true, grade, gradeSource: grade ? 'mountain-meanders' : null, graded: grade !== null, time: null, heightGain: null,
    isFullEntry: true, source: 'mountain-meanders', difficulty: null });

  async function pickByName(query: string, name: RegExp) {
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await fireEvent.input(screen.getByRole('combobox', { name: 'Search' }), { target: { value: query } });
    await fireEvent.click(screen.getByRole('option', { name }));
  }

  beforeEach(() => vi.mocked(goto).mockClear());

  it('turns the purpose off when the route picked is one it would hide', async () => {
    const { searchCatalog } = await import('$lib/data/search-sources');
    const { clearSelection, selection } = await import('$lib/map/selection');
    searchCatalog.set({ entries: [route('ungraded', 'Ungraded Wander', null) as never], areas: [] });
    setPurposeState({ id: 'scrambles', grades: FULL_RANGE });
    try {
      await pickByName('wander', /Ungraded Wander/);
      await vi.waitFor(() => expect(goto).toHaveBeenCalled());
      const urls = vi.mocked(goto).mock.calls.map((c) => String(c[0]));
      expect(urls.at(-1)).not.toContain('for=');
      expect(get(selection).selectedId).toBe('ungraded');
    } finally {
      clearSelection();
      setPurposeState({ id: null, grades: FULL_RANGE });
      searchCatalog.set({ entries: [], areas: [] });
    }
  });

  it('keeps the purpose when the route picked is one it shows', async () => {
    const { searchCatalog } = await import('$lib/data/search-sources');
    const { clearSelection, selection } = await import('$lib/map/selection');
    const { enterArea } = await import('$lib/map/area-state');
    // In another region with an area entered, so the pick has to navigate (out of the area).
    const hex = { ...route('graded', 'Graded Scramble', '3 ***'), area: ['hex-river'], coords: { lat: -33.4, lon: 19.6, zoom: 14 } };
    searchCatalog.set({ entries: [hex as never], areas: [] });
    setPurposeState({ id: 'scrambles', grades: FULL_RANGE });
    enterArea('table-mountain');
    try {
      await pickByName('graded', /Graded Scramble/);
      await vi.waitFor(() => expect(get(selection).selectedId).toBe('graded'));
      const urls = vi.mocked(goto).mock.calls.map((c) => String(c[0]));
      expect(urls.length).toBeGreaterThan(0);
      for (const u of urls) expect(u).toContain('for=scrambles');
    } finally {
      clearSelection();
      enterArea(null);
      setPurposeState({ id: null, grades: FULL_RANGE });
      searchCatalog.set({ entries: [], areas: [] });
    }
  });
});

describe('MapToolbar search picks', () => {
  it('a route picked in another region is still selected once the region has switched', async () => {
    const { searchCatalog } = await import('$lib/data/search-sources');
    const { selection, clearSelection } = await import('$lib/map/selection');
    const hex = { id: 'hex-1', title: 'Pells Hut to Waaihoek', area: ['hex-river'], coords: { lat: -33.4, lon: 19.6, zoom: 14 },
      coordsSource: 'line', coordsAccuracyM: null, coordsOsm: null, mentionedPaths: [], hasLine: true, grade: null, gradeSource: null,
      graded: false, time: null, heightGain: null, isFullEntry: true, source: 'kaapspoor', difficulty: null };
    searchCatalog.set({ entries: [hex as never], areas: [] });
    // What the map does on a region switch: it drops the old region's selection.
    const stop = currentRegion.subscribe(() => clearSelection());
    try {
      render(MapToolbar);
      await fireEvent.click(screen.getByRole('button', { name: 'Search' }));
      await fireEvent.input(screen.getByRole('combobox', { name: 'Search' }), { target: { value: 'waaihoek' } });
      await fireEvent.click(screen.getByRole('option', { name: /Pells Hut to Waaihoek/ }));
      await vi.waitFor(() => expect(get(selection).selectedId).toBe('hex-1'));
      expect(get(currentRegion).id).toBe('hex-river');
    } finally {
      stop();
      clearSelection();
      searchCatalog.set({ entries: [], areas: [] });
    }
  });
});

describe('MapToolbar friends row', () => {
  afterEach(async () => (await import('$lib/account/session')).configureSession({ baseUrl: null }));
  const request = (n: number) => ({ id: `r${n}`, sentAt: '2026-12-21T10:00:00Z',
    person: { id: `p${n}`, displayName: `P${n}`, initials: 'P', mutualFriends: 0, relation: 'REQUEST_RECEIVED' as const } });
  // The overview as the server gives it, through the real friends store.
  async function load(body: unknown, news: unknown[] = [], accepted: unknown[] = []) {
    const { configureSession, restoreSession } = await import('$lib/account/session');
    const { refreshFriends } = await import('$lib/friends/friends');
    const { refreshNews } = await import('$lib/friends/news');
    const user = { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const };
    const saved = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user };
    configureSession({ storage: { load: () => saved, save: () => {}, clear: () => {} }, baseUrl: 'http://srv',
      fetch: (async (r: Request) => new Response(JSON.stringify(r.url.endsWith('/activity/hikes') ? news : r.url.endsWith('/activity/friends') ? { answers: [], accepted } : body), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch });
    restoreSession();
    await refreshFriends();
    await refreshNews();
  }
  const rows = (incoming: ReturnType<typeof request>[]) => ({ friends: [], incoming, outgoing: [] });

  it('has a Friends row above My tracks, with no dot when nothing is waiting', async () => {
    await load(rows([]));
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const items = screen.getAllByRole('menuitem');
    const friends = screen.getByRole('menuitem', { name: 'Friends' });
    expect(friends.getAttribute('href')).toMatch(/\/friends$/);
    expect(items.indexOf(friends)).toBe(items.indexOf(screen.getByRole('menuitem', { name: 'My tracks' })) - 1);
    expect(friends.querySelector('.dot')).toBeNull();
  });

  it("has a Places you've been row under My tracks", async () => {
    await load(rows([]));
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const items = screen.getAllByRole('menuitem');
    const been = screen.getByRole('menuitem', { name: "Places you've been" });
    expect(been.getAttribute('href')).toMatch(/\/been$/);
    expect(items.indexOf(been)).toBe(items.indexOf(screen.getByRole('menuitem', { name: 'My tracks' })) + 1);
  });

  it('shows a dot, and says how many new requests, when some are waiting', async () => {
    await load(rows([request(1), request(2)]));
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const friends = screen.getByRole('menuitem', { name: 'Friends, 2 new requests' });
    expect(friends.querySelector('.dot')).not.toBeNull();
    await load(rows([request(1)]));
    expect(await screen.findByRole('menuitem', { name: 'Friends, 1 new request' })).toBeTruthy();
  });

  it('shows the dot for news on your hikes too, and says so', async () => {
    const news = (n: number) => ({ hikeId: `h${n}`, title: 'Tokai loop', routeId: null, newReactions: 1, newComments: 0, shared: true, reactionCount: 0, commentCount: 0, people: [] });
    await load(rows([]), [news(1)]);
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('menuitem', { name: 'Friends, news on 1 hike' }).querySelector('.dot')).not.toBeNull();
    await load(rows([request(1), request(2)]), [news(1), news(2)]);
    expect(await screen.findByRole('menuitem', { name: 'Friends, 2 new requests, news on 2 hikes' })).toBeTruthy();
  });

  it('shows the dot when a request was accepted, and says so', async () => {
    const yes = (n: number, seen = false) => ({ person: { ...request(n).person, relation: 'FRIEND' }, seen });
    await load(rows([]), [], [yes(1), yes(2, true)]);
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('menuitem', { name: 'Friends, 1 request accepted' }).querySelector('.dot')).not.toBeNull();
    await load(rows([request(3)]), [], [yes(1), yes(2)]);
    expect(await screen.findByRole('menuitem', { name: 'Friends, 1 new request, 2 requests accepted' })).toBeTruthy();
  });

  it('has your profile above Friends, once signed in', async () => {
    const { configureSession, restoreSession } = await import('$lib/account/session');
    const { unmount } = render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.queryByRole('menuitem', { name: 'Your profile' })).toBeNull();
    unmount();
    const s = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user: { id: 'u1', displayName: 'T', initials: 'T', role: 'USER' as const } };
    configureSession({ baseUrl: null, storage: { load: () => s, save: () => {}, clear: () => {} } });
    restoreSession();
    try {
      render(MapToolbar);
      await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      const items = screen.getAllByRole('menuitem').map((x) => x.textContent?.trim());
      expect(items.indexOf('Your profile')).toBe(items.indexOf('Friends') - 1);
      expect(screen.getByRole('menuitem', { name: 'Your profile' }).getAttribute('href')).toBe('/profile');
    } finally {
      configureSession({ baseUrl: null });
    }
  });
});
