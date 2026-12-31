import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { get } from 'svelte/store';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import 'fake-indexeddb/auto';
import type { RouteIndexEntry } from '$lib/data/types';
import type { AreaDef } from '$lib/data/area-map';

const h = vi.hoisted(() => ({
  page: { url: new URL('http://localhost/'), state: {} as Record<string, unknown> },
  goto: vi.fn(async (_url: string, _opts?: unknown) => {}),
  session: null as unknown as import('svelte/store').Writable<Record<string, unknown> | null>,
  stored: null as Record<string, unknown> | null,
  sheet: null as { onfinished: (id: string, done: unknown) => void } | null,
  restoreHike: vi.fn(),
  setPeek: vi.fn(),
  finishAnyHike: vi.fn(async (_id: string, _answer: unknown): Promise<{ passed: unknown[]; plan: unknown }> => ({ passed: [], plan: null }))
}));

vi.mock('$app/state', () => ({ page: h.page }));
vi.mock('$app/navigation', () => ({ goto: h.goto, afterNavigate: () => {} }));
vi.mock('$lib/hike/session.svelte', async () => {
  const { writable, get } = await import('svelte/store');
  h.session = writable(null);
  h.restoreHike.mockImplementation((id: string) => {
    if (h.stored?.hikeId !== id) return false;
    h.session.set(h.stored);
    return true;
  });
  h.setPeek.mockImplementation((on: boolean) => {
    const s = get(h.session);
    if (s) h.session.set({ ...s, peek: on });
  });
  h.finishAnyHike.mockImplementation(async () => {
    const plan = get(h.session)?.plan;
    h.session.set(null);
    return { passed: [{ id: 'b', name: 'Breakfast Rock', kind: 'viewpoint', at: Date.now(), alongM: 2420 }], plan };
  });
  return {
    hikeSession: h.session, pausedWords: writable(null),
    restoreHike: h.restoreHike,
    setPeek: h.setPeek,
    finishAnyHike: h.finishAnyHike,
    onFix: vi.fn(),
    onFixes: vi.fn(),
    dismissNotice: vi.fn()
  };
});
// The real sheet, with what the page gave it kept for a test to call.
vi.mock('$lib/components/EndHikeSheet.svelte', async (original) => {
  const real = (await original<{ default: (anchor: unknown, props: unknown) => unknown }>()).default;
  return { default: (anchor: unknown, props: never) => { h.sheet = props; return real(anchor, props); } };
});
vi.mock('$lib/hike/turnaround', () => ({ turnaroundLine: () => null }));

import Page from './+page.svelte';
import { closeCard, infoCard, showCard } from '$lib/map/info-card';
import { currentRegion, regionById } from '$lib/map/region';
import { clearSelection, selection, setSelected } from '$lib/map/selection';
import { whatsHere } from '$lib/map/whats-here';
import { replaceAll, visibleHikes } from '$lib/journal/store';

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const entries: RouteIndexEntry[] = [
  { id: 'tm-aw-blind-gully', title: 'Blind Gully', area: ['Table-Mountain', 'atlantic-west'],
    coords: { lat: -33.97, lon: 18.39, zoom: 15 }, coordsSource: 'crawl', coordsAccuracyM: null, coordsOsm: null,
    mentionedPaths: [], hasLine: false,
    grade: '3 ***', gradeSource: 'label', graded: true, time: null, heightGain: null, isFullEntry: true, source: 'mountain-meanders', difficulty: null }
];
const areas: AreaDef[] = [
  { id: 'table-mountain', name: 'Table Mountain', short: 'Table Mountain', parent: null, color: '#9c5b3c', overview: 'The mountain.', popular: [] }
];

