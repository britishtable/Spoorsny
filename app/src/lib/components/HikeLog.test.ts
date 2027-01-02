import { cleanup, render, screen, fireEvent, waitFor, within } from '@testing-library/svelte';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { get } from 'svelte/store';
import { createRawSnippet } from 'svelte';
import 'fake-indexeddb/auto';
import type { PublicReport, RouteReportsView } from '../reports/types';

const rep = vi.hoisted(() => ({
  load: vi.fn(async (_id: string): Promise<unknown> => 'unavailable'),
  answer: vi.fn(async (_id: string, _a: string) => {})
}));
vi.mock('../reports/reports', () => ({ loadRouteReports: (id: string) => rep.load(id) }));
vi.mock('../reports/outbox', async (original) => ({
  ...(await original<typeof import('../reports/outbox')>()),
  answerReport: (id: string, a: string) => rep.answer(id, a)
}));

const nav = vi.hoisted(() => ({ native: false, startTrack: vi.fn(async () => {}), stopTrack: vi.fn(async () => {}) }));
vi.mock('$lib/native/flag', () => ({ get NATIVE() { return nav.native; } }));
vi.mock('$lib/track/recorder', async (original) => ({
  ...(await original<typeof import('../track/recorder')>()),
  trackReady: async () => {},
  startTrack: () => nav.startTrack(),
  stopTrack: () => nav.stopTrack()
}));
const cfg = vi.hoisted(() => ({ url: 'http://srv' as string | null }));
vi.mock('$lib/api/config', () => ({ apiBaseUrl: () => cfg.url }));

import HikeLog from './HikeLog.svelte';
import { configureSession, restoreSession } from '../account/session';
import {
  activeHike, applyServerHike, journalLoaded, journalUnreadable, visibleHikes, routeNotes, replaceAll, logHike, startHike, setClockForTests, viewer, newHikeVisibility
} from '../journal/store';
import { resetRouteLinesForTests } from '../map/route-lines-data';
import type { Hike } from '../data/types';
import { hikeOf, trackOf } from '../library/fixtures';
import { seed, walkOf } from '../library/seed-fixtures';
import { trackRecords } from '../tracks/store';
import { waitForMove } from '../journal/db';
import { NOTHING_IN_BOTH } from '../sync/hike-line';
import { failMove, movedAgain } from '../library/failed-move-fixture';
import { moveStores, NotMovedError } from '../library/move-stores';
import { livePosition, setSource, startLive, stopLive } from '../position/live';
import { webSource } from '../position/source';

const stored = (id: string, over: Partial<Hike> = {}): Hike => ({
  id, routeId: 'r1', title: '', description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false, date: '2026-07-21', notes: '', visibility: 'PRIVATE', notesVisibility: 'PRIVATE',
  startedAt: null, finishedAt: null, updatedAt: '2026-11-18T10:00:00.000Z', deleted: false,
  owner: null, pending: false, ...over
});

/** The same with a recorded line. */
const withLine = (over: Partial<Hike>): Hike => ({ ...stored('h1'), ...walkOf({ id: 'h1', routeId: 'r1', title: '', date: '2026-07-21', ...over }, trackOf({ id: 't1' })) });

/** Start hike opens the sheet; its Start starts. */
async function startViaSheet(open = 'Start hike'): Promise<void> {
  await fireEvent.click(screen.getByRole('button', { name: open }));
  if (open !== 'Start hike') await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
  await fireEvent.click(await screen.findByRole('button', { name: 'Start' }));
}

beforeEach(async () => { cfg.url = 'http://srv'; journalLoaded.set(true); await replaceAll({ hikes: [], routeNotes: [] }); });
afterEach(() => { setClockForTests(null); });

