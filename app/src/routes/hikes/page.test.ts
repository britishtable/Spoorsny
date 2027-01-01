import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import type { OldHike } from '$lib/library/move';
import type { SavedTrack } from '$lib/tracks/store';

// The address as SvelteKit's own replaceState leaves it; past its warning about any other way.
const nav = vi.hoisted(() => ({
  goto: vi.fn(async () => {}),
  replaceState: (to: string) => History.prototype.replaceState.call(history, null, '', to)
}));
vi.mock('$app/navigation', () => nav);
const native = vi.hoisted(() => ({ NATIVE: false }));
vi.mock('$lib/native/flag', () => native);
// The writes to the map, each held until a test lets it go.
const map = vi.hoisted(() => ({ calls: [] as unknown[][], release: [] as ((fail?: Error) => void)[] }));
vi.mock('$lib/library/store', async (original) => {
  const held = (name: string) => (...args: unknown[]) => new Promise<void>((ok, no) => {
    map.calls.push([name, ...args]);
    map.release.push((fail) => (fail ? no(fail) : ok()));
  });
  return { ...(await original<typeof import('$lib/library/store')>()), setOnMap: held('set'), showOnMap: held('show'), hideAll: held('hide') };
});

import Page from './+page.svelte';
import { hikeOf, trackOf } from '$lib/library/fixtures';
import { journalLoaded, journalUnreadable, viewer } from '$lib/journal/store';
import { trackRequest } from '$lib/tracks/request';
import { loadTracks } from '$lib/tracks/store';
import { clearLibrary, seed } from '$lib/library/seed-fixtures';
import { failMove, movedAgain } from '$lib/library/failed-move-fixture';

/** What the end of the list tells its watcher. */
let near: (() => void)[] = [];
globalThis.IntersectionObserver = class {
  constructor(private told: (seen: { isIntersecting: boolean }[]) => void) {}
  observe() { near.push(() => this.told([{ isIntersecting: true }])); }
  disconnect() {}
} as unknown as typeof IntersectionObserver;

async function open(hikes: OldHike[], tracks: SavedTrack[] = [], search = '') {
  await clearLibrary();
  await seed(hikes, tracks);
  nav.replaceState(`/hikes${search}`);
  const page = render(Page);
  await vi.waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
  return page;
}
const rows = () => screen.queryAllByTestId('hike-row');
const eye = (title: string) => screen.queryByRole<HTMLButtonElement>('button', { name: `Show ${title} on the map` });

const walk = hikeOf({ id: 'walk', title: 'The walk', trackId: 't1', visibility: 'FRIENDS', startedAt: '2026-12-01T08:00:00Z', finishedAt: '2026-12-01T10:00:00Z' });
const other = hikeOf({ id: 'other', title: 'The other', trackId: 't2', date: '2026-11-02' });
const line = trackOf({ id: 't1', measuredOn: 3 });

beforeEach(async () => {
  journalLoaded.set(true);
  viewer.set(null);
  native.NATIVE = false;
  nav.goto.mockClear();
  trackRequest.set(null);
  map.calls = [];
  map.release = [];
  near = [];
  vi.stubGlobal('fetch', async () => { throw new TypeError('no signal'); });
  await clearLibrary();
  await loadTracks();
});