const progress = {
  phase: 'out', doneM: 2100, leftM: 1400, leftLabel: 'to the turnaround', alongM: 2100, furthestM: 2100,
  joinedAtM: 0, offM: 5, off: false, toStart: null, toRoute: null, turnedNow: false, status: null, fallCount: 0
};
const item = { id: 'b', name: 'Breakfast Rock', kind: 'viewpoint', own: false, lon: 18.4, lat: -34, alongM: 2420, offM: 5, side: 'left' };
const stored = (over: Record<string, unknown> = {}) => ({
  hikeId: 'h1',
  plan: { source: 'route', routeIds: ['tm-aw-blind-gully'], label: 'Blind Gully', shape: 'one-way', coords: [[18.4, -34, 0], [18.4, -33.9, 0]], regionId: 'cape-town' },
  record: false, startedAt: Date.now(), progress, items: [item],
  notices: { shownIds: [], lastNoticeAtWalkedM: null, passed: [] }, notice: null, crumbs: [], peek: false,
  ...over
});
const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

const at = (url: string) => (h.page.url = new URL(url, 'http://localhost'));

beforeEach(() => {
  h.session.set(null);
  h.stored = stored();
  h.goto.mockClear();
  h.restoreHike.mockClear();
  h.setPeek.mockClear();
  h.finishAnyHike.mockClear();
  closeCard();
  at('/');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  closeCard();
  clearSelection();
  whatsHere.set(null);
});

