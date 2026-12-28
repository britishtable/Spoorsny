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
import 'fake-indexeddb/auto';
import { FORGOTTEN_AFTER_MS, finishHike, journalLoaded, replaceAll, setClockForTests, startHike, viewer } from '$lib/journal/store';
import { applyServerVisit, loadVisits, resetVisitsForTests, tickByHand, visitRecords } from '$lib/visits/store';
import { configureSession, restoreSession } from '$lib/account/session';
import type { Hike } from '$lib/data/types';
import { sayStillOn } from '$lib/journal/forgotten';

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

beforeEach(() => {
  currentRegion.set(regionById('cape-town'));
  // As once the app has read the phone.
  journalLoaded.set(true);
});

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

  describe('on a hike started the ordinary way, with no hike session', () => {
    const friends = () => screen.queryByRole('link', { name: /^Friends/ });
    const started = Date.parse('2026-12-20T06:00:00.000Z');
    const at = (ms: number) => setClockForTests(() => new Date(started + ms).toISOString());
    beforeEach(async () => {
      localStorage.clear();
      at(0);
      await replaceAll({ hikes: [], routeNotes: [] });
    });
    afterEach(async () => {
      setClockForTests(null);
      await replaceAll({ hikes: [], routeNotes: [] });
    });

    it('has nothing social until the hike is finished, and Layers has the corner', async () => {
      render(MapToolbar);
      expect(friends()).toBeTruthy();
      const h = await startHike('r9');
      await vi.waitFor(() => expect(friends()).toBeNull());
      const right = screen.getByRole('button', { name: 'Layers' }).closest('.right')!;
      expect(right.classList.contains('under')).toBe(false);
      expect(right.classList.contains('beside')).toBe(false);
      await finishHike(h.id, { visibility: 'FRIENDS' });
      await vi.waitFor(() => expect(friends()).toBeTruthy());
      expect(right.classList.contains('under')).toBe(true);
    });

    it('has nothing of Friends until the hikes on the phone have been read, and Layers waits where it will be', async () => {
      journalLoaded.set(false);
      try {
        render(MapToolbar);
        expect(friends()).toBeNull();
        const right = screen.getByRole('button', { name: 'Layers' }).closest('.right')!;
        expect(right.classList.contains('under')).toBe(true);
        journalLoaded.set(true);
        await vi.waitFor(() => expect(friends()).toBeTruthy());
        expect(right.classList.contains('under')).toBe(true);
      } finally {
        journalLoaded.set(true);
      }
    });

    it('has Friends back once the hike looks forgotten, until the hiker says it is still on', async () => {
      const h = await startHike('r9');
      at(FORGOTTEN_AFTER_MS + 60_000);
      render(MapToolbar);
      expect(friends()).toBeTruthy();
      sayStillOn(h.id);
      await tick();
      expect(friends()).toBeNull();
    });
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

  it('moves the focus to the menu button when Layers goes from under it, and leaves it alone elsewhere', async () => {
    const spy = width(308, 252);
    try {
      render(MapToolbar);
      const layers = () => screen.getByRole('button', { name: 'Layers' });
      const menuButton = screen.getByRole('button', { name: 'Menu' });
      const go = async (top: number) => { mapButtonsTop.set(top); await tick(); };
      layers().focus();
      await go(91);
      expect(document.activeElement).toBe(menuButton);
      await go(278);
      await fireEvent.click(layers());
      screen.getByRole('switch', { name: '3D terrain' }).focus();
      await go(91);
      expect(document.activeElement).toBe(menuButton);
      await go(278);
      const friends = screen.getByRole('link', { name: 'Friends' });
      friends.focus();
      await go(91);
      expect(document.activeElement).toBe(friends);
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

  it('asks about a track not saved before a free walk, then starts it', async () => {
    vi.mocked(goto).mockClear();
    fw.start.mockReset().mockResolvedValueOnce({ unsaved: true }).mockResolvedValueOnce({ hikeId: 'hike-9' });
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Free walk in hiking mode' }));
    const ask = await screen.findByRole('dialog', { name: 'You have an unsaved track' });
    expect(vi.mocked(goto)).not.toHaveBeenCalled();
    const [clear] = within(ask).getAllByRole('button', { name: 'Clear' });
    await fireEvent.click(clear);
    await vi.waitFor(() => expect(clear.getAttribute('aria-disabled')).toBe('false'), { timeout: 2000 });
    await fireEvent.click(clear);
    await vi.waitFor(() => expect(vi.mocked(goto)).toHaveBeenCalledWith(expect.stringMatching(/\/\?hike=hike-9$/)));
    expect(screen.queryByRole('dialog', { name: 'You have an unsaved track' })).toBeNull();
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

  // A saved forecast for Hex River, with today's date: a past day is rightly hidden as gone.
  function saveForecast() {
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const key = regionForecastKey(regionById('hex-river'));
    localStorage.setItem(`kaapspoor.forecast.${key}`, JSON.stringify({ key, fetchedAt: Date.now(), altitudeM: 1700, hours: [],
      days: [{ date: today, minC: 5, maxC: 14, rainMm: 6.4, maxWindKmh: 49 }] }));
  }

  it('gives the forecast as one row, which closes the menu and opens it in full', async () => {
    localStorage.clear();
    saveForecast();
    currentRegion.set(regionById('hex-river'));
    render(MapToolbar);
    const button = screen.getByRole('button', { name: 'Menu' });
    await fireEvent.click(button);
    const line = screen.getByRole('menuitem', { name: /^Forecast:/ });
    expect(line.getAttribute('aria-label')).toBe('Forecast: Today 5–14°, rain 6.4 mm, wind 49 km/h, 1 day');
    expect(line.querySelector('.what')?.textContent).toBe('Forecast, today');
    expect(line.querySelector('.more')?.textContent?.trim()).toBe('1 day');
    // As they are shown, the figures can break only after a comma.
    expect(line.querySelector('.figures')?.textContent).toBe('5–14°, rain\u00a06.4\u00a0mm, wind\u00a049\u00a0km/h');
    expect(within(screen.getByRole('menu')).queryByRole('table')).toBeNull();
    await fireEvent.click(line);
    expect(screen.queryByRole('menu')).toBeNull();
    const panel = screen.getByRole('dialog', { name: 'Forecast' });
    expect(within(panel).getByRole('table')).toBeTruthy();
    expect(panel.contains(document.activeElement)).toBe(true);
    // Closed, the focus is back on the button that led to it.
    await fireEvent.click(within(panel).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await vi.waitFor(() => expect(document.activeElement).toBe(button));
  });

  it("closes one thing at a time on the phone's Back: the menu, then the Layers list under it", async () => {
    const back = () => window.dispatchEvent(new Event('kaapspoor:back', { cancelable: true }));
    const { unmount } = render(MapToolbar);
    const button = screen.getByRole('button', { name: 'Menu' });
    await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
    await fireEvent.click(button);
    expect(back()).toBe(false);
    await vi.waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(document.activeElement).toBe(button);
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy();
    expect(back()).toBe(false);
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'Done' })).toBeNull());
    expect(back()).toBe(true);
    await fireEvent.click(button);
    unmount();
    expect(back()).toBe(true);
  });

  it("closes the region list on the phone's Back, back to its button", async () => {
    const back = () => window.dispatchEvent(new Event('kaapspoor:back', { cancelable: true }));
    render(MapToolbar);
    const chip = screen.getByRole('button', { name: /^Region:/ });
    await fireEvent.click(chip);
    expect(back()).toBe(false);
    await vi.waitFor(() => expect(screen.queryByRole('menu', { name: 'Region' })).toBeNull());
    expect(document.activeElement).toBe(chip);
    expect(back()).toBe(true);
  });

  it("closes the forecast on the phone's Back before the Layers list it was opened over", async () => {
    const back = () => window.dispatchEvent(new Event('kaapspoor:back', { cancelable: true }));
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    await fireEvent.click(screen.getByRole('menuitem', { name: /^Forecast:/ }));
    expect(back()).toBe(false);
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy();
  });

  it('says in the menu when no forecast is saved', async () => {
    localStorage.clear();
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(screen.getByRole('menuitem', { name: 'Forecast: No forecast saved' })).toBeTruthy();
  });

  it('gathers what you have walked as your record, and leaves Friends to the corner', async () => {
    const { configureSession, restoreSession } = await import('$lib/account/session');
    const rows = () => within(screen.getByRole('group', { name: 'Your record' })).getAllByRole('menuitem')
      .map((x) => [x.textContent?.trim(), x.getAttribute('href')]);
    const own = [['My tracks', '/tracks'], ["Places you've been", '/been']];
    const { unmount } = render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(rows()).toEqual(own);
    expect(screen.queryByRole('menuitem', { name: /^Friends/ })).toBeNull();
    unmount();
    const s = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user: { id: 'u1', displayName: 'T', initials: 'T', role: 'USER' as const } };
    configureSession({ baseUrl: null, storage: { load: () => s, save: () => {}, clear: () => {} } });
    restoreSession();
    try {
      render(MapToolbar);
      await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
      expect(rows()).toEqual([['Your hikes', '/profile'], ...own]);
      expect(screen.queryByRole('menuitem', { name: /^Friends/ })).toBeNull();
      expect(screen.queryByRole('menuitem', { name: 'Your profile' })).toBeNull();
    } finally {
      configureSession({ baseUrl: null });
    }
  });

  it('keeps the menu in order: what matters on the mountain, your record, then the app itself', async () => {
    localStorage.clear();
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    const items = [...screen.getByRole('menu').querySelectorAll('[role^="menuitem"]')];
    expect(items.map((x) => x.textContent?.trim().replace(/\s+/g, ' '))).toEqual(['Emergency', 'Forecast No forecast saved', 'Battery saver',
      'Free walk in hiking mode', 'My tracks', "Places you've been", 'Settings', 'Account', 'Contour Golf a map-reading game']);
  });
});

describe("the counts at the end of the menu's rows", () => {
  const user = { id: 'u1', displayName: 'T', initials: 'T', role: 'USER' as const };
  const hike = (id: string, over: Partial<Hike> = {}): Hike => ({
    id, routeId: null, title: id, description: '', hideEnds: true, trackId: null, date: '2026-07-14', notes: '', visibility: 'FRIENDS',
    notesVisibility: 'PRIVATE', startedAt: '2026-07-14T05:00:00Z', finishedAt: '2026-07-14T09:00:00Z', updatedAt: '2026-07-14T09:00:00Z',
    deleted: false, owner: 'u1', pending: false, ...over
  });
  const fetched = vi.fn(async () => { throw new Error('no signal'); });
  const row = (name: string) => screen.getByRole('menuitem', { name });

  beforeEach(async () => {
    localStorage.clear();
    fetched.mockClear();
    vi.stubGlobal('fetch', fetched);
    await resetVisitsForTests();
    const s = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user };
    configureSession({ baseUrl: null, storage: { load: () => s, save: () => {}, clear: () => {} } });
    restoreSession();
    viewer.set('u1');
  });
  afterEach(async () => {
    for (const v of get(visitRecords)) await applyServerVisit(v.id, () => null);
    await replaceAll({ hikes: [], routeNotes: [] });
    viewer.set(null);
    configureSession({ baseUrl: null });
    vi.unstubAllGlobals();
  });

  it('are what this phone holds, read with their row, and nothing is asked of the network', async () => {
    await replaceAll({ hikes: [
      hike('a'), hike('b'), hike('by-hand', { startedAt: null, finishedAt: null }),
      // Not walked, gone, or somebody else's.
      hike('under-way', { finishedAt: null }), hike('to-come', { startedAt: null, finishedAt: null, date: '2999-01-01' }),
      hike('gone', { deleted: true }), hike('theirs', { owner: 'u2' })
    ], routeNotes: [] });
    // Two ticks of one place are one place.
    const when = { visitedOn: null, description: '', visibility: 'PRIVATE' as const };
    const hut = await tickByHand('cape-town/hut', when);
    await tickByHand('cape-town/peak', when);
    await applyServerVisit('by-hike', () => ({ ...hut, id: 'by-hike', hikeId: 'a', visibility: null }));
    // As when the app has just been opened: still on the phone, not yet read.
    await resetVisitsForTests();
    expect(get(visitRecords)).toEqual([]);
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    expect(row('Your hikes, 3').querySelector('.hint')?.textContent).toBe('3');
    await vi.waitFor(() => expect(row("Places you've been, 2").querySelector('.hint')?.textContent).toBe('2'));
    expect(screen.getByRole('group', { name: 'Your record' }).querySelectorAll('.hint')).toHaveLength(2);
    expect(fetched).not.toHaveBeenCalled();
  });

  it('are left out when there is nothing to count', async () => {
    render(MapToolbar);
    await fireEvent.click(screen.getByRole('button', { name: 'Menu' }));
    await loadVisits();
    await tick();
    expect(row('Your hikes').textContent?.trim()).toBe('Your hikes');
    expect(row("Places you've been").textContent?.trim()).toBe("Places you've been");
    expect(screen.getByRole('group', { name: 'Your record' }).querySelector('.hint')).toBeNull();
    expect(fetched).not.toHaveBeenCalled();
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
