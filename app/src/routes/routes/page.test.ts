import { render, screen, fireEvent, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';

const h = vi.hoisted(() => ({ native: false, goto: vi.fn(), shareFile: vi.fn(), after: [] as ((nav: { type: string }) => void)[] }));
vi.mock('$lib/native/flag', () => ({ get NATIVE() { return h.native; } }));
vi.mock('$lib/native/export', () => ({ shareFile: h.shareFile }));
vi.mock('$app/navigation', async () => {
  const { onMount } = await import('svelte');
  return { goto: h.goto, afterNavigate: (fn: (nav: { type: string }) => void) => { h.after.push(fn); onMount(() => fn({ type: 'enter' })); } };
});

import Page from './+page.svelte';
import { savedTracks, loadTracks, type SavedTrack } from '$lib/tracks/store';
import { hikes, journalLoaded, viewer } from '$lib/journal/store';
import { failMove, movedAgain } from '$lib/library/failed-move-fixture';
import { hikeOf, trackOf } from '$lib/library/fixtures';
import { addRoutes, applyRoute, ownRouteRecords } from '$lib/library/routes';
import { clearLibrary, seed } from '$lib/library/seed-fixtures';
import { measure } from '$lib/tracks/measure';
import { saDate } from '$lib/journal/sa-date';
import { trackRequest } from '$lib/tracks/request';
import { guidance } from '$lib/map/guidance';
import { ownRoutes } from '$lib/library/store';
import { importOpened, openedTrack } from '$lib/tracks/opened';
import type { ParsedTrack } from '$lib/tracks/gpx';

/** Routes to follow of a file. */
const add = (parsed: ParsedTrack[]) => addRoutes(parsed);
/** A line as it was before the move, with its figures. */
const lineOf = (id: string, t: ParsedTrack, over: Partial<SavedTrack> = {}) => trackOf({ id, ...t, ...measure(t), visible: true, ...over });

const climb: ParsedTrack = {
  name: 'Hex day 2',
  segments: [[[19.3, -33.4, 100, 1_000], [19.3, -33.41, 300, 3_601_000]]],
  marks: []
};
const plan: ParsedTrack = { name: 'Plan', segments: [[[18.4, -33.9, null, null], [18.41, -33.9, null, null]]], marks: [] };
const GPX = `<gpx><trk><name>From a watch</name><trkseg><trkpt lat="-33.9" lon="18.4"/><trkpt lat="-33.91" lon="18.4"/></trkseg></trk></gpx>`;

/** The address as SvelteKit's own navigation leaves it, and the page told of it. */
function go(to: string, type = 'goto') {
  History.prototype.replaceState.call(history, null, '', to);
  for (const fn of h.after) fn({ type });
}
const rows = () => screen.queryAllByTestId('route-row');
const nameOf = () => (screen.getByLabelText('Route name') as HTMLTextAreaElement).value;

async function pick(text: string, name = 'walk.gpx') {
  const file = new File([text], name);
  vi.spyOn(file, 'text').mockResolvedValue(text);
  const input = screen.getByLabelText('Import GPX file') as HTMLInputElement;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await fireEvent.change(input);
}

beforeEach(async () => {
  h.native = false;
  h.after = [];
  h.goto.mockReset().mockImplementation(async (to: string) => { if (to.startsWith('/routes')) go(to); });
  h.shareFile.mockReset().mockResolvedValue(undefined);
  trackRequest.set(null);
  guidance.set(null);
  await loadTracks();
  viewer.set(null);
  journalLoaded.set(true);
  await clearLibrary();
  openedTrack.set(null);
  go('/routes');
});

describe('Routes to follow', () => {
  const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
  const primaries = () => [...document.querySelectorAll('.ks-btn-primary')].filter((b) => !b.closest('[hidden]'));

  it.each([true, false])('with none, says what one is and offers Import GPX; in the app: %s', async (app) => {
    h.native = app;
    const { container } = render(Page);
    await waitFor(() => expect(container.querySelector('.empty p')).toBeTruthy());
    expect(norm(container.querySelector('.empty p')!.textContent)).toMatch(/^No routes to follow yet\. A route to follow is a line you mean to walk/);
    expect(primaries().map((b) => norm(b.textContent))).toEqual(['Import GPX']);
    // The action opens the file picker; the file input stays there to take the file.
    const click = vi.spyOn(screen.getByLabelText('Import GPX file') as HTMLInputElement, 'click').mockImplementation(() => {});
    await fireEvent.click(screen.getByRole('button', { name: 'Import GPX' }));
    expect(click).toHaveBeenCalledOnce();
  });

  it('lists the lines no hike has, and no hike’s, with what each comes to and an eye for the map', async () => {
    const [mine] = await add([climb]);
    await seed([hikeOf({ id: 'h1', trackId: 'walked' })], [lineOf('walked', { ...climb, name: 'Walked' }, { source: 'imported' }), lineOf('recorded', { ...climb, name: 'Recorded' })]);
    render(Page);
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(norm(rows()[0].textContent)).toBe('Hex day 2 1.1 km · 200 m · 1 h 00');
    expect(within(rows()[0]).getByRole('link').getAttribute('href')).toBe(`/routes?id=${mine.id}`);
    expect(rows()[0].querySelector('.shape:not(.none) path')).toBeTruthy();
    expect(primaries().map((b) => norm(b.textContent))).toEqual(['Import GPX']);
    const eye = screen.getByRole('button', { name: 'Show Hex day 2 on the map' });
    expect(eye.getAttribute('aria-pressed')).toBe('true');
    await fireEvent.click(eye);
    await waitFor(() => expect(eye.getAttribute('aria-pressed')).toBe('false'));
    expect(get(savedTracks).find((t) => t.id === mine.id)!.visible).toBe(false);
  });

  it.each([
    [{ held: 'unverified' as const }, 'Verify your email address to keep routes on your account.'],
    [{ held: 'too-many' as const }, 'Too many uploads for now. It will be tried again later.'],
    [{ syncError: "Say how big the line's file is: at most 5 MB." }, 'This file is too big to keep on your account.'],
    [{ syncError: "A route's file can be at most 5 MB." }, 'This file is too big to keep on your account.'],
    [{ syncError: 'Your hikes and routes fill the 200 MB an account can keep. Delete some to add more.' }, 'Your account is full. Delete some to add more.'],
    [{ syncError: 'bbox must be [west, south, east, north].' }, 'The account would not take it.']
  ])('says why the account has not taken a route, in the list and on its page: %o', async (why, says) => {
    const [bad] = await add([climb, plan]);
    await applyRoute(bad.id, (r) => ({ ...r!, ...why }));
    render(Page);
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(within(rows()[0]).getByText(`Couldn't sync: ${says}`)).toBeTruthy();
    expect(within(rows()[1]).queryByText(/Couldn't sync/)).toBeNull();
    go(`/routes?id=${bad.id}`);
    await waitFor(() => expect(nameOf()).toBe('Hex day 2'));
    expect(screen.getByText(`Couldn't sync: ${says}`)).toBeTruthy();
    await applyRoute(bad.id, (r) => { const { syncError: _s, held: _h, ...rest } = r!; return rest; });
    await waitFor(() => expect(screen.queryByText(/Couldn't sync/)).toBeNull());
  });

  it("does not take a hike's line for a route before the hikes are read", async () => {
    await add([climb]);
    journalLoaded.set(false);
    render(Page);
    expect(await screen.findByText('Loading…')).toBeTruthy();
    expect(rows()).toHaveLength(0);
    journalLoaded.set(true);
    await waitFor(() => expect(rows()).toHaveLength(1));
  });

  it("does not open a hike's line", async () => {
    await seed([hikeOf({ id: 'h1', trackId: 't1' })], [lineOf('t1', climb, { source: 'imported' })]);
    go('/routes?id=t1');
    render(Page);
    expect(await screen.findByText(/^No routes to follow yet/)).toBeTruthy();
    expect(screen.queryByLabelText('Route name')).toBeNull();
  });

  it('the pages say the update could not be finished, and offer Try again and Export everything', async () => {
    await failMove([], [lineOf('r1', climb, { source: 'imported' })]);
    render(Page);
    expect(await screen.findByRole('heading', { name: 'The update could not be finished' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Export everything' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Import GPX' })).toBeNull();
    expect(document.body.textContent).not.toMatch(/No routes to follow yet|Loading/);
    // It fails once more, and says so.
    await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect((await screen.findByRole('alert')).textContent).toBe("It still couldn't be finished.");
    /** Everything the page has said since the retry. */
    const said: string[] = [];
    const watch = new MutationObserver(() => said.push(document.body.textContent ?? ''));
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    await movedAgain(() => fireEvent.click(screen.getByRole('button', { name: 'Try again' })));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0].textContent).toContain('Hex day 2');
    watch.disconnect();
    expect(said.filter((t) => /No routes to follow yet/.test(t))).toEqual([]);
  });

  describe('a recording whose hike was deleted', () => {
    /** The deleted hike was made for it, under its id. */
    async function left(over: Partial<SavedTrack> = {}) {
      await seed([hikeOf({ id: 't1', trackId: 't1', title: '', date: null, deleted: true })], [lineOf('t1', climb, over)], ['t1']);
      return get(ownRouteRecords)[0];
    }

    it('is listed, with its eye, and opens as a route does', async () => {
      const t = await left();
      render(Page);
      await waitFor(() => expect(rows()).toHaveLength(1));
      expect(norm(rows()[0].textContent)).toBe('Hex day 2 1.1 km · 200 m · 1 h 00');
      await fireEvent.click(screen.getByRole('button', { name: 'Show Hex day 2 on the map' }));
      await waitFor(() => expect(get(savedTracks)[0].visible).toBe(false));
      go(`/routes?id=${t.id}`);
      await waitFor(() => expect(nameOf()).toBe('Hex day 2'));
      expect(document.querySelector('.profile')).toBeTruthy();
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Follow' }).disabled).toBe(false);
    });

    it('says nothing of a file when its heights are from the map', async () => {
      const t = await left({ heightsFrom: 'map', mapHeights: [[100, 300]] });
      go(`/routes?id=${t.id}`);
      render(Page, { heights: async () => {} });
      await waitFor(() => expect(nameOf()).toBe('Hex day 2'));
      expect(screen.queryByText(/the file had none/)).toBeNull();
    });

    it('is made a new hike by "I walked this", with its times, and the deleted one stays so', async () => {
      const t = await left();
      go(`/routes?id=${t.id}`);
      render(Page);
      await fireEvent.click(await screen.findByRole('button', { name: 'I walked this' }));
      await fireEvent.click(await screen.findByRole('button', { name: 'Save hike' }));
      await waitFor(() => expect(h.goto).toHaveBeenCalled());
      expect(get(hikes).get(t.id)!.deleted).toBe(true);
      expect([...get(hikes).values()].filter((x) => !x.deleted)).toEqual([
        expect.objectContaining({ line: expect.objectContaining({ fileId: t.id }), title: 'Hex day 2', date: '1970-01-01', startedAt: new Date(1_000).toISOString() })
      ]);
      expect(get(ownRoutes)).toEqual([]);
    });

    it('is deleted for good', async () => {
      const t = await left();
      go(`/routes?id=${t.id}`);
      render(Page);
      await fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
      await fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
      await waitFor(() => expect(get(savedTracks)).toEqual([]));
      expect(await screen.findByText(/^No routes to follow yet/)).toBeTruthy();
    });
  });

  it('imports a GPX file and opens the new route', async () => {
    render(Page);
    await pick(GPX);
    await waitFor(() => expect(nameOf()).toBe('From a watch'));
    expect(get(savedTracks).map((t) => [t.name, t.source])).toEqual([['From a watch', 'imported']]);
    // Asked of the map first; here it has none to give.
    expect(await screen.findByText('No heights in this route')).toBeTruthy();
  });

  it('asks the map for the heights of a route that came without any, and shows them', async () => {
    const [t] = await add([plan]);
    const { giveHeights } = await import('$lib/tracks/store');
    const heights = vi.fn(async (id: string) => {
      const size = 2;
      const data = new Uint8ClampedArray(16);
      [250, 400, 250, 400].forEach((m, i) => { const v = (m + 10000) * 10; data.set([(v >> 16) & 255, (v >> 8) & 255, v & 255, 255], i * 4); });
      await giveHeights(id, async () => ({ size, data }));
    });
    go(`/routes?id=${t.id}`);
    render(Page, { heights });
    await waitFor(() => expect(screen.getByText('Heights read from the map: the file had none.')).toBeTruthy());
    expect(heights).toHaveBeenCalledWith(t.id);
    expect(screen.getByText(/^923 m · \d+ m$/)).toBeTruthy();
    expect(screen.queryByText('No heights in this route')).toBeNull();
  });

  it('does not ask the map about a route with heights of its own', async () => {
    const [t] = await add([climb]);
    const heights = vi.fn(async () => {});
    go(`/routes?id=${t.id}`);
    render(Page, { heights });
    await waitFor(() => expect(nameOf()).toBe('Hex day 2'));
    expect(heights).not.toHaveBeenCalled();
  });

  it('says how many it imported when a file holds several, and stays on the list', async () => {
    render(Page);
    await pick(`<gpx><trk><name>A</name><trkseg><trkpt lat="1" lon="1"/><trkpt lat="1.1" lon="1"/></trkseg></trk><rte><name>B</name><rtept lat="2" lon="2"/><rtept lat="2.1" lon="2"/></rte></gpx>`);
    await waitFor(() => expect(screen.getByText('Imported 2 routes.')).toBeTruthy());
    expect(rows()).toHaveLength(2);
  });

  it('says why a file was refused, and imports nothing', async () => {
    render(Page);
    await pick('<kml/>');
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe("This isn't a GPX file."));
    expect(get(savedTracks)).toEqual([]);
  });

  it('says what became of a file opened from another app, also from an open route, and drops it once the hiker moves on', async () => {
    const [t] = await add([plan]);
    go(`/routes?id=${t.id}`);
    render(Page);
    await waitFor(() => expect(nameOf()).toBe('Plan'));
    openedTrack.set({ problem: "This isn't a GPX file." });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe("This isn't a GPX file."));
    go('/routes');
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(screen.getByRole('alert').textContent).toBe("This isn't a GPX file.");
    expect(get(openedTrack)).toBeNull();
    go(`/routes?id=${t.id}`, 'link');
    await waitFor(() => expect(nameOf()).toBe('Plan'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a good file opened after a bad one takes its message away', async () => {
    render(Page);
    await importOpened({ name: 'photo.jpg', text: 'JFIF' }, h.goto);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe("This isn't a GPX file."));
    await importOpened({ name: 'walk.gpx', text: GPX }, h.goto);
    await waitFor(() => expect(nameOf()).toBe('From a watch'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  describe('a route', () => {
    async function open(t: ParsedTrack = climb) {
      const [saved] = await add([t]);
      go(`/routes?id=${saved.id}`);
      render(Page);
      await waitFor(() => expect(nameOf()).toBe(t.name));
      return saved;
    }

    it('shows its figures and its height profile', async () => {
      await open();
      expect(screen.getByText('1.1 km · 200 m · 1 h 00')).toBeTruthy();
      expect(document.querySelector('.profile svg')).toBeTruthy();
      expect(screen.queryByText('No heights in this route')).toBeNull();
    });

    it('is renamed by editing its name', async () => {
      const t = await open();
      await fireEvent.change(screen.getByLabelText('Route name'), { target: { value: 'Hoare\nto Perry' } });
      await waitFor(() => expect(get(savedTracks).find((x) => x.id === t.id)!.name).toBe('Hoare to Perry'));
    });

    it('goes to the map and asks it to show the route, turning it on if it was hidden', async () => {
      const t = await open();
      await applyRoute(t.id, (x) => x && { ...x, visible: false });
      await fireEvent.click(screen.getByRole('button', { name: 'Show on map' }));
      await waitFor(() => expect(h.goto).toHaveBeenCalledWith('/'));
      expect(get(trackRequest)).toEqual({ id: t.id });
      expect(get(savedTracks)[0].visible).toBe(true);
    });

    it('is followed from its start, or in reverse, on the map', async () => {
      const t = await open();
      await fireEvent.click(screen.getByRole('button', { name: 'Follow' }));
      await waitFor(() => expect(h.goto).toHaveBeenCalledOnce());
      expect(get(guidance)).toEqual({ kind: 'track', id: t.id, label: 'Hex day 2', reverse: false });
      expect(get(trackRequest)).toEqual({ id: t.id });
      await fireEvent.click(screen.getByRole('button', { name: 'Follow in reverse' }));
      await waitFor(() => expect(get(guidance)).toMatchObject({ id: t.id, reverse: true }));
    });

    it('offers the map for a route in no region, anywhere on the country map', async () => {
      await open({ name: 'Joburg loop', segments: [[[28.0, -26.2, null, null], [28.01, -26.2, null, null]]], marks: [] });
      expect(screen.queryByText(/outside the country Spoorsny maps/)).toBeNull();
      expect(screen.getByRole('button', { name: 'Show on map' })).toBeTruthy();
    });

    it('says so when a route lies outside the country, and does not offer the map', async () => {
      const t = await open({ name: 'Brandberg', segments: [[[14.5, -21.1, null, null], [14.6, -19.0, null, null]]], marks: [] });
      expect(screen.getByText("This route is outside the country Spoorsny maps, so the map can't show it. It is kept here, and can still be followed and exported.")).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Show on map' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Export GPX' })).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: 'Follow' }));
      await waitFor(() => expect(get(guidance)).toMatchObject({ id: t.id }));
      expect(get(trackRequest)).toBeNull();
    });

    it('is deleted once the question is answered, and the list comes back in its place', async () => {
      await open();
      await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      const ask = within(screen.getByRole('alertdialog', { name: 'Delete this route? It is removed from every device you use.' }));
      await fireEvent.click(ask.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('alertdialog')).toBeNull();
      expect(get(savedTracks)).toHaveLength(1);
      await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      await fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
      await waitFor(() => expect(get(savedTracks)).toEqual([]));
      await waitFor(() => expect(h.goto).toHaveBeenCalledWith('/routes', { replaceState: true }));
    });

    it('that cannot be deleted stays open, and says so', async () => {
      const t = await open();
      const store = await import('$lib/library/routes');
      const boom = vi.spyOn(store, 'deleteRoute').mockRejectedValue(new Error('disk full'));
      await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      await fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
      expect(await screen.findByText("Couldn't delete the route. Try again.")).toBeTruthy();
      expect(get(savedTracks).map((x) => x.id)).toEqual([t.id]);
      boom.mockRestore();
      // Tried again, it goes, and so does what was said of the first try.
      await fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
      await waitFor(() => expect(get(savedTracks)).toEqual([]));
      expect(screen.queryByRole('alert')).toBeNull();
      expect(await screen.findByText(/^No routes to follow yet/)).toBeTruthy();
    });

    it('is deleted once however often the button is pressed', async () => {
      await open();
      const store = await import('$lib/library/routes');
      let done = () => {};
      const slow = vi.spyOn(store, 'deleteRoute').mockImplementation(() => new Promise((ok) => { done = ok; }));
      await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      const yes = within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }) as HTMLButtonElement;
      await fireEvent.click(yes);
      expect(yes.disabled).toBe(true);
      await fireEvent.click(yes);
      expect(slow).toHaveBeenCalledOnce();
      done();
      await waitFor(() => expect(h.goto).toHaveBeenCalledWith('/routes', { replaceState: true }));
      slow.mockRestore();
    });

    it.each(['Cancel', 'Escape'])('the question takes the focus, and %s gives it back to Delete', async (how) => {
      await open();
      await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
      const cancel = within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' });
      await waitFor(() => expect(document.activeElement).toBe(cancel));
      if (how === 'Escape') await fireEvent.keyDown(cancel, { key: 'Escape' });
      else await fireEvent.click(cancel);
      await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete' })));
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });

    it('that cannot be renamed says so, and has its saved name back', async () => {
      await open();
      const store = await import('$lib/library/routes');
      const boom = vi.spyOn(store, 'renameRoute').mockRejectedValue(new Error('disk full'));
      await fireEvent.change(screen.getByLabelText('Route name'), { target: { value: 'Another name' } });
      expect(await screen.findByText("Couldn't rename the route. Try again.")).toBeTruthy();
      expect(nameOf()).toBe('Hex day 2');
      boom.mockRestore();
    });

    it('saved to an account, signed out: shown, followed and exported, but not renamed, deleted or walked', async () => {
      const t = await open();
      await applyRoute(t.id, (x) => x && { ...x, owner: 'u1', uploaded: true, pending: false });
      await waitFor(() => expect(screen.getByText('Sign in to change routes saved to your account.')).toBeTruthy());
      expect((screen.getByLabelText('Route name') as HTMLTextAreaElement).readOnly).toBe(true);
      expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'I walked this' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Follow' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Export GPX' })).toBeTruthy();
    });

    it('exports as a GPX download on the website', async () => {
      const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
      URL.createObjectURL = vi.fn(() => 'blob:x');
      URL.revokeObjectURL = vi.fn();
      await open();
      await fireEvent.click(screen.getByRole('button', { name: 'Export GPX' }));
      await waitFor(() => expect(click).toHaveBeenCalledOnce());
      click.mockRestore();
    });

    it('exports through the share sheet in the app', async () => {
      h.native = true;
      await open();
      await fireEvent.click(screen.getByRole('button', { name: 'Export GPX' }));
      await waitFor(() => expect(h.shareFile).toHaveBeenCalledOnce());
      expect(h.shareFile.mock.calls[0][0]).toBe('Hex day 2.gpx');
      expect(h.shareFile.mock.calls[0][1]).toContain('<trkpt lat="-33.4" lon="19.3">');
    });

    it.each([
      [climb, 'The GPX file has the whole route, where it starts and ends included, and its times.'],
      [plan, 'The GPX file has the whole route, where it starts and ends included.']
    ])('says what the exported file has', async (t, says) => {
      await open(t);
      const by = screen.getByRole('button', { name: 'Export GPX' }).getAttribute('aria-describedby')!;
      expect(norm(document.getElementById(by)!.textContent)).toBe(says);
    });

    it('still waiting for its points, says so and offers nothing that needs them', async () => {
      await seed([], [lineOf('t1', climb, { source: 'imported', segments: [], needsFile: true })]);
      const [t] = get(ownRouteRecords);
      render(Page);
      await waitFor(() => expect(rows()).toHaveLength(1));
      expect(rows()[0].textContent).toContain('Downloading…');
      expect(rows()[0].querySelector('.shape.none')).toBeTruthy();
      expect((screen.getByRole('button', { name: 'Show Hex day 2 on the map' }) as HTMLButtonElement).disabled).toBe(true);
      go(`/routes?id=${t.id}`);
      await waitFor(() => expect(nameOf()).toBe('Hex day 2'));
      expect(screen.getByText(/Downloading…$/)).toBeTruthy();
      for (const name of ['Show on map', 'Follow', 'Follow in reverse', 'Export GPX']) {
        expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
      }
    });

    describe('I walked this', () => {
      const day = () => screen.getByLabelText('Day') as HTMLInputElement;
      const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
      const made = () => [...get(hikes).values()];

      it('asks the day, today when the file has no times, and makes a hike with the line, in place of the route', async () => {
        const t = await open(plan);
        await fireEvent.click(screen.getByRole('button', { name: 'I walked this' }));
        const today = saDate(Date.now());
        expect([day().value, day().max, day().required]).toEqual([today, today, true]);
        expect((screen.getByLabelText('Title') as HTMLInputElement).value).toBe('Plan');
        expect(screen.getAllByRole('radio').map((r) => [(r as HTMLInputElement).value, (r as HTMLInputElement).checked]))
          .toEqual([['PRIVATE', false], ['FRIENDS', true], ['PUBLIC', false]]);
        expect((screen.getByLabelText('Hide where it starts and ends') as HTMLInputElement).checked).toBe(false);
        await save();
        await waitFor(() => expect(made()).toHaveLength(1));
        expect(made()[0]).toMatchObject({
          routeId: null, title: 'Plan', line: { fileId: t.id }, visibility: 'FRIENDS', shareConfirmed: true, hideEnds: false, date: today, startedAt: null, finishedAt: null
        });
        await waitFor(() => expect(h.goto).toHaveBeenCalledWith(`/hike?id=${made()[0].id}`, { replaceState: true }));
        // Nothing copied, nothing deleted; only no longer here.
        expect(get(savedTracks).map((x) => x.id)).toEqual([t.id]);
        expect(screen.queryByLabelText('Route name')).toBeNull();
      });

      it.each([
        // Late in the evening by UTC, it is the next day in South Africa.
        ['of an earlier day offers that day', '2026-12-01T22:30:00Z', '2026-12-02'],
        ['of a day ahead, by a wrong clock, offers today', '2999-01-01T08:00:00Z', null]
      ])('a file timed %s', async (_, start, offered) => {
        const at = Date.parse(start);
        await open({ ...climb, segments: [[[19.3, -33.4, 100, at], [19.3, -33.41, 300, at + 3_600_000]]] });
        await fireEvent.click(screen.getByRole('button', { name: 'I walked this' }));
        const today = saDate(Date.now());
        expect([day().value, day().max]).toEqual([offered ?? today, today]);
      });

      it("leaves the file's times out when another day is chosen: they are of another walk", async () => {
        await open();
        await fireEvent.click(screen.getByRole('button', { name: 'I walked this' }));
        await fireEvent.input(day(), { target: { value: '2026-12-06' } });
        await save();
        await waitFor(() => expect(made()).toHaveLength(1));
        expect(made()[0]).toMatchObject({ date: '2026-12-06', startedAt: null, finishedAt: null });
        await waitFor(() => expect(h.goto).toHaveBeenCalledOnce());
      });

      it("takes the file's times when it is of the day asked, and keeps the choices made", async () => {
        await open();
        await fireEvent.click(screen.getByRole('button', { name: 'I walked this' }));
        await fireEvent.click(screen.getByLabelText('Hide where it starts and ends'));
        await fireEvent.click(screen.getByRole('switch', { name: 'Show the route first' }));
        await save();
        await waitFor(() => expect(made()).toHaveLength(1));
        expect(made()[0]).toMatchObject({
          date: '1970-01-01', startedAt: new Date(1_000).toISOString(), finishedAt: new Date(3_601_000).toISOString(), hideEnds: true, routeFirst: true
        });
        await waitFor(() => expect(h.goto).toHaveBeenCalledOnce());
      });

      it('seen by the hiker alone, has no ends to hide from others', async () => {
        await open();
        await fireEvent.click(screen.getByRole('button', { name: 'I walked this' }));
        await fireEvent.click(screen.getByRole('radio', { name: 'Just me' }));
        expect(screen.queryByLabelText('Hide where it starts and ends')).toBeNull();
        expect(screen.getByText('Only you can see this hike.')).toBeTruthy();
        await save();
        await waitFor(() => expect(made()[0]).toMatchObject({ visibility: 'PRIVATE' }));
        await waitFor(() => expect(h.goto).toHaveBeenCalledOnce());
      });

      it('that cannot be saved says so, and the route stays', async () => {
        await open();
        const routes = await import('$lib/library/routes');
        const boom = vi.spyOn(routes, 'walkedRoute').mockRejectedValue(new Error('disk full'));
        await fireEvent.click(screen.getByRole('button', { name: 'I walked this' }));
        await save();
        expect(await screen.findByText("Couldn't save the hike. Try again.")).toBeTruthy();
        expect(nameOf()).toBe('Hex day 2');
        expect(h.goto).not.toHaveBeenCalled();
        boom.mockRestore();
        // Given up, there is nothing more to say of it.
        await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(screen.queryByRole('alert')).toBeNull();
      });

      it('takes the focus to the day, and Cancel gives it back', async () => {
        await open();
        await fireEvent.click(screen.getByRole('button', { name: 'I walked this' }));
        await waitFor(() => expect(document.activeElement).toBe(day()));
        await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'I walked this' })));
      });

      it("stays as it is until the hike's page is there, with nothing to delete meanwhile", async () => {
        await open();
        let there = () => {};
        h.goto.mockImplementation(() => new Promise<void>((ok) => { there = ok; }));
        await fireEvent.click(screen.getByRole('button', { name: 'I walked this' }));
        await save();
        await waitFor(() => expect(h.goto).toHaveBeenCalledOnce());
        expect(nameOf()).toBe('Hex day 2');
        expect((screen.getByRole('button', { name: 'Saving…' }) as HTMLButtonElement).disabled).toBe(true);
        expect((screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled).toBe(true);
        expect(screen.queryByText(/^No routes to follow yet/)).toBeNull();
        there();
        await waitFor(() => expect(screen.queryByLabelText('Route name')).toBeNull());
      });
    });
  });
});