describe('home page in hiking mode', () => {
  it('with ?hike and a stored session: the strip, the bar, and no toolbar, search, purpose chip or sheet', async () => {
    at('/?hike=h1&for=scrambles');
    render(Page, { data: { entries, areas, areaPages: [] } });
    await waitFor(() => expect(screen.getByRole('navigation', { name: 'Hike' })).toBeTruthy());
    expect(h.restoreHike).toHaveBeenCalledWith('h1');
    expect(screen.getByRole('button', { name: /Breakfast Rock/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Leave / })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Filter' })).toBeNull();
  });

  it('without ?hike, a live session is not hiking mode: planning as ever', async () => {
    h.session.set(h.stored);
    render(Page, { data: { entries, areas, areaPages: [] } });
    await tick();
    expect(h.restoreHike).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Menu' })).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Hike' })).toBeNull();
  });

  it('?hike with no stored session drops the parameter and stays in planning', async () => {
    h.stored = null;
    at('/?hike=gone&for=scrambles');
    render(Page, { data: { entries, areas, areaPages: [] } });
    await waitFor(() => expect(h.goto).toHaveBeenCalled());
    const [url, opts] = h.goto.mock.calls[0];
    expect(url).not.toMatch(/hike=/);
    expect(url).toMatch(/for=scrambles/);
    expect(opts).toMatchObject({ replaceState: true });
    expect(screen.getByRole('button', { name: 'Menu' })).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'Hike' })).toBeNull();
  });

  it('Whole map peeks with the toolbar, keeps the strip, and returns after 30 s without a touch', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    at('/?hike=h1');
    render(Page, { data: { entries, areas, areaPages: [] } });
    await screen.findByRole('navigation', { name: 'Hike' });
    await fireEvent.click(screen.getByRole('button', { name: 'Whole map' }));
    expect(h.setPeek).toHaveBeenLastCalledWith(true);
    await tick();
    expect(screen.getByRole('button', { name: 'Menu' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Breakfast Rock/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back to hike' })).toBeTruthy();

    await vi.advanceTimersByTimeAsync(20_000);
    // A touch on the map starts the time again.
    await fireEvent.pointerDown(screen.getByTestId('map'));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(get(h.session)?.peek).toBe(true);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.setPeek).toHaveBeenLastCalledWith(false);
    await tick();
    expect(screen.queryByRole('button', { name: 'Menu' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Whole map' })).toBeTruthy();
  });

  it('Back to hike returns at once', async () => {
    at('/?hike=h1');
    render(Page, { data: { entries, areas, areaPages: [] } });
    await screen.findByRole('navigation', { name: 'Hike' });
    await fireEvent.click(screen.getByRole('button', { name: 'Whole map' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Back to hike' }));
    expect(h.setPeek).toHaveBeenLastCalledWith(false);
  });

  it('a card open at 30 s holds the peek until it closes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    at('/?hike=h1');
    render(Page, { data: { entries, areas, areaPages: [] } });
    await screen.findByRole('navigation', { name: 'Hike' });
    await fireEvent.click(screen.getByRole('button', { name: 'Whole map' }));
    showCard({ title: 'Somewhere', summary: 'A place.' });
    await vi.advanceTimersByTimeAsync(31_000);
    expect(get(h.session)?.peek).toBe(true);
    closeCard();
    await tick();
    expect(h.setPeek).toHaveBeenLastCalledWith(false);
  });

  it('has no way to Friends while a hike in the address is still being opened, nor in the whole map', async () => {
    const opened = h.stored;
    h.stored = null;
    at('/?hike=h1');
    const view = render(Page, { data: { entries, areas, areaPages: [] } });
    expect(await screen.findByRole('button', { name: 'Layers' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /^Friends/ })).toBeNull();
    h.session.set(opened);
    await fireEvent.click(await screen.findByRole('button', { name: 'Whole map' }));
    expect(screen.getByRole('button', { name: 'Layers' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: /^Friends/ })).toBeNull();
    view.unmount();
  });

  it('the Layers list open at 30 s holds the peek, and closing it leaves 30 s more to look', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    at('/?hike=h1');
    render(Page, { data: { entries, areas, areaPages: [] } });
    await screen.findByRole('navigation', { name: 'Hike' });
    await fireEvent.click(screen.getByRole('button', { name: 'Whole map' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Layers' }));
    await vi.advanceTimersByTimeAsync(31_000);
    expect(get(h.session)?.peek).toBe(true);
    await fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await tick();
    await vi.advanceTimersByTimeAsync(29_000);
    expect(get(h.session)?.peek).toBe(true);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(h.setPeek).toHaveBeenLastCalledWith(false);
  });

  it("a What's here list open at 30 s holds the peek too", async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    at('/?hike=h1');
    render(Page, { data: { entries, areas, areaPages: [] } });
    await screen.findByRole('navigation', { name: 'Hike' });
    await fireEvent.click(screen.getByRole('button', { name: 'Whole map' }));
    whatsHere.set({ hits: [], at: [18.4, -34], open: () => {} });
    await vi.advanceTimersByTimeAsync(31_000);
    expect(get(h.session)?.peek).toBe(true);
    whatsHere.set(null);
    await tick();
    expect(h.setPeek).toHaveBeenLastCalledWith(false);
  });

  it('a route tapped during the peek shows its preview, holds the return, and is let go after', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, json: async () => ({
      ...entries[0], multiDay: undefined, sections: { Overview: 'A gully.' }, description: 'Overview:\nA gully.',
      related: [], attachments: [], photoCount: 0, sourceUrl: 'https://example.invalid/r', segments: [], lineStats: null
    }) }));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    at('/?hike=h1');
    render(Page, { data: { entries, areas, areaPages: [] } });
    await screen.findByRole('navigation', { name: 'Hike' });
    await fireEvent.click(screen.getByRole('button', { name: 'Whole map' }));
    setSelected('tm-aw-blind-gully');
    await tick();
    expect(screen.getByRole('region', { name: 'Route preview' })).toBeTruthy();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(get(h.session)?.peek).toBe(true);
    await fireEvent.click(screen.getByRole('button', { name: 'Close preview' }));
    await tick();
    expect(get(selection).selectedId).toBeNull();
    expect(h.setPeek).toHaveBeenLastCalledWith(false);
  });

  it('a route still selected when the peek ends is let go', async () => {
    at('/?hike=h1');
    render(Page, { data: { entries, areas, areaPages: [] } });
    await screen.findByRole('navigation', { name: 'Hike' });
    await fireEvent.click(screen.getByRole('button', { name: 'Whole map' }));
    setSelected('tm-aw-blind-gully');
    await tick();
    await fireEvent.click(screen.getByRole('button', { name: 'Back to hike' }));
    await tick();
    expect(get(selection).selectedId).toBeNull();
    expect(screen.queryByRole('region', { name: 'Route preview' })).toBeNull();
  });

  it('entering hiking mode lets go of a route selected while planning', async () => {
    setSelected('tm-aw-blind-gully');
    at('/?hike=h1');
    render(Page, { data: { entries, areas, areaPages: [] } });
    await screen.findByRole('navigation', { name: 'Hike' });
    await tick();
    expect(get(selection).selectedId).toBeNull();
  });

  it("an ahead item tapped shows its card short, over the bar, until closed", async () => {
    at('/?hike=h1');
    render(Page, { data: { entries, areas, areaPages: [] } });
    await screen.findByRole('navigation', { name: 'Hike' });
    await fireEvent.click(screen.getByRole('button', { name: /Breakfast Rock/ }));
    const card = await screen.findByRole('dialog', { name: 'Breakfast Rock' });
    expect(norm(card.textContent)).toMatch(/Viewpoint/);
    await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(get(infoCard)).toBeNull();
  });

  const openHike = (finishedAt: string | null = '2026-12-21T09:00:00.000Z') => replaceAll({
    hikes: [{ id: 'h1', routeId: null, title: 'Walk', description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false, date: '2026-12-21',
      notes: '', visibility: 'PRIVATE', notesVisibility: 'PRIVATE', startedAt: '2026-12-21T08:00:00.000Z',
      finishedAt, updatedAt: '', deleted: false, owner: null, pending: false }],
    routeNotes: []
  });

  it("Finish ends the hike, stores its summary and goes to it", async () => {
    await openHike(null);
    at('/?hike=h1');
    render(Page, { data: { entries, areas, areaPages: [] } });
    await screen.findByRole('navigation', { name: 'Hike' });
    await fireEvent.click(screen.getByRole('button', { name: 'End hike' }));
    expect(h.finishAnyHike).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await waitFor(() => expect(h.goto).toHaveBeenCalledWith('/hike?id=h1', expect.objectContaining({ replaceState: true })));
    expect(h.finishAnyHike).toHaveBeenCalledWith('h1', { visibility: 'FRIENDS', at: undefined });
    const summary = get(visibleHikes).find((x) => x.id === 'h1')!.summary!;
    expect(summary.passed.map((p) => p.name)).toEqual(['Breakfast Rock']);
    expect(summary.planned).not.toBeNull();
    // Nothing else navigates away from it: hiking mode's own exit stays out of the way.
    expect(h.goto).toHaveBeenCalledTimes(1);
  });

  it('a second finish, with the hike already over, leaves the places passed alone', async () => {
    await openHike(null);
    at('/?hike=h1');
    let arrive = () => {};
    h.goto.mockImplementationOnce(() => new Promise<void>((r) => { arrive = r; }));
    render(Page, { data: { entries, areas, areaPages: [] } });
    await screen.findByRole('navigation', { name: 'Hike' });
    await fireEvent.click(screen.getByRole('button', { name: 'End hike' }));
    const { onfinished } = h.sheet!;
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await waitFor(() => expect(h.goto).toHaveBeenCalledTimes(1));
    onfinished('h1', { passed: [], plan: null });
    await new Promise((r) => setTimeout(r, 50));
    expect(get(visibleHikes).find((x) => x.id === 'h1')!.summary!.passed.map((p) => p.name)).toEqual(['Breakfast Rock']);
    expect(h.goto).toHaveBeenCalledTimes(1);
    arrive();
  });
});

describe('home page: the top-level list', () => {
  it('a filter that leaves nothing says so, and offers to clear it', async () => {
    currentRegion.set(regionById('hex-river'));
    const hexRoute: RouteIndexEntry = { ...entries[0], id: 'hex-river--pells-perry', title: 'Pells Hut → Perry Refuge',
      area: ['hex-river'], coords: { lat: -33.4, lon: 19.6, zoom: 14 }, coordsSource: 'line', grade: null, graded: false, source: 'kaapspoor' };
    const { unmount } = render(Page, { data: { entries: [hexRoute], areas, areaPages: [] } });
    try {
      await fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
      await fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'done' } });
      expect(await screen.findByText('No routes match these filters.')).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: 'Clear the filter' }));
      expect(await screen.findByRole('link', { name: /Pells Hut → Perry Refuge/ })).toBeTruthy();
      expect(screen.queryByText('No routes match these filters.')).toBeNull();
    } finally {
      unmount();
      currentRegion.set(regionById('cape-town'));
    }
  });
});