describe('Hikes', () => {
  it('does not say there are none where they could not be read', async () => {
    journalLoaded.set(false);
    journalUnreadable.set(true);
    render(Page);
    expect((await screen.findByRole('alert')).textContent).toBe("The hikes here couldn't be read. Close Spoorsny and open it again.");
    expect(screen.queryByText(/No hikes yet/)).toBeNull();
    journalUnreadable.set(false);
  });

  it('opens with no signal, a line still to download a plain mark, said so, its eye off', async () => {
    await open([walk, other], [line, trackOf({ id: 't2', needsFile: true, segments: [], measuredOn: 3 })]);
    const [first, second] = rows();
    expect(first.querySelector('.shape:not(.none) path')).toBeTruthy();
    expect(first.textContent).not.toContain('Downloading…');
    expect(second.querySelector('.shape.none')).toBeTruthy();
    expect(second.textContent).toContain('Downloading…');
    expect(eye('The walk')!.disabled).toBe(false);
    expect(eye('The other')!.disabled).toBe(true);
  });

  it('gives a hike with no line a plain mark and no eye, and keeps the list when a date is none', async () => {
    await open([hikeOf({ id: 'by-hand', title: 'By hand', date: '2025-13-45' })]);
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain('2025-13-45');
    expect(rows()[0].querySelector('.shape.none')).toBeTruthy();
    expect(eye('By hand')).toBeNull();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Show these on the map' }).disabled).toBe(true);
  });

  it("does nothing on a second tap of an eye while the first is being written, and waits before another's", async () => {
    await open([walk, other], [line, trackOf({ id: 't2', measuredOn: 3 })]);
    await fireEvent.click(eye('The walk')!);
    await fireEvent.click(eye('The walk')!);
    await fireEvent.click(eye('The other')!);
    expect(map.calls).toEqual([['set', 't1', true]]);
    map.release[0]();
    await vi.waitFor(() => expect(map.calls).toEqual([['set', 't1', true], ['set', 't2', true]]));
    await fireEvent.click(eye('The walk')!);
    map.release[1]();
    await vi.waitFor(() => expect(map.calls).toHaveLength(3));
  });

  it('puts the lines listed on the map and then goes there, or says it could not and stays', async () => {
    await open([walk, other], [line, trackOf({ id: 't2', measuredOn: 3 })], '?q=other');
    expect(rows()).toHaveLength(1);
    const show = screen.getByRole('button', { name: 'Show these on the map' });
    await fireEvent.click(show);
    await vi.waitFor(() => expect(map.calls).toEqual([['show', ['t2']]]));
    expect(nav.goto).not.toHaveBeenCalled();
    map.release[0](new Error('full'));
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't change the map. Try again.");
    expect(get(trackRequest)).toBeNull();
    expect(nav.goto).not.toHaveBeenCalled();
    await fireEvent.click(show);
    await vi.waitFor(() => expect(map.calls).toHaveLength(2));
    map.release[1]();
    await vi.waitFor(() => expect(nav.goto).toHaveBeenCalledWith('/'));
    expect(get(trackRequest)).toEqual({ ids: ['t2'] });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('offers the hikes shared with everyone only when there are some', async () => {
    const page = await open([walk], [line]);
    expect(screen.queryByRole('button', { name: 'Everyone' })).toBeNull();
    page.unmount();
    await open([walk, { ...other, trackId: null, visibility: 'PUBLIC', shareConfirmed: true }], [line]);
    await fireEvent.click(screen.getByRole('button', { name: 'Everyone' }));
    expect(rows().map((r) => r.textContent)).toEqual([expect.stringContaining('The other')]);
    expect(location.search).toBe('?who=PUBLIC');
  });

  it('keeps what is asked in the address, and reads it back', async () => {
    const { unmount } = await open([walk, other]);
    await fireEvent.click(screen.getByRole('radio', { name: 'Area' }));
    await fireEvent.change(screen.getByRole('combobox', { name: 'Sort' }), { target: { value: 'longest' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Only you' }));
    expect(location.search).toBe('?group=area&sort=longest&who=PRIVATE');
    unmount();
    await open([walk, other], [], location.search);
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Area' }).checked).toBe(true);
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Sort' }).value).toBe('longest');
    // The one area there is is open.
    expect(rows().map((r) => within(r).getByRole('link').getAttribute('href'))).toEqual(['/hike?id=other']);
    await fireEvent.click(screen.getByRole('button', { name: 'All' }));
    expect(location.search).toBe('?group=area&sort=longest');
  });

  it('says so when nothing matches, with a way back to every hike', async () => {
    await open([walk], [], '?q=nowhere');
    expect(screen.getByText('No hikes match.')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Show every hike' }));
    expect(rows()).toHaveLength(1);
    expect(location.search).toBe('');
  });

  it('folds areas until a search, which opens them, and keeps one folded by hand folded', async () => {
    await open([walk, other], [line, trackOf({ id: 't2', bbox: [19.2, -32.43, 19.21, -32.42], measuredOn: 3 })], '?group=area');
    expect(rows()).toHaveLength(0);
    const search = screen.getByRole('searchbox');
    await fireEvent.input(search, { target: { value: 'the' } });
    expect(rows()).toHaveLength(2);
    await fireEvent.click(screen.getByText('Cederberg', { selector: 'summary *' }));
    expect(rows()).toHaveLength(1);
    await fireEvent.input(search, { target: { value: '' } });
    expect(rows()).toHaveLength(0);
  });

  it('draws sixty rows, and sixty more each time their end comes near, across the months', async () => {
    await open(Array.from({ length: 130 }, (_, i) => hikeOf({ id: `h${i}`, date: `2026-${String((i % 12) + 1).padStart(2, '0')}-01` })));
    expect(rows()).toHaveLength(60);
    near.at(-1)!();
    await vi.waitFor(() => expect(rows()).toHaveLength(120));
    near.at(-1)!();
    await vi.waitFor(() => expect(rows()).toHaveLength(130));
  });

  it.each([[true, 'Record', 'one you recorded, or'], [false, 'Open the map', 'one you recorded in the app, or']])(
    'with none says what a hike is; in the app build (%s) offers %s', async (app, label, words) => {
      native.NATIVE = app;
      await open([]);
      expect(screen.getByText(/^No hikes yet\./).textContent).toContain(words);
      expect(screen.getByText(/^No hikes yet\./).textContent).toContain("from a route's page");
      expect(screen.getByRole('link', { name: label }).getAttribute('href')).toBe('/');
    });

  it('the pages say the update could not be finished, and offer Try again and Export everything', async () => {
    await failMove([walk], [line]);
    render(Page);
    expect(await screen.findByRole('heading', { name: 'The update could not be finished' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Export everything' })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/No hikes yet|Loading/);
    // Tried again and done, the hikes are there with their lines, read by the app's own start.
    /** Everything the page has said since the retry. */
    const said: string[] = [];
    const watch = new MutationObserver(() => said.push(`${document.body.textContent}${document.querySelector('.shape.none') ? ' without its line' : ''}`));
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    await movedAgain(() => fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
    await vi.waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0].textContent).toContain('The walk');
    await vi.waitFor(() => expect(rows()[0].querySelector('.shape:not(.none) path')).toBeTruthy());
    expect(screen.queryByText('The update could not be finished')).toBeNull();
    watch.disconnect();
    // Never listed without its line, as one still to download is.
    expect(said.filter((t) => /No hikes yet|without its line/.test(t))).toEqual([]);
  });

  // Last: the route list, once read, is kept for the tests after it.
  it("names a hike by its route and puts it in the route's region, by the route's former id too", async () => {
    const index = [{ id: 'west-coast--strandveld', title: 'Strandveld trail', coords: { lat: -32.42, lon: 19.2, zoom: 14 } }];
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify(index), { headers: { 'content-type': 'application/json' } }));
    await open([hikeOf({ id: 'on-route', title: '', routeId: 'osm-21444266' })]);
    await vi.waitFor(() => expect(rows()[0].textContent).toContain('Strandveld trail'));
    expect(rows()[0].textContent).toContain('Cederberg · Only you');
    expect(screen.getByRole('button', { name: 'Cederberg' })).toBeTruthy();
  });
});

it('says at the top which hike was not deleted, and why', async () => {
  await open([walk, other], [line]);
  const { applyServerHike, hikes } = await import('$lib/journal/store');
  await applyServerHike({ ...get(hikes).get('walk')!, notTaken: 'deletion' });
  const said = await screen.findByText(/This hike wasn't deleted/);
  expect(said.textContent).toBe("The walk: This hike wasn't deleted, because another of your phones has joined it to its recording since: deleting it again deletes both.");
  expect(within(said).getByRole('link').getAttribute('href')).toBe('/hike?id=walk');
});