describe('HikeLog', () => {
  it('Start hike creates an active hike and shows Finish hike', async () => {
    render(HikeLog, { routeId: 'r1' });
    await startViaSheet();
    await screen.findByRole('button', { name: 'End hike' });
    expect(get(activeHike)?.routeId).toBe('r1');
    expect(screen.getByText(/Hike in progress since \d\d:\d\d/)).toBeTruthy();
    expect(screen.getByText('In progress')).toBeTruthy();
  });

  it('Finish hike ends it and shows the finished line', async () => {
    render(HikeLog, { routeId: 'r1' });
    await startViaSheet();
    await fireEvent.click(await screen.findByRole('button', { name: 'End hike' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await screen.findByText('Hike ended. Nice one.');
    expect(get(activeHike)).toBeNull();
    expect(screen.getByRole('button', { name: 'Start hike' })).toBeTruthy();
    const [hike] = get(visibleHikes);
    expect(screen.getByRole('link', { name: 'See the summary' }).getAttribute('href')).toBe(`/hike?id=${hike.id}`);
    await waitFor(() => expect(get(visibleHikes)[0].summary).toBeTruthy());
  });

  it('active hike elsewhere shows Go to it instead of Start', async () => {
    await startHike('other');
    render(HikeLog, { routeId: 'r1' });
    expect(screen.getByText("You're on a hike on another route.")).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Go to it' }).getAttribute('href')).toMatch(/\/route\/other$/);
    expect(screen.queryByRole('button', { name: 'Start hike' })).toBeNull();
  });

  it('a new Start offers to finish the hike left open elsewhere, and starts here', async () => {
    const old = await startHike('other');
    render(HikeLog, { routeId: 'r1' });
    await startViaSheet('End that hike and start here');
    await waitFor(() => expect(get(activeHike)?.routeId).toBe('r1'));
    expect(get(visibleHikes).find((h) => h.id === old.id)!.finishedAt).not.toBeNull();
    await waitFor(() => expect(get(visibleHikes).find((h) => h.id === old.id)!.summary).toBeTruthy());
  });

  it('an active hike with no route is named, with no route to go to', async () => {
    await replaceAll({
      hikes: [stored('h1', { routeId: null, title: 'Kloof walk', startedAt: '2026-07-21T08:00:00.000Z', pending: true })],
      routeNotes: []
    });
    render(HikeLog, { routeId: 'r1' });
    expect(screen.getByText("You're on another hike: Kloof walk.")).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Go to it' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start hike' })).toBeNull();
  });

  it("with no hikes on the route, says so with one action: Log a past hike", async () => {
    const { container } = render(HikeLog, { routeId: 'r1' });
    const empty = container.querySelector('.empty')!;
    expect(empty.querySelector('p')!.textContent?.replace(/\s+/g, ' ').trim()).toBe("You haven't logged this route yet.");
    const actions = [...empty.querySelectorAll('.ks-btn-primary')];
    expect(actions.map((b) => b.textContent?.trim())).toEqual(['Log a past hike']);
    // The one way to log a past hike: no second button above saying the same.
    expect(screen.getAllByRole('button', { name: 'Log a past hike' })).toHaveLength(1);
    await fireEvent.click(actions[0]);
    expect(screen.getByLabelText('Private notes')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Log a past hike' })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('button', { name: 'Log a past hike' })).toBeTruthy();
  });

  it('log a past hike with unknown date lists Date not recorded', async () => {
    render(HikeLog, { routeId: 'r1' });
    expect(screen.getByText("You haven't logged this route yet.")).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Log a past hike' }));
    const date = screen.getByLabelText('Date') as HTMLInputElement;
    await fireEvent.input(date, { target: { value: '2026-07-21' } });
    await fireEvent.click(screen.getByLabelText("I don't remember the date"));
    expect(date.disabled).toBe(true);
    expect(date.value).toBe('');
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await screen.findByText('Date not recorded');
    expect(get(visibleHikes)[0].date).toBeNull();
  });

  it('while a form is open the other entry points are disabled and the draft survives', async () => {
    await logHike({ routeId: 'r1', date: '2026-07-21', notes: 'existing' });
    render(HikeLog, { routeId: 'r1' });
    await fireEvent.click(screen.getByRole('button', { name: 'Log a past hike' }));
    await fireEvent.input(screen.getByLabelText('Private notes'), { target: { value: 'my draft' } });
    expect((screen.getByRole('button', { name: 'Edit' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Log a past hike' }) as HTMLButtonElement).disabled).toBe(true);
    // Real clicks never reach a disabled button; the draft is simply still there.
    expect((screen.getByLabelText('Private notes') as HTMLTextAreaElement).value).toBe('my draft');
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect((screen.getByRole('button', { name: 'Edit' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('notes are private: the form has no choice for them, and a new hike starts at the default visibility', async () => {
    newHikeVisibility.set('PUBLIC');
    try {
      render(HikeLog, { routeId: 'r1' });
      await fireEvent.click(screen.getByRole('button', { name: 'Log a past hike' }));
      expect(screen.getByLabelText('Private notes')).toBeTruthy();
      expect(screen.queryByLabelText('Who can see the notes')).toBeNull();
      // One of three, side by side (.ks-choice), not the browser's select.
      expect(screen.getByRole('radiogroup', { name: 'Who can see this hike' })).toBeTruthy();
      expect((screen.getByRole('radio', { name: 'Everyone' }) as HTMLInputElement).checked).toBe(true);
      expect(screen.getByRole('switch', { name: "I don't remember the date" })).toBeTruthy();
      await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
      await waitFor(() => expect(get(visibleHikes)).toHaveLength(1));
      expect(get(visibleHikes)[0]).toMatchObject({ visibility: 'PUBLIC', notesVisibility: 'PRIVATE' });
    } finally {
      newHikeVisibility.set('FRIENDS');
    }
  });

  it('the form says who will see the hike before it is saved, and follows the default until the hiker chooses', async () => {
    try {
      render(HikeLog, { routeId: 'r1' });
      await fireEvent.click(screen.getByRole('button', { name: 'Log a past hike' }));
      expect(screen.getByText("Once you're signed in, your friends can see this hike, marked as logged by hand, and say something on it.")).toBeTruthy();
      // The account's own default arrives while the form is open.
      newHikeVisibility.set('PRIVATE');
      await waitFor(() => expect((screen.getByRole('radio', { name: 'Just me' }) as HTMLInputElement).checked).toBe(true));
      expect(screen.getByText('Only you can see this hike.')).toBeTruthy();
      await fireEvent.click(screen.getByRole('radio', { name: 'Everyone' }));
      newHikeVisibility.set('FRIENDS');
      await new Promise((r) => setTimeout(r));
      expect((screen.getByRole('radio', { name: 'Everyone' }) as HTMLInputElement).checked).toBe(true);
      await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
      await waitFor(() => expect(get(visibleHikes)).toHaveLength(1));
      expect(get(visibleHikes)[0]).toMatchObject({ visibility: 'PUBLIC', shareConfirmed: true });
    } finally {
      newHikeVisibility.set('FRIENDS');
    }
  });

  it('editing an old hike logged by hand shows it as only yours, and shares it only if that is changed', async () => {
    await replaceAll({ hikes: [stored('old', { visibility: 'FRIENDS' })], routeNotes: [] });
    render(HikeLog, { routeId: 'r1' });
    const edit = async () => fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const save = async () => {
      await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Save hike' })).toBeNull());
      return get(visibleHikes)[0];
    };
    await edit();
    expect((screen.getByRole('radio', { name: 'Just me' }) as HTMLInputElement).checked).toBe(true);
    await fireEvent.input(screen.getByLabelText('Private notes'), { target: { value: 'windy' } });
    expect(await save()).toMatchObject({ notes: 'windy', visibility: 'FRIENDS' });
    expect(get(visibleHikes)[0].shareConfirmed).toBeUndefined();
    await edit();
    await fireEvent.click(screen.getByRole('radio', { name: 'Friends' }));
    expect(await save()).toMatchObject({ visibility: 'FRIENDS', shareConfirmed: true });
  });

  it('a hike here with a line can show the route first; one logged by hand cannot', async () => {
    const walked = { startedAt: '2026-07-21T06:00:00.000Z', finishedAt: '2026-07-21T10:00:00.000Z', visibility: 'FRIENDS' as const };
    await replaceAll({ hikes: [withLine(walked)], routeNotes: [] });
    render(HikeLog, { routeId: 'r1' });
    const lead = () => screen.queryByRole('switch', { name: 'Show the route first' }) as HTMLInputElement | null;
    await fireEvent.click(screen.getByRole('button', { name: 'Log a past hike' }));
    await fireEvent.click(screen.getByRole('radio', { name: 'Friends' }));
    expect(lead()).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(lead()!.checked).toBe(false);
    await fireEvent.click(lead()!);
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await waitFor(() => expect(get(visibleHikes)[0].routeFirst).toBe(true));
    // And hide its ends, which it does not until asked.
    await fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const hide = screen.getByRole('switch', { name: 'Hide where it starts and ends' }) as HTMLInputElement;
    expect(hide.checked).toBe(false);
    await fireEvent.click(hide);
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await waitFor(() => expect(get(visibleHikes)[0].hideEnds).toBe(true));
  });

  it('ends hidden on another phone while a hike is being edited stay hidden, unless turned off here', async () => {
    const shared = withLine({ startedAt: '2026-07-21T06:00:00.000Z', finishedAt: '2026-07-21T10:00:00.000Z', visibility: 'FRIENDS' });
    await replaceAll({ hikes: [shared], routeNotes: [] });
    render(HikeLog, { routeId: 'r1' });
    const hide = () => screen.getByRole('switch', { name: 'Hide where it starts and ends' }) as HTMLInputElement;
    const edit = async () => fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await edit();
    expect(hide().checked).toBe(false);
    await applyServerHike({ ...shared, hideEnds: true });
    await waitFor(() => expect(hide().checked).toBe(true));
    await fireEvent.input(screen.getByLabelText('Private notes'), { target: { value: 'windy' } });
    await save();
    await waitFor(() => expect(get(visibleHikes)[0].notes).toBe('windy'));
    expect(get(visibleHikes)[0]).toMatchObject({ hideEnds: true });
    await edit();
    await fireEvent.click(hide());
    await save();
    await waitFor(() => expect(get(visibleHikes)[0]).toMatchObject({ hideEnds: false, showEndsChosen: true }));
  });

  it('shows a known date as D MMM YYYY without a timezone shift', async () => {
    await logHike({ routeId: 'r1', date: '2026-07-21', notes: '' });
    render(HikeLog, { routeId: 'r1' });
    expect(screen.getByText('21 Jul 2026')).toBeTruthy();
  });

  it('edit changes the notes', async () => {
    await logHike({ routeId: 'r1', date: '2026-07-21', notes: 'old' });
    render(HikeLog, { routeId: 'r1' });
    await fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const notes = screen.getByLabelText('Private notes') as HTMLTextAreaElement;
    expect(notes.value).toBe('old');
    await fireEvent.input(notes, { target: { value: 'new notes' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await screen.findByText('new notes');
    expect(get(visibleHikes)[0].notes).toBe('new notes');
  });

  it('a hike under way is discarded, not deleted: its recording and position stop with it', async () => {
    render(HikeLog, { routeId: 'r1' });
    await startViaSheet();
    await fireEvent.click(await screen.findByRole('button', { name: 'Discard this hike' }));
    expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Discard hike' }));
    await waitFor(() => expect(get(visibleHikes)).toHaveLength(0));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText('Hike ended. Nice one.')).toBeNull();
  });

  it('says where to finish the update when that is why a hike cannot be started or logged', async () => {
    render(HikeLog, { routeId: 'r1' });
    waitForMove(() => Promise.reject(new NotMovedError()));
    try {
      await startViaSheet();
      expect((await screen.findByRole('alert')).textContent).toBe('The update could not be finished, so this cannot be saved yet. Open Hikes and choose Try again.');
      await fireEvent.click(screen.getByRole('button', { name: 'Log a past hike' }));
      await fireEvent.click(screen.getByLabelText("I don't remember the date"));
      await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
      expect((await screen.findByRole('alert')).textContent).toBe('The update could not be finished, so this cannot be saved yet. Open Hikes and choose Try again.');
    } finally { waitForMove(() => null); }
  });

  it('delete asks inline, Keep keeps, Delete removes', async () => {
    await logHike({ routeId: 'r1', date: '2026-07-21', notes: 'x' });
    render(HikeLog, { routeId: 'r1' });
    await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByText('Delete this hike?')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByText('Delete this hike?')).toBeNull();
    expect(get(visibleHikes)).toHaveLength(1);
    await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(get(visibleHikes)).toHaveLength(0));
    await screen.findByText("You haven't logged this route yet.");
  });

  it("delete takes the hike's line with it, and says so", async () => {
    await seed([hikeOf({ id: 'h1', routeId: 'r1', date: '2026-07-21', trackId: 't1' })], [trackOf({ id: 't1' })]);
    render(HikeLog, { routeId: 'r1' });
    const opener = screen.getByRole<HTMLButtonElement>('button', { name: 'Delete' });
    await fireEvent.click(opener);
    const box = screen.getByRole('alertdialog', { name: 'Delete this hike? Its line is deleted too.' });
    await fireEvent.click(within(box).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(get(visibleHikes)).toHaveLength(0));
    expect(get(trackRecords)).toEqual([]);
  });

  it('shows the sync error and no pending copy', async () => {
    await replaceAll({
      hikes: [{
        id: 'h1', routeId: 'r1', title: '', description: '', hideEnds: false, line: null, distanceM: null, ascentM: null, movingS: null, visible: false, date: '2026-07-21', notes: '', visibility: 'PRIVATE',
        notesVisibility: 'PRIVATE', startedAt: null, finishedAt: null, updatedAt: 'x',
        deleted: false, owner: null, pending: true, syncError: 'Too long'
      }],
      routeNotes: []
    });
    render(HikeLog, { routeId: 'r1' });
    expect(screen.getByText("Couldn't sync: Too long")).toBeTruthy();
    expect(screen.queryByText(/not synced yet/i)).toBeNull();
  });

  it.each([
    [{ refused: "Say how big the line's file is: at most 5 MB." }, "Its line couldn't be sent: This recording is too big to keep on your account."],
    [{ refused: 'Your hikes and routes fill the 200 MB an account can keep. Delete some to add more.' }, "Its line couldn't be sent: Your account is full."],
    [{ refused: 'Another hike has that line.' }, "Its line couldn't be sent: Another hike already has this line."],
    [{ refused: 'fileId must be a UUID (track_id)' }, "Its line couldn't be sent: The account would not take it."],
    [{ held: 'unverified' as const }, "Its line couldn't be sent: Verify your email address to keep lines on your account."],
    [{ held: 'too-many' as const }, "Its line couldn't be sent: Too many uploads for now. It will be tried again later."],
    // This phone's own reason is a sentence of its own, with what to do.
    [{ refused: NOTHING_IN_BOTH }, "This hike's line wasn't sent, because the part you kept on this device and the part kept on another of your devices don't overlap: move its start or end so that they do."]
  ])('a line that could not be sent says so of the line, not the hike: %o', async (why, says) => {
    const walked = walkOf({ id: 'h1', routeId: 'r1' }, trackOf({ id: 't1', uploaded: false }));
    await replaceAll({ hikes: [{ ...walked, line: { ...walked.line!, ...why } }], routeNotes: [] });
    render(HikeLog, { routeId: 'r1' });
    expect(screen.getByText(says)).toBeTruthy();
    expect(screen.queryByText(/^Couldn't sync/)).toBeNull();
    cleanup();
    // The hike itself comes first.
    await replaceAll({ hikes: [{ ...walked, syncError: 'Too long', line: { ...walked.line!, ...why } }], routeNotes: [] });
    render(HikeLog, { routeId: 'r1' });
    expect(screen.getByText("Couldn't sync: Too long")).toBeTruthy();
    expect(screen.queryByText(/its? line|hike's line/i)).toBeNull();
    cleanup();
    // Signed out of its account, there is nothing the hiker can do about it here.
    await replaceAll({ hikes: [{ ...walked, owner: 'another', line: { ...walked.line!, ...why } }], routeNotes: [] });
    render(HikeLog, { routeId: 'r1' });
    expect(screen.getByText(/Sign in to/)).toBeTruthy();
    expect(screen.queryByText(says)).toBeNull();
  });

  it('signed in: a pending hike shows Not synced yet', async () => {
    const user = { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const };
    const s = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user };
    configureSession({ storage: { load: () => s, save: () => {}, clear: () => {} }, baseUrl: 'http://srv' });
    restoreSession();
    try {
      await logHike({ routeId: 'r1', date: '2026-07-21', notes: 'x' });
      render(HikeLog, { routeId: 'r1' });
      expect(screen.getByText('Not synced yet')).toBeTruthy();
    } finally {
      configureSession();
    }
  });

  it("draws every field in the hike form as the page's field, whatever is added to it later", async () => {
    // A field merged in without the class would fall back to the browser's narrow box.
    const { container } = render(HikeLog, { routeId: 'r1' });
    await fireEvent.click(screen.getByRole('button', { name: 'Log a past hike' }));
    const fields = [...container.querySelectorAll('form textarea, form input[type="date"], form input[type="text"], form select')];
    expect(fields.length).toBeGreaterThan(0);
    for (const f of fields) expect(f.classList.contains('ks-input'), f.id).toBe(true);
  });

  it('planning notes stay open while they are emptied', async () => {
    render(HikeLog, { routeId: 'r1' });
    const box = screen.getByLabelText('Planning notes') as HTMLTextAreaElement;
    const fold = box.closest('details')!;
    fold.open = true;
    await fireEvent.input(box, { target: { value: 'bring water' } });
    await fireEvent.change(box);
    await waitFor(() => expect(get(routeNotes).get('r1')?.notes).toBe('bring water'));
    await fireEvent.input(box, { target: { value: '' } });
    await fireEvent.change(box);
    await waitFor(() => expect(get(routeNotes).get('r1')?.notes ?? '').toBe(''));
    expect(fold.open).toBe(true);
  });

  it('planning notes persist to routeNotes', async () => {
    render(HikeLog, { routeId: 'r1' });
    expect(screen.getByText('Only on this device for now.')).toBeTruthy();
    const box = screen.getByLabelText('Planning notes');
    await fireEvent.input(box, { target: { value: 'bring water' } });
    await fireEvent.change(box);
    await waitFor(() => expect(get(routeNotes).get('r1')?.notes).toBe('bring water'));
  });

  it('start attaches the plan prop', async () => {
    const plan = { main: 'r1/main/main', reversed: false };
    render(HikeLog, { routeId: 'r1', plan });
    await startViaSheet();
    await waitFor(() => expect(get(activeHike)?.plan).toEqual(plan));
  });

  it("signed out, an account's hikes are read-only with one hint; unowned ones stay editable", async () => {
    viewer.set(null);
    await replaceAll({
      hikes: [
        stored('a1', { owner: 'u1', notes: 'saved one' }),
        stored('a2', { owner: 'u1', notes: 'saved two', date: '2026-07-20' }),
        stored('free', { notes: 'on this phone', date: '2026-07-19' })
      ],
      routeNotes: []
    });
    render(HikeLog, { routeId: 'r1' });
    expect(screen.getByText('saved one')).toBeTruthy();
    expect(screen.getByText('saved two')).toBeTruthy();
    expect(screen.getAllByText('Sign in to change hikes saved to your account.')).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Delete' })).toHaveLength(1);
  });

  it('no hint when every hike here can be changed', async () => {
    viewer.set('u1');
    try {
      await replaceAll({ hikes: [stored('a1', { owner: 'u1' }), stored('free')], routeNotes: [] });
      render(HikeLog, { routeId: 'r1' });
      expect(screen.queryByText('Sign in to change hikes saved to your account.')).toBeNull();
      expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(2);
    } finally {
      viewer.set(null);
    }
  });

  it('the form limits the date to 1950..tomorrow and notes to 5000 characters', async () => {
    render(HikeLog, { routeId: 'r1' });
    await fireEvent.click(screen.getByRole('button', { name: 'Log a past hike' }));
    const date = screen.getByLabelText('Date') as HTMLInputElement;
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const p = (n: number) => String(n).padStart(2, '0');
    expect(date.min).toBe('1950-01-01');
    expect(date.max).toBe(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`);
    expect((screen.getByLabelText('Private notes') as HTMLTextAreaElement).maxLength).toBe(5000);
  });

  it('a date not written as YYYY-MM-DD is shown as written, not thrown on', async () => {
    await replaceAll({ hikes: [stored('odd', { date: '21/07/2026' })], routeNotes: [] });
    render(HikeLog, { routeId: 'r1' });
    expect(screen.getByText('21/07/2026')).toBeTruthy();
  });

  it('after Finish, Review the route opens the form for that hike and saving stores it', async () => {
    render(HikeLog, { routeId: 'r1', graded: true, gradeLevel: '3' });
    await startViaSheet();
    await fireEvent.click(await screen.findByRole('button', { name: 'End hike' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await fireEvent.click(await screen.findByRole('button', { name: 'Review the route' }));
    expect(screen.getByText('Compared with grade 3:')).toBeTruthy();
    await fireEvent.click(screen.getByRole('radio', { name: 'Harder' }));
    await fireEvent.click(screen.getByRole('radio', { name: '4' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Save review' }));
    await waitFor(() => expect(get(visibleHikes)[0].review).toEqual({ difficulty: 'HARDER', enjoyment: 4 }));
    await screen.findByText('Harder than graded · 4/5');
    expect(screen.queryByRole('button', { name: 'Save review' })).toBeNull();
  });

  it('the hike form says reviews are public and a hike shared with Everyone shows its month', async () => {
    render(HikeLog, { routeId: 'r1' });
    await fireEvent.click(screen.getByRole('button', { name: 'Log a past hike' }));
    expect(screen.getByText("Your notes are always private. Reviews are public; the month of a hike shared with Everyone shows on its review.")).toBeTruthy();
    expect(screen.queryByText(/For now only you/)).toBeNull();
  });

  it('each hike here opens as a page of its own', async () => {
    const hk = await logHike({ routeId: 'r1', date: '2026-07-14', notes: '' });
    render(HikeLog, { routeId: 'r1' });
    expect((await screen.findByRole('link', { name: /14 Jul/ })).getAttribute('href')).toBe(`/hike?id=${hk.id}`);
  });

  it('a finished hike that is locked to another account offers no review', async () => {
    render(HikeLog, { routeId: 'r1' });
    await startViaSheet();
    await fireEvent.click(await screen.findByRole('button', { name: 'End hike' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    const id = get(visibleHikes)[0].id;
    await screen.findByRole('button', { name: 'Review the route' });
    // What the hike came to is kept a moment after it ends: written while all is replaced, it would stay.
    await waitFor(() => expect(get(visibleHikes)[0].summary).toBeDefined());
    viewer.set(null);
    await replaceAll({ hikes: [{ ...get(visibleHikes)[0], id, owner: 'u1' }], routeNotes: [] });
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Review the route' })).toBeNull());
  });

  it('moving a reviewed hike into the future says why and keeps the form', async () => {
    await replaceAll({ hikes: [stored('a', { review: { enjoyment: 4 } })], routeNotes: [] });
    render(HikeLog, { routeId: 'r1' });
    await fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const t = new Date();
    t.setDate(t.getDate() + 1); // the date field allows tomorrow, which a review does not
    const p2 = (n: number) => String(n).padStart(2, '0');
    const tomorrow = `${t.getFullYear()}-${p2(t.getMonth() + 1)}-${p2(t.getDate())}`;
    await fireEvent.input(screen.getByLabelText('Date'), { target: { value: tomorrow } });
    await fireEvent.input(screen.getByLabelText('Private notes'), { target: { value: 'my typing' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await screen.findByText("This hike has a review, so its date can't be in the future. Pick another date or remove the review.");
    expect((screen.getByLabelText('Private notes') as HTMLTextAreaElement).value).toBe('my typing');
    expect(screen.queryByText(/Couldn't save that on this device/)).toBeNull();
  });

  it('an active hike offers no review', async () => {
    await startHike('r1');
    render(HikeLog, { routeId: 'r1' });
    expect(screen.queryByRole('button', { name: /review/i })).toBeNull();
  });

  it('a reviewed hike shows its summary and Edit review; an unreviewed one shows Add review', async () => {
    await replaceAll({
      hikes: [
        stored('a', { review: { difficulty: 'HARDER', enjoyment: 4 } }),
        stored('b', { date: '2026-07-20' })
      ],
      routeNotes: []
    });
    render(HikeLog, { routeId: 'r1', graded: true, gradeLevel: '3' });
    expect(screen.getByText('Harder than graded · 4/5')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Edit review/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Edit review, hike on 21 Jul 2026' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add review, hike on 20 Jul 2026' })).toBeTruthy();
  });

  it('an undated hike names its review button with the list wording', async () => {
    await replaceAll({ hikes: [stored('u', { date: null })], routeNotes: [] });
    render(HikeLog, { routeId: 'r1' });
    expect(screen.getByRole('button', { name: 'Add review, hike on Date not recorded' })).toBeTruthy();
  });

  it('the summary shows difficulty only when it is on the route\'s current scale', async () => {
    await replaceAll({ hikes: [stored('a', { review: { difficulty: 'EASY', enjoyment: 4 } })], routeNotes: [] });
    render(HikeLog, { routeId: 'r1', graded: true, gradeLevel: '3' });
    expect(screen.getByText('4/5')).toBeTruthy();
    expect(screen.queryByText(/Easy/)).toBeNull();
  });

  it('only one form is open: opening a review disables the other entry points', async () => {
    await replaceAll({ hikes: [stored('a'), stored('b', { date: '2026-07-20' })], routeNotes: [] });
    render(HikeLog, { routeId: 'r1' });
    await fireEvent.click(screen.getByRole('button', { name: 'Add review, hike on 21 Jul 2026' }));
    expect((screen.getByRole('button', { name: 'Add review, hike on 20 Jul 2026' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Log a past hike' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('a pending review shares the hike pending line (signed in: Not synced yet)', async () => {
    const user = { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const };
    const sess = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user };
    configureSession({ storage: { load: () => sess, save: () => {}, clear: () => {} }, baseUrl: 'http://srv' });
    restoreSession();
    try {
      await replaceAll({ hikes: [stored('a', { review: { enjoyment: 3 }, pending: true })], routeNotes: [] });
      render(HikeLog, { routeId: 'r1' });
      expect(screen.getByText('Not synced yet')).toBeTruthy();
      expect(screen.getByText('3/5')).toBeTruthy();
    } finally {
      configureSession();
    }
  });

  it('a locked hike (another owner) offers no review', async () => {
    viewer.set(null);
    await replaceAll({ hikes: [stored('a1', { owner: 'u1' })], routeNotes: [] });
    render(HikeLog, { routeId: 'r1' });
    expect(screen.queryByRole('button', { name: /review/i })).toBeNull();
  });

  it('a hike dated in the future offers no review', async () => {
    await replaceAll({ hikes: [stored('f', { date: '2999-01-01' })], routeNotes: [] });
    render(HikeLog, { routeId: 'r1' });
    expect(screen.queryByRole('button', { name: /review/i })).toBeNull();
  });

  describe('reporting', () => {
    const signIn = () => {
      const user = { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const };
      const sess = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user };
      configureSession({ storage: { load: () => sess, save: () => {}, clear: () => {} }, baseUrl: 'http://srv' });
      restoreSession();
    };

    it('an active hike shows Report something under Finish', async () => {
      signIn();
      try {
        await startHike('r1');
        const onreport = vi.fn();
        render(HikeLog, { routeId: 'r1', onreport });
        const finish = await screen.findByRole('button', { name: 'End hike' });
        const report = screen.getByRole('button', { name: 'Report something' });
        expect(finish.compareDocumentPosition(report) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        await fireEvent.click(report);
        expect(onreport).toHaveBeenCalled();
      } finally {
        configureSession();
      }
    });

    it('signed out shows the sign-in line instead', async () => {
      await startHike('r1');
      render(HikeLog, { routeId: 'r1' });
      await screen.findByRole('button', { name: 'End hike' });
      expect(screen.queryByRole('button', { name: 'Report something' })).toBeNull();
      const link = screen.getByRole('link', { name: 'Sign in to report what you see.' });
      expect(link.getAttribute('href')).toMatch(/\/account$/);
    });

    it('signed out with no server shows no sign-in line at all', async () => {
      cfg.url = null;
      await startHike('r1');
      const { container } = render(HikeLog, { routeId: 'r1' });
      await screen.findByRole('button', { name: 'End hike' });
      expect(screen.queryByText('Sign in to report what you see.')).toBeNull();
      expect(container.querySelector('a[href$="/account"]')).toBeNull();
    });
  });
});

describe('HikeLog: Still there?', () => {
  const user = { id: 'u1', displayName: 'Thandi', initials: 'T', role: 'USER' as const };
  const pub = (id: string, over: Partial<PublicReport> = {}): PublicReport => ({
    id, category: 'OBSTRUCTION', note: 'tree across the path', observedAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
    lastConfirmedAt: null, expiresAt: null, clearedAt: null, position: null, displayName: 'Bongi', unverified: false, stillThereVotes: 0, goneVotes: 0, votesNeeded: 2, ...over
  });
  const view = (over: Partial<RouteReportsView> = {}): RouteReportsView =>
    ({ active: [], history: [], mineHeld: [], minePending: [], mineIds: [], ...over });
  function signIn() {
    const s = { accessToken: 'a', accessExpiresAt: new Date(Date.now() + 600_000).toISOString(), refreshToken: 'r', user };
    configureSession({ storage: { load: () => s, save: () => {}, clear: () => {} }, baseUrl: 'http://srv' });
    restoreSession();
  }
  beforeEach(() => {
    rep.load.mockReset();
    rep.answer.mockClear();
    signIn();
  });
  afterEach(() => { configureSession(); });

  async function finishAHike() {
    await startViaSheet();
    await fireEvent.click(await screen.findByRole('button', { name: 'End hike' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
  }

  it("after Finish, Still there? lists others' active reports and Skip sends nothing", async () => {
    rep.load.mockResolvedValue(view({ active: [pub('a'), pub('b', { category: 'WATER', displayName: 'Sipho' })] }));
    render(HikeLog, { routeId: 'r1' });
    expect(screen.queryByRole('heading', { name: 'Still there?' })).toBeNull();
    await finishAHike();
    const card = (await screen.findByRole('heading', { name: 'Still there?' })).closest('section')!;
    expect(rep.load).toHaveBeenCalledWith('r1');
    expect(within(card).getByText('Obstruction (fallen tree, rockfall)')).toBeTruthy();
    expect(within(card).getByText('Water source')).toBeTruthy();
    expect(within(card).getAllByText('Seen 2 hours ago')).toHaveLength(2);
    expect(within(card).getAllByRole('button', { name: 'Still there' })).toHaveLength(2);
    await fireEvent.click(within(card).getByRole('button', { name: 'Skip' }));
    expect(screen.queryByRole('heading', { name: 'Still there?' })).toBeNull();
    expect(rep.answer).not.toHaveBeenCalled();
  });

  it('an answer from the card calls answerReport', async () => {
    rep.load.mockResolvedValue(view({ active: [pub('a')] }));
    render(HikeLog, { routeId: 'r1' });
    await finishAHike();
    await screen.findByRole('heading', { name: 'Still there?' });
    await fireEvent.click(screen.getByRole('button', { name: 'Gone' }));
    expect(rep.answer).toHaveBeenCalledWith('a', 'GONE');
    expect(screen.getByRole('button', { name: 'Gone' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Done' })).toBeTruthy();
  });

  it('own reports are not asked about', async () => {
    rep.load.mockResolvedValue(view({
      active: [pub('own', { displayName: 'Thandi', category: 'FIRE' }), pub('b', { category: 'WATER' })],
      mineIds: ['own']
    }));
    render(HikeLog, { routeId: 'r1' });
    await finishAHike();
    const card = (await screen.findByRole('heading', { name: 'Still there?' })).closest('section')!;
    expect(within(card).getByText('Water source')).toBeTruthy();
    expect(within(card).queryByText('Fire or fire damage')).toBeNull();
    expect(within(card).getAllByRole('button', { name: 'Gone' })).toHaveLength(1);
  });

  const dayOffset = (n: number) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    const p = (x: number) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  };
  async function logPast(date: string | null) {
    await fireEvent.click(screen.getByRole('button', { name: 'Log a past hike' }));
    if (date) await fireEvent.input(screen.getByLabelText('Date'), { target: { value: date } });
    else await fireEvent.click(screen.getByLabelText("I don't remember the date"));
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    // The form closes only after save() has decided whether to ask: a settled point to assert on.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save hike' })).toBeNull());
    expect(get(visibleHikes)).toHaveLength(1);
  }

  it('after logging a hike dated yesterday, Still there? asks', async () => {
    rep.load.mockResolvedValue(view({ active: [pub('a')] }));
    render(HikeLog, { routeId: 'r1' });
    await logPast(dayOffset(-1));
    await screen.findByRole('heading', { name: 'Still there?' });
  });

  it('after logging a hike dated today, Still there? asks', async () => {
    rep.load.mockResolvedValue(view({ active: [pub('a')] }));
    render(HikeLog, { routeId: 'r1' });
    await logPast(dayOffset(0));
    await screen.findByRole('heading', { name: 'Still there?' });
  });

  it('a back-dated log asks nothing: an answer would freshen a report nobody has seen lately', async () => {
    rep.load.mockResolvedValue(view({ active: [pub('a')] }));
    render(HikeLog, { routeId: 'r1' });
    await logPast(dayOffset(-2));
    expect(rep.load).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: 'Still there?' })).toBeNull();
  });

  it('a log with no date asks nothing', async () => {
    rep.load.mockResolvedValue(view({ active: [pub('a')] }));
    render(HikeLog, { routeId: 'r1' });
    await logPast(null);
    expect(rep.load).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: 'Still there?' })).toBeNull();
  });

  it('finishing a hike started three days ago asks nothing', async () => {
    rep.load.mockResolvedValue(view({ active: [pub('a')] }));
    const started = new Date();
    started.setDate(started.getDate() - 3);
    await replaceAll({ hikes: [stored('old', { date: dayOffset(-3), startedAt: started.toISOString() })], routeNotes: [] });
    render(HikeLog, { routeId: 'r1' });
    await fireEvent.click(await screen.findByRole('button', { name: 'End hike' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await screen.findByText('Hike ended. Nice one.');
    expect(rep.load).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: 'Still there?' })).toBeNull();
  });

  it('finishing a hike started earlier today asks', async () => {
    rep.load.mockResolvedValue(view({ active: [pub('a')] }));
    const started = new Date();
    started.setHours(0, 30, 0, 0);
    await replaceAll({ hikes: [stored('today', { date: dayOffset(0), startedAt: started.toISOString() })], routeNotes: [] });
    render(HikeLog, { routeId: 'r1' });
    await fireEvent.click(await screen.findByRole('button', { name: 'End hike' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await screen.findByRole('heading', { name: 'Still there?' });
  });

  it('signed out, nothing is asked', async () => {
    configureSession();
    rep.load.mockResolvedValue(view({ active: [pub('a')] }));
    render(HikeLog, { routeId: 'r1' });
    await finishAHike();
    await screen.findByText('Hike ended. Nice one.');
    expect(rep.load).not.toHaveBeenCalled();
  });
});

describe('HikeLog and live position', () => {
  let watches = 0;
  let stops = 0;
  beforeEach(() => {
    watches = 0;
    stops = 0;
    setSource({ watch: () => { watches++; return () => { stops++; }; } });
  });
  afterEach(() => { stopLive(); setSource(webSource); });

  it('Start hike starts live position and Finish stops it', async () => {
    render(HikeLog, { routeId: 'r1', hasLocation: true });
    await startViaSheet();
    await fireEvent.click(await screen.findByRole('button', { name: 'End hike' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await screen.findByText('Hike ended. Nice one.');
    expect(watches).toBe(1);
    expect(stops).toBe(1);
    expect(get(livePosition).on).toBe(false);
  });

  it('Finish also stops a live position the page turned on', async () => {
    await startHike('r1');
    render(HikeLog, { routeId: 'r1', hasLocation: true });
    startLive();
    await fireEvent.click(screen.getByRole('button', { name: 'End hike' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await screen.findByText('Hike ended. Nice one.');
    expect(get(livePosition).on).toBe(false);
  });

  it('a route with no map position never starts the GPS', async () => {
    render(HikeLog, { routeId: 'r1', hasLocation: false });
    await startViaSheet();
    await screen.findByRole('button', { name: 'End hike' });
    expect(watches).toBe(0);
  });

  it('leaving the page stops a live position Start hike turned on', async () => {
    const { unmount } = render(HikeLog, { routeId: 'r1', hasLocation: true });
    await startViaSheet();
    await screen.findByRole('button', { name: 'End hike' });
    await waitFor(() => expect(get(livePosition).on).toBe(true));
    unmount();
    expect(get(livePosition).on).toBe(false);
    expect(stops).toBe(1);
  });

  it('moving to another route stops it too', async () => {
    const { rerender } = render(HikeLog, { routeId: 'r1', hasLocation: true });
    await startViaSheet();
    await waitFor(() => expect(get(livePosition).on).toBe(true));
    await rerender({ routeId: 'r2', hasLocation: true });
    expect(get(livePosition).on).toBe(false);
  });

  it('leaving while the start is still saving never turns the GPS on', async () => {
    const { unmount } = render(HikeLog, { routeId: 'r1', hasLocation: true });
    await fireEvent.click(screen.getByRole('button', { name: 'Start hike' }));
    void fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    unmount();
    await waitFor(() => expect(get(activeHike)?.routeId).toBe('r1'));
    await new Promise((r) => setTimeout(r, 20));
    expect(watches).toBe(0);
  });
});

describe('HikeLog: the start sheet', () => {
  beforeEach(() => {
    nav.native = false;
    nav.startTrack.mockClear();
    nav.stopTrack.mockClear();
    localStorage.clear();
  });
  afterEach(() => { nav.native = false; vi.unstubAllGlobals(); });

  it('Start hike opens the sheet and starts nothing by itself', async () => {
    render(HikeLog, { routeId: 'r1' });
    await fireEvent.click(screen.getByRole('button', { name: 'Start hike' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(get(activeHike)).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(get(activeHike)).toBeNull();
  });

  it('in the app, Start records, and Finish stops that recording', async () => {
    nav.native = true;
    render(HikeLog, { routeId: 'r1' });
    await startViaSheet();
    await waitFor(() => expect(nav.startTrack).toHaveBeenCalled());
    await fireEvent.click(await screen.findByRole('button', { name: 'End hike' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await waitFor(() => expect(nav.stopTrack).toHaveBeenCalled());
  });

  it("Don't record starts the hike without the recorder", async () => {
    nav.native = true;
    render(HikeLog, { routeId: 'r1' });
    await fireEvent.click(screen.getByRole('button', { name: 'Start hike' }));
    await fireEvent.click(screen.getByRole('checkbox', { name: "Don't record" }));
    await fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await screen.findByRole('button', { name: 'End hike' });
    expect(nav.startTrack).not.toHaveBeenCalled();
  });

  it('on the website nothing records', async () => {
    render(HikeLog, { routeId: 'r1' });
    await startViaSheet();
    await screen.findByRole('button', { name: 'End hike' });
    expect(nav.startTrack).not.toHaveBeenCalled();
  });

  const savedSession = (hikeId: string) => JSON.stringify({
    hikeId, plan: { coords: [] }, items: [], crumbs: [], notices: { shownIds: [], passed: [] }
  });

  it('after a reload, Finish ends the saved session and stops its recording', async () => {
    const hike = await startHike('r1');
    localStorage.setItem('ks-hike-session', savedSession(hike.id));
    localStorage.setItem('ks-hike-recording', hike.id);
    render(HikeLog, { routeId: 'r1' });
    await fireEvent.click(screen.getByRole('button', { name: 'End hike' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await screen.findByText('Hike ended. Nice one.');
    await waitFor(() => expect(nav.stopTrack).toHaveBeenCalled());
    expect(localStorage.getItem('ks-hike-session')).toBeNull();
    expect(localStorage.getItem('ks-hike-recording')).toBeNull();
    expect(get(activeHike)).toBeNull();
  });

  it('End that hike and start here ends the old one and takes a new recording', async () => {
    nav.native = true;
    const old = await startHike('other');
    localStorage.setItem('ks-hike-session', savedSession(old.id));
    localStorage.setItem('ks-hike-recording', old.id);
    render(HikeLog, { routeId: 'r1' });
    await startViaSheet('End that hike and start here');
    await waitFor(() => expect(nav.startTrack).toHaveBeenCalled());
    expect(nav.stopTrack).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('ks-hike-session')).toBeNull();
    await waitFor(() => expect(localStorage.getItem('ks-hike-recording')).toBe(get(activeHike)!.id));
    expect(get(activeHike)?.routeId).toBe('r1');
  });

  it("gives the sheet the other routes' lines to join", async () => {
    resetRouteLinesForTests();
    const line = (routeId: string, coordinates: number[][]) => ({
      type: 'Feature', properties: { routeId, segmentId: `${routeId}/main/main`, role: 'main' }, geometry: { type: 'LineString', coordinates }
    });
    const up = [[18.432, -33.987, 100], [18.418, -33.978, 700]] as [number, number, number][];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
      ok: true,
      json: async () => String(url).endsWith('routes-index.json')
        ? [{ id: 'r2', title: 'Nursery Ravine' }]
        : { type: 'FeatureCollection', features: [line('r2', [[18.4322, -33.9871, 100], [18.418, -33.9807, 700]])] }
    })));
    render(HikeLog, { routeId: 'r1', route: { id: 'r1', title: 'Skeleton Gorge' }, coords: up });
    await fireEvent.click(screen.getByRole('button', { name: 'Start hike' }));
    await fireEvent.click(screen.getByRole('checkbox', { name: /^Hiking mode/ }));
    expect(await screen.findByRole('radio', { name: 'Nursery Ravine' })).toBeTruthy();
    // Read once, however often the sheet is opened.
    const reads = vi.mocked(fetch).mock.calls.length;
    await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Start hike' }));
    await fireEvent.click(screen.getByRole('checkbox', { name: /^Hiking mode/ }));
    expect(screen.getByRole('radio', { name: 'Nursery Ravine' })).toBeTruthy();
    expect(vi.mocked(fetch).mock.calls.length).toBe(reads);
  });
});

describe('the readiness check in the start sheet', () => {
  it('shows the page\'s check inside the sheet, and never stops the start', async () => {
    const ready = createRawSnippet(() => ({ render: () => '<p>Map needs a connection on the website</p>' }));
    render(HikeLog, { routeId: 'r1', ready });
    expect(screen.queryByText('Map needs a connection on the website')).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Start hike' }));
    expect(within(screen.getByRole('dialog')).getByText('Map needs a connection on the website')).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await screen.findByRole('button', { name: 'End hike' });
    expect(screen.queryByText('Map needs a connection on the website')).toBeNull();
  });
});

describe('HikeLog: description and photos', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
  });

  it('the Description field saves through updateHike', async () => {
    await replaceAll({ hikes: [stored('h1')], routeNotes: [] });
    render(HikeLog, { routeId: 'r1' });
    await fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const box = screen.getByLabelText('Description') as HTMLTextAreaElement;
    expect(box.maxLength).toBe(5000);
    expect(screen.getByText('What friends will read. Your notes stay private.')).toBeTruthy();
    await fireEvent.input(box, { target: { value: 'A windy one.' } });
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await waitFor(() => expect(get(visibleHikes).find((h) => h.id === 'h1')!.description).toBe('A windy one.'));
  });

  it('a finished hike shows Photos and a planned one does not', async () => {
    await replaceAll({ hikes: [stored('past'), stored('ahead', { date: '2099-01-01' })], routeNotes: [] });
    render(HikeLog, { routeId: 'r1' });
    const sections = await screen.findAllByRole('heading', { name: 'Photos' });
    expect(sections).toHaveLength(1);
  });
});

it('does not say the route was never logged while the hikes are still being read', async () => {
  journalLoaded.set(false);
  try {
    render(HikeLog, { routeId: 'r1' });
    expect(screen.getByRole('status').textContent).toBe('Loading…');
    expect(screen.queryByText("You haven't logged this route yet.")).toBeNull();
    journalLoaded.set(true);
    expect(await screen.findByText("You haven't logged this route yet.")).toBeTruthy();
    expect(screen.queryByText('Loading…')).toBeNull();
  } finally {
    journalLoaded.set(true);
  }
});

it('says that the hikes could not be read, as an alert', async () => {
  journalUnreadable.set(true);
  render(HikeLog, { routeId: 'r1' });
  expect(screen.getByRole('alert').textContent).toBe("The hikes here couldn't be read. Close Spoorsny and open it again.");
  journalUnreadable.set(false);
});

describe('while the update could not be finished', () => {
  it('does not say the route was never logged, but where to try again; then the hikes here are listed', async () => {
    await failMove([hikeOf({ id: 'h1', routeId: 'r1', date: '2026-07-21' })]);
    render(HikeLog, { routeId: 'r1' });
    expect(screen.getByText("The hikes here can't be shown yet. Open Hikes and choose Try again.")).toBeTruthy();
    expect(screen.queryByText("You haven't logged this route yet.")).toBeNull();
    expect(screen.queryByRole('button', { name: 'Log a past hike' })).toBeNull();
    await movedAgain(moveStores);
    expect(await screen.findByText('21 Jul 2026')).toBeTruthy();
    expect(screen.queryByText(/can't be shown yet/)).toBeNull();
  });
});
