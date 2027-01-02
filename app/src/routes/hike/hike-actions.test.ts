import { render, screen, fireEvent, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';

const h = vi.hoisted(() => ({ native: false, goto: vi.fn(async () => {}), shareFile: vi.fn(async (..._: unknown[]) => {}) }));
vi.mock('$lib/native/flag', () => ({ get NATIVE() { return h.native; } }));
vi.mock('$lib/native/export', () => ({ shareFile: h.shareFile }));
vi.mock('$app/navigation', () => ({ goto: h.goto }));
vi.mock('$lib/components/LocatorMap.svelte', async () => ({ default: (await import('$lib/components/EstimateNote.svelte')).default }));
vi.mock('$lib/tracks/terrain-reader', () => ({ terrainReader: () => async () => null }));

import Page from './+page.svelte';
import { configureSession, signIn, verified as isVerified } from '$lib/account/session';
import type { Hike, HikeLine, LinePart } from '$lib/data/types';
import { buildSummary } from '$lib/hike/summary';
import { saDate } from '$lib/journal/sa-date';
import { applyServerHike, hikes, journalLoaded, logHike, setSummary, viewer } from '$lib/journal/store';
import { ownRoutes } from '$lib/library/store';
import { guidance } from '$lib/map/guidance';
import type { ParsedTrack } from '$lib/tracks/gpx';
import { trackRequest } from '$lib/tracks/request';
import { measuredSummary } from '$lib/library/figures';
import { followPoints } from '$lib/library/points';
import { clearLibrary } from '$lib/library/seed-fixtures';
import { NOTHING_IN_BOTH } from '$lib/sync/hike-line';
import { newLine } from '$lib/tracks/measure';
import { loadTracks, savedTracks, setTrackVisible } from '$lib/tracks/store';

const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();
const T0 = Date.UTC(2026, 11, 21, 6);
// About 5.6 km north in an hour; the first and last 300 m are its ends.
const walk: ParsedTrack = {
  name: 'Kloof walk', marks: [],
  segments: [Array.from({ length: 41 }, (_, i): [number, number, number, number] => [18.4, -33.95 + i * 0.00125, 100 + i * 5, T0 + i * 90_000])]
};
const first: [number, number] = [18.4, -33.95];

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const press = (name: string) => fireEvent.click(button(name));
const has = (name: string) => screen.queryByRole('button', { name }) !== null;
const hikeNow = (id: string) => get(hikes).get(id)!;
const lineNow = (id: string) => get(savedTracks).find((t) => t.id === id);

/** The page of a hike with `line`, once it is up. */
async function open(over: Partial<Parameters<typeof logHike>[0]> = {}, line: ParsedTrack | null = walk) {
  const id = crypto.randomUUID();
  const hk = await logHike({
    id, routeId: null, date: '2026-12-21', notes: '', title: 'Up the kloof', visibility: 'FRIENDS',
    startedAt: new Date(T0).toISOString(), finishedAt: new Date(T0 + 3_600_000).toISOString(), ...over
  }, line ? newLine(id, line, 'recorded') : undefined);
  const page = await show(hk.id);
  return { hk, t: { id }, page };
}
/** Its points have still to come from the account. */
function takePoints(id: string) {
  hikes.update((m) => new Map(m).set(id, { ...m.get(id)!, line: { ...m.get(id)!.line!, needsFile: true } }));
  followPoints(id, null);
}
async function show(id: string) {
  history.replaceState(null, '', `/hike?id=${id}`);
  const page = render(Page);
  await waitFor(() => expect(has('Edit') || has('Show on map') || screen.queryByText(/isn't on this device/) !== null).toBe(true));
  return page;
}

beforeEach(async () => {
  h.native = false;
  h.goto.mockClear();
  h.shareFile.mockClear();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([{ id: 'r1', title: 'Skeleton Gorge' }]))));
  trackRequest.set(null);
  guidance.set(null);
  await loadTracks();
  viewer.set(null);
  journalLoaded.set(true);
  await clearLibrary();
});

describe("a hike's line, from its page", () => {
  it('goes on the map, turned on if it was off, and the map is asked to show it', async () => {
    const { t } = await open();
    await setTrackVisible(t.id, false);
    await press('Show on map');
    await waitFor(() => expect(h.goto).toHaveBeenCalledWith('/'));
    expect(get(trackRequest)).toEqual({ id: t.id });
    expect(lineNow(t.id)!.visible).toBe(true);
  });

  it.each([['Follow again', false], ['Follow again in reverse', true]])("%s guides along it under the hike's name, with it on the map", async (name, reverse) => {
    const { t } = await open();
    await setTrackVisible(t.id, false);
    await press(name);
    await waitFor(() => expect(h.goto).toHaveBeenCalledWith('/'));
    expect(get(guidance)).toEqual({ kind: 'track', id: t.id, label: 'Up the kloof', reverse });
    expect(get(trackRequest)).toEqual({ id: t.id });
    expect(lineNow(t.id)!.visible).toBe(true);
  });

  it('that cannot be put on the map says so, and is not followed; the next try takes the message away', async () => {
    const { t } = await open();
    const store = await import('$lib/tracks/store');
    await setTrackVisible(t.id, false);
    const boom = vi.spyOn(store, 'setTrackVisible').mockRejectedValue(new Error('disk full'));
    await press('Follow again');
    expect(await screen.findByText("Couldn't change the map. Try again.")).toBeTruthy();
    expect(get(guidance)).toBeNull();
    expect(h.goto).not.toHaveBeenCalled();
    boom.mockRestore();
    await press('Follow again');
    await waitFor(() => expect(h.goto).toHaveBeenCalledOnce());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('is exported in the app under the name of the hike', async () => {
    h.native = true;
    await open();
    await press('Export GPX');
    await waitFor(() => expect(h.shareFile).toHaveBeenCalledOnce());
    const [file, gpx, title] = h.shareFile.mock.calls[0];
    expect([file, title]).toEqual(['Up the kloof.gpx', 'Up the kloof']);
    expect(gpx).toContain('<name>Up the kloof</name>');
    expect(gpx).toContain('<trkpt lat="-33.95" lon="18.4">');
  });

  it.each([
    [true, walk, ', and its times, even though your hike hides the ends.'],
    [false, walk, ', and its times.'],
    [false, { ...walk, segments: [[[18.4, -33.95, null, null], [18.4, -33.94, null, null]]] } as ParsedTrack, '.']
  ])('says what the exported file has; ends hidden: %s', async (hideEnds, line, rest) => {
    await open({ hideEnds }, line);
    const by = button('Export GPX').getAttribute('aria-describedby')!;
    expect(norm(document.getElementById(by)!.textContent)).toBe(`The GPX file has the whole line, where it starts and ends included${rest}`);
  });

  it('says that the exported file has the part, for a hike with a mark', async () => {
    const { hk } = await open();
    const says = () => norm(document.getElementById('export-note')!.textContent);
    const PART = "The GPX file has this hike's part of the recording, where it starts and ends included, and its times";
    const withPart = (part: LinePart, hideEnds = false) => applyServerHike({ ...hikeNow(hk.id), hideEnds, line: { ...hikeNow(hk.id).line!, part } });
    await withPart({ from: null, to: T0 + 1_800_000, movedAt: 1 });
    await waitFor(() => expect(says()).toBe(`${PART}.`));
    await withPart({ from: T0 + 90_000, to: null, movedAt: 2 }, true);
    await waitFor(() => expect(says()).toBe(`${PART}, even though your hike hides the ends.`));
    await withPart({ from: null, to: null, movedAt: 3 });
    await waitFor(() => expect(says()).toBe('The GPX file has the whole line, where it starts and ends included, and its times.'));
  });

  it('with nothing of the recording between its marks there is no line to show, follow or export', async () => {
    const { hk } = await open();
    await applyServerHike({ ...hikeNow(hk.id), line: { ...hikeNow(hk.id).line!, part: { from: T0 + 9e7, to: null, movedAt: 1 } } });
    for (const name of ['Show on map', 'Follow again', 'Follow again in reverse', 'Export GPX']) await waitFor(() => expect(button(name).disabled, name).toBe(true));
    // Why they are off, and what puts it right.
    expect(screen.getByText("Nothing of the recording is between this hike's start and end: move its start or end.")).toBeTruthy();
    expect(screen.queryByText('Downloading…')).toBeNull();
    expect(document.getElementById('export-note')).toBeNull();
  });

  it('still downloading: says so, and nothing that needs its points can be pressed', async () => {
    const { t } = await open();
    expect(screen.queryByText(/Nothing of the recording/)).toBeNull();
    takePoints(t.id);
    expect(await screen.findByText('Downloading…')).toBeTruthy();
    for (const name of ['Show on map', 'Follow again', 'Follow again in reverse', 'Export GPX']) expect(button(name).disabled).toBe(true);
    expect(has('Make a summary')).toBe(false);
    expect(screen.queryByText('This hike has no summary.')).toBeNull();
  });

  it('outside the country: no map to show it on, but it can be followed', async () => {
    const { t } = await open({}, { name: 'Brandberg', segments: [[[14.5, -21.1, null, null], [14.6, -19.0, null, null]]], marks: [] });
    expect(screen.getByText("This hike is outside the country Spoorsny maps, so the map can't show it. It can still be followed and exported.")).toBeTruthy();
    expect(has('Show on map')).toBe(false);
    await press('Follow again');
    await waitFor(() => expect(get(guidance)).toMatchObject({ id: t.id }));
    expect(get(trackRequest)).toBeNull();
  });

  it('a hike logged by hand has none of it', async () => {
    await open({ startedAt: null, finishedAt: null }, null);
    for (const name of ['Show on map', 'Follow again', 'Export GPX']) expect(has(name)).toBe(false);
    for (const name of ['Edit', 'Change who sees it', 'Delete']) expect(has(name)).toBe(true);
  });

  it('with too few points to summarise offers no summary to make', async () => {
    await open({}, { name: 'Blip', marks: [], segments: [[[18.4, -33.95, 100, T0]]] });
    expect(has('Make a summary')).toBe(false);
  });

  it('nothing on the page says track', async () => {
    const { page } = await open();
    for (const name of ['Change who sees it', 'Delete']) await press(name);
    expect(page.container.textContent).not.toMatch(/track/i);
  });
});

describe('whose hike it is', () => {
  it("an account's hike, signed out: shown, followed and exported, but not changed", async () => {
    const { hk } = await open();
    hikes.set(new Map([[hk.id, { ...hikeNow(hk.id), owner: 'u1' }]]));
    expect(await screen.findByText('Sign in to change hikes saved to your account.')).toBeTruthy();
    for (const name of ['Edit', 'Change who sees it', 'Delete']) expect(has(name)).toBe(false);
    for (const name of ['Show on map', 'Follow again', 'Export GPX']) expect(has(name)).toBe(true);
  });

  it("another account's hike has none of the actions", async () => {
    const { hk, page } = await open();
    page.unmount();
    hikes.set(new Map([[hk.id, { ...hikeNow(hk.id), owner: 'u2' }]]));
    viewer.set('u1');
    await show(hk.id);
    expect(screen.getByText("This hike isn't on this device.")).toBeTruthy();
    for (const name of ['Show on map', 'Follow again', 'Edit', 'Export GPX', 'Delete']) expect(has(name)).toBe(false);
  });
});

describe("the hiker's words", () => {
  const words = (c: HTMLElement) => c.querySelector('.description');

  it('stand under the figures and above the map, their lines kept, whoever sees the hike', async () => {
    const { hk, page } = await open({ description: 'Up the gorge\nand <b>down</b>.', visibility: 'PRIVATE' });
    expect(words(page.container)!.textContent).toBe('Up the gorge\nand <b>down</b>.');
    await setSummary(hk.id, buildSummary({ plan: null, track: { segments: walk.segments }, hideEnds: false, startedAt: T0, finishedAt: T0 + 3_600_000, passes: [] }));
    await waitFor(() => expect(page.container.querySelector('.map')).toBeTruthy());
    expect(page.container.querySelectorAll('.description')).toHaveLength(1);
    const after = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(after(page.container.querySelector('.chips')!, words(page.container)!)).toBe(true);
    expect(after(words(page.container)!, page.container.querySelector('.map')!)).toBe(true);
  });

  it.each(['', ' \n '])('are not there when there are none', async (description) => {
    const { page } = await open({ description });
    expect(words(page.container)).toBeNull();
  });
});

describe('Edit', () => {
  const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
  const type = (name: string, value: string) => fireEvent.input(field(name), { target: { value } });

  it('changes the title, the words and the day, and nothing else', async () => {
    const { hk } = await open({ hideEnds: true });
    const before = hikeNow(hk.id);
    await press('Edit');
    await waitFor(() => expect(document.activeElement).toBe(field('Title')));
    expect([field('Title').value, field('Description').value, field('Day').value]).toEqual(['Up the kloof', '', '2026-12-21']);
    expect([field('Title').maxLength, field('Description').maxLength, field('Day').max]).toEqual([120, 5000, saDate(Date.now())]);
    await type('Title', ' Over the nek ');
    await type('Description', 'Hot day.');
    await type('Day', '2026-12-20');
    await press('Save hike');
    await waitFor(() => expect(screen.queryByLabelText('Title')).toBeNull());
    const { updatedAt: _, ...rest } = before;
    expect(hikeNow(hk.id)).toMatchObject({ ...rest, title: 'Over the nek', description: 'Hot day.', date: '2026-12-20', pending: true });
    expect(norm(screen.getByRole('heading', { level: 1 }).textContent)).toBe('Over the nek');
    await waitFor(() => expect(document.activeElement).toBe(button('Edit')));
  });

  it('saves only what was changed: what another phone changed meanwhile stays', async () => {
    const { hk } = await open();
    await press('Edit');
    await applyServerHike({ ...hikeNow(hk.id), title: 'Renamed elsewhere', pending: false });
    await type('Description', 'Hot day.');
    await press('Save hike');
    await waitFor(() => expect(hikeNow(hk.id)).toMatchObject({ title: 'Renamed elsewhere', description: 'Hot day.' }));
    await waitFor(() => expect(has('Edit')).toBe(true));
    const kept = hikeNow(hk.id);
    await press('Edit');
    await press('Save hike');
    await waitFor(() => expect(has('Edit')).toBe(true));
    expect(hikeNow(hk.id)).toBe(kept);
  });

  it('Cancel changes nothing, and a hike that cannot be saved says so with the words kept', async () => {
    const { hk } = await open();
    await press('Edit');
    await type('Title', 'Else');
    await press('Cancel');
    expect(hikeNow(hk.id).title).toBe('Up the kloof');
    await press('Edit');
    await type('Title', 'Else');
    const journal = await import('$lib/journal/store');
    const boom = vi.spyOn(journal, 'updateHike').mockRejectedValue(new Error('disk full'));
    await press('Save hike');
    expect(await screen.findByText("Couldn't save the hike. Try again.")).toBeTruthy();
    expect(field('Title').value).toBe('Else');
    boom.mockRestore();
  });

  it("on a written route says who reads the title, and leads to the route for the notes and review", async () => {
    await open({ routeId: 'r1', title: '' });
    await press('Edit');
    expect(screen.getByText("Friends see this title. Your own pages go by the route's name.")).toBeTruthy();
    expect(screen.getByRole('link', { name: "the route's page" }).getAttribute('href')).toBe('/route/r1');
  });

  it('a hike with neither route nor line keeps a title: the account takes none without', async () => {
    const { hk } = await open({}, null);
    await press('Edit');
    await type('Title', '  ');
    await press('Save hike');
    expect(hikeNow(hk.id).title).toBe('Up the kloof');
    expect(field('Title').checkValidity()).toBe(false);
  });

  it('a hike of no known day can stay so', async () => {
    const { hk } = await open({ date: null, startedAt: null, finishedAt: null }, null);
    await press('Edit');
    await type('Title', 'Long ago');
    await press('Save hike');
    await waitFor(() => expect(hikeNow(hk.id)).toMatchObject({ title: 'Long ago', date: null }));
  });
});

describe('Move start or end', () => {
  const MOVE = 'Move start or end';
  const change = (id: string, over: Partial<Hike>, line: Partial<HikeLine> = {}) =>
    hikes.update((m) => new Map(m).set(id, { ...m.get(id)!, ...over, line: { ...m.get(id)!.line!, ...line } }));

  it('is offered for a line with times, and not signed out, under way or without them', async () => {
    const { hk } = await open();
    expect(button(MOVE).disabled).toBe(false);
    change(hk.id, { finishedAt: null });
    await waitFor(() => expect(has(MOVE)).toBe(false));
    change(hk.id, { finishedAt: new Date(T0 + 3_600_000).toISOString() });
    await waitFor(() => expect(has(MOVE)).toBe(true));
    change(hk.id, { owner: 'u1' });
    await waitFor(() => expect(has(MOVE)).toBe(false));
  });

  it.each([
    ['a line without times', { ...walk, segments: [walk.segments[0].map(([x, y, z]) => [x, y, z, null])] } as ParsedTrack],
    ['a line whose times go back', { ...walk, segments: [walk.segments[0].map(([x, y, z, t], i) => [x, y, z, i === 20 ? T0 : t])] } as ParsedTrack],
    ['no line', null]
  ])('is not offered for %s', async (_what, line) => {
    await open({}, line);
    expect(has('Edit')).toBe(true);
    expect(has(MOVE)).toBe(false);
  });

  it('cannot be pressed while the points download', async () => {
    const { t } = await open();
    takePoints(t.id);
    await waitFor(() => expect(button(MOVE).disabled).toBe(true));
  });

  it.each([
    ['its file was refused', { refused: 'The account would not take it.' }, true],
    ['its file waits for a verified address', { held: 'unverified' }, true],
    ['its file has just gone up', { uploaded: true, untaken: true }, true],
    ['a join of it waits for the account', { fileId: 'made', uploaded: true, untaken: true }, false],
    ['nothing of it is in both parts, which moving puts right', { fileId: 'made', uploaded: true, untaken: true, refused: NOTHING_IN_BOTH }, true]
  ] as [string, Partial<HikeLine>, boolean][])('where %s: offered %s', async (_what, line, offered) => {
    const { hk } = await open();
    followPoints('made', { id: 'made', segments: walk.segments, marks: [] });
    change(hk.id, { title: 'Changed' }, line);
    await screen.findByRole('heading', { name: 'Changed', level: 1 });
    expect(has(MOVE)).toBe(offered);
  });

  it('is offered where nothing is between its marks: moving them puts that right', async () => {
    const { hk } = await open();
    change(hk.id, {}, { part: { from: T0 + 9e7, to: null, movedAt: 1 } });
    await waitFor(() => expect(button('Show on map').disabled).toBe(true));
    expect(button(MOVE).disabled).toBe(false);
  });

  it('closing it gives the focus back', async () => {
    await open();
    await press(MOVE);
    expect(has('Edit')).toBe(false);
    await press('Cancel');
    await waitFor(() => expect(document.activeElement).toBe(button(MOVE)));
  });

  it('signed out of its account while it is open, it closes, and the rest can be used again', async () => {
    const { hk } = await open();
    await press(MOVE);
    change(hk.id, { owner: 'u1' });
    await waitFor(() => expect(screen.queryByRole('form', { name: MOVE })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByText('Sign in to change hikes saved to your account.')));
    change(hk.id, { owner: null });
    await waitFor(() => expect(has('Edit')).toBe(true));
  });

  it('its points gone while it is open, it closes and the focus goes to Edit', async () => {
    const { t } = await open();
    await press(MOVE);
    takePoints(t.id);
    await waitFor(() => expect(document.activeElement).toBe(button('Edit')));
    expect(button(MOVE).disabled).toBe(true);
  });

  it('closing by itself it takes the focus from nothing else', async () => {
    const { t } = await open();
    await press(MOVE);
    button('Delete').focus();
    takePoints(t.id);
    await waitFor(() => expect(has('Edit')).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(document.activeElement).toBe(button('Delete'));
  });

  it('nothing here says track', async () => {
    const { page } = await open();
    await press(MOVE);
    const said = [...page.container.querySelectorAll('*')].flatMap((e) => ['aria-label', 'title', 'aria-valuetext'].map((a) => e.getAttribute(a) ?? ''));
    expect(said.filter((s) => s.includes('along'))).toHaveLength(2);
    expect([page.container.textContent, ...said].join('\n')).not.toMatch(/track/i);
  });
});

describe('Change who sees it', () => {
  const hide = () => screen.queryByLabelText<HTMLInputElement>('Hide where it starts and ends');
  const lead = () => screen.queryByRole<HTMLInputElement>('switch', { name: 'Show the route first' });
  const choose = () => press('Change who sees it');
  const save = async () => { await press('Save'); await waitFor(() => expect(screen.queryByRole('radiogroup')).toBeNull()); };

  it('signed out, is chosen for when there is an account, and gives the focus back', async () => {
    const { hk } = await open();
    await choose();
    expect(screen.getByText(/^Once you're signed in, your friends can see this hike/)).toBeTruthy();
    await fireEvent.click(screen.getByRole('radio', { name: 'Everyone' }));
    await save();
    expect(hikeNow(hk.id).visibility).toBe('PUBLIC');
    await waitFor(() => expect(document.activeElement).toBe(button('Change who sees it')));
  });

  it('says so when the other hikes hide the place this one shows', async () => {
    await logHike({ id: 'hidden', routeId: null, date: '2026-12-18', notes: '', title: 'Hidden', visibility: 'FRIENDS', hideEnds: true }, newLine('hidden', walk, 'recorded'));
    await open();
    await choose();
    expect(screen.getByText(/Your other hikes hide this place\. This one will show it\./)).toBeTruthy();
    await fireEvent.click(screen.getByRole('radio', { name: 'Just me' }));
    expect(hide()).toBeNull();
    expect(screen.queryByText(/^Others see exactly/)).toBeNull();
  });

  it('the route first: only a change is saved, and it can be taken back', async () => {
    const { hk } = await open();
    await choose();
    await fireEvent.click(screen.getByRole('radio', { name: 'Everyone' }));
    await save();
    // Untouched, it says nothing of it: another phone may have turned it on.
    expect(hikeNow(hk.id)).not.toHaveProperty('routeFirst');
    await choose();
    await fireEvent.click(lead()!);
    await save();
    expect(hikeNow(hk.id).routeFirst).toBe(true);
    await choose();
    await fireEvent.click(lead()!);
    await save();
    expect(hikeNow(hk.id).routeFirst).toBe(false);
  });

  describe('hiding the ends', () => {
    const passed = [{ name: 'Gate', kind: 'gate', at: T0 + 90_000 }, { name: 'Breakfast Rock', kind: 'peak', at: T0 + 20 * 90_000 }];
    async function summarised(hideEnds: boolean) {
      const { hk, t } = await open({ hideEnds });
      await setSummary(hk.id, buildSummary({
        plan: null, track: { segments: walk.segments }, hideEnds, startedAt: T0, finishedAt: T0 + 3_600_000,
        passes: passed.map((p, i) => ({ ...p, id: String(i), alongM: i ? 2780 : 139 }))
      }));
      return { hk, t };
    }
    const summaryOf = (id: string) => measuredSummary(hikeNow(id))!;
    const times = (id: string) => summaryOf(id).passed.map((p) => p.at);
    async function toggle() { await choose(); await fireEvent.click(hide()!); }

    it('takes them out of its summary, and the time of a place near one', async () => {
      const { hk } = await summarised(false);
      expect(summaryOf(hk.id).shape.flat()).toContainEqual(first);
      await toggle();
      await save();
      expect(hikeNow(hk.id).hideEnds).toBe(true);
      expect(summaryOf(hk.id).shape.flat()).not.toContainEqual(first);
      expect(times(hk.id)).toEqual([null, passed[1].at]);
    });

    it('and showing them again puts the line back, but not a time once hidden', async () => {
      const { hk } = await summarised(true);
      expect(times(hk.id)).toEqual([null, passed[1].at]);
      await toggle();
      await save();
      expect(summaryOf(hk.id).shape.flat()).toContainEqual(first);
      expect(times(hk.id)).toEqual([null, passed[1].at]);
    });

    it('does not hide the hike when its summary cannot be saved', async () => {
      const { hk } = await summarised(false);
      const journal = await import('$lib/journal/store');
      const boom = vi.spyOn(journal, 'setSummary').mockRejectedValue(new Error('disk full'));
      await toggle();
      await press('Save');
      expect(await screen.findByText("Couldn't save that on this device. Try again.")).toBeTruthy();
      expect(hikeNow(hk.id).hideEnds).toBe(false);
      boom.mockRestore();
    });

    it('with the line not on this device yet, clears the line and every time', async () => {
      const { hk, t } = await summarised(false);
      takePoints(t.id);
      await toggle();
      await save();
      expect(summaryOf(hk.id)).toMatchObject({ shape: [], profile: null, routeLine: null });
      expect(times(hk.id)).toEqual([null, null]);
    });
  });
});

describe('an account whose address is not confirmed', () => {
  afterEach(() => configureSession());

  it.each([[false, false], [true, true]])('is offered to share a hike: confirmed %s, offered %s', async (verified, offered) => {
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    const f = (async (input: RequestInfo | URL) => {
      const { pathname } = new URL(input instanceof Request ? input.url : String(input));
      if (pathname === '/api/v1/auth/login') return json({ accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r' });
      if (pathname === '/api/v1/me') return json({ id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER', verified });
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    configureSession({ storage: { load: () => null, save: () => {}, clear: () => {} }, baseUrl: 'http://srv', fetch: f });
    await signIn('t@example.com', 'a-long-password');
    viewer.set('u1');
    await waitFor(() => expect(get(isVerified)).toBe(verified));
    await open();
    expect(has('Edit')).toBe(true);
    expect(has('Change who sees it')).toBe(offered);
  });
});

describe('Delete', () => {
  it('deletes the hike and its line, and goes to Hikes in place of this page', async () => {
    const { hk, t } = await open();
    await press('Delete');
    await fireEvent.click(within(screen.getByRole('alertdialog', { name: 'Delete this hike? Its line is deleted too.' })).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(h.goto).toHaveBeenCalledWith('/hikes', { replaceState: true }));
    expect(hikeNow(hk.id).deleted).toBe(true);
    expect(lineNow(t.id)).toBeUndefined();
    expect(get(ownRoutes)).toEqual([]);
    expect(screen.queryByText("This hike isn't on this device.")).toBeNull();
  });
});

it('?photo=<id> opens the viewer on that photo', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  const photos = await import('$lib/photos/store');
  const { hk, page } = await open();
  page.unmount();
  const jpeg = new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
  const ready = { full: jpeg, thumb: jpeg, width: 4, height: 3, place: null };
  await photos.addPhoto(hk.id, { ...ready, takenAt: '2026-12-21T06:00:00.000Z' }, null);
  const second = await photos.addPhoto(hk.id, { ...ready, takenAt: '2026-12-21T07:00:00.000Z' }, null);
  await show(`${hk.id}&photo=${second.id}`);
  expect(await screen.findByRole('dialog')).toBeTruthy();
  expect(screen.getByText('Photo 2 of 2')).toBeTruthy();
});

describe('a line that is not on the account', () => {
  it.each([
    [{ refused: NOTHING_IN_BOTH }, "This hike's line wasn't sent, because the part you kept on this device and the part kept on another of your devices don't overlap: move its start or end so that they do."],
    [{ refused: 'Another hike has that line.' }, "Its line couldn't be sent: Another hike already has this line."],
    [{ held: 'unverified' }, "Its line couldn't be sent: Verify your email address to keep lines on your account."]
  ] as [Partial<HikeLine>, string][])('is said beside the button that moves its ends: %o', async (why, says) => {
    const { hk } = await open();
    expect(screen.queryByText(/line (wasn't|couldn't be) sent/)).toBeNull();
    await applyServerHike({ ...hikeNow(hk.id), line: { ...hikeNow(hk.id).line!, ...why } });
    const said = await screen.findByText(says);
    expect(said.parentElement!.contains(button('Move start or end'))).toBe(true);
    // Said in a place that was there before it, so that it is read out.
    expect(said.getAttribute('role')).toBe('status');
    // Signed out of its account there is no such button, and nothing to be done about it.
    await applyServerHike({ ...hikeNow(hk.id), owner: 'another' });
    await waitFor(() => expect(has('Move start or end')).toBe(false));
    expect(screen.queryByText(says)).toBeNull();
  });

  it('the place it is said in is on the page before there is anything to say', async () => {
    const { hk } = await open();
    const place = document.querySelector('.actions [role="status"].error')!;
    expect(place.textContent).toBe('');
    await applyServerHike({ ...hikeNow(hk.id), line: { ...hikeNow(hk.id).line!, held: 'unverified' } });
    await waitFor(() => expect(place.textContent).toBe("Its line couldn't be sent: Verify your email address to keep lines on your account."));
  });

  it('in the Android app the other one is a phone', async () => {
    h.native = true;
    const { hk } = await open();
    await applyServerHike({ ...hikeNow(hk.id), line: { ...hikeNow(hk.id).line!, refused: NOTHING_IN_BOTH } });
    expect(await screen.findByText("This hike's line wasn't sent, because the part you kept on this phone and the part kept on another of your phones don't overlap: move its start or end so that they do.")).toBeTruthy();
  });
});

describe('a line held back from a hike shared on another phone', () => {
  const HELD: Partial<HikeLine> = { uploaded: true, untaken: true, held: 'shared' };
  const BEFORE = 'Share its line, or make the hike just yours, before moving its start or end.';

  it('says what to do before its start or end can be moved, where the button for that would be', async () => {
    const { hk } = await open();
    expect(screen.queryByText(BEFORE)).toBeNull();
    await applyServerHike({ ...hikeNow(hk.id), notTaken: 'line', line: { ...hikeNow(hk.id).line!, fileId: 'made', ...HELD } });
    expect(await screen.findByText(BEFORE)).toBeTruthy();
    expect(has('Move start or end')).toBe(false);
    expect(has('Share its line')).toBe(true);
    // Signed out of its account there is nothing to be done about it from here.
    await applyServerHike({ ...hikeNow(hk.id), owner: 'another' });
    await waitFor(() => expect(screen.queryByText(BEFORE)).toBeNull());
    expect(has('Share its line')).toBe(false);
  });
});

describe('what the account did not do, on a phone that had not heard of the line', () => {
  it.each([
    ['deletion', false, "This hike wasn't deleted, because another of your devices has given it a line since: deleting it again deletes both."],
    ['sharing', false, "This hike wasn't shared, because another of your devices has given it a line since: sharing it again shows its line too."],
    ['deletion', true, "This hike wasn't deleted, because another of your phones has given it a line since: deleting it again deletes both."],
    ['sharing', true, "This hike wasn't shared, because another of your phones has given it a line since: sharing it again shows its line too."]
  ] as const)('is said until the hiker has read it: %s (in the Android app: %s)', async (notTaken, native, words) => {
    h.native = native;
    const { hk } = await open();
    expect(screen.queryByText(words)).toBeNull();
    await applyServerHike({ ...hikeNow(hk.id), notTaken });
    expect(norm((await screen.findByText(words)).textContent)).toBe(words);
    const was = hikeNow(hk.id);
    await press('OK');
    await waitFor(() => expect(screen.queryByText(words)).toBeNull());
    const { notTaken: _n, ...rest } = was;
    expect(hikeNow(hk.id)).toEqual(rest);
  });
});
