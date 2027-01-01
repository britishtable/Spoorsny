import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { tick } from 'svelte';
import { get } from 'svelte/store';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';

const h = vi.hoisted(() => ({ track: null as unknown as import('svelte/store').Writable<unknown>, fail: false, ready: Promise.resolve() as Promise<void> }));
vi.mock('$lib/native/flag', () => ({ NATIVE: true }));
vi.mock('$lib/native/track-recorder-plugin', () => ({ TrackRecorder: { setAlerts: async () => {}, clearAlerts: async () => {}, mark: async () => {} } }));
vi.mock('../track/recorder', async () => {
  const { writable } = await import('svelte/store');
  h.track = writable({ recording: false, points: [], problem: null });
  return {
    TrackNotReadError: class extends Error {}, trackReady: () => h.ready,
    trackState: h.track, waypoints: writable([]), startTrack: async () => {}, stopTrack: async () => {}, flushTrack: async () => {},
    clearTrack: async () => h.track.set({ recording: false, points: [], problem: null })
  };
});
vi.mock('../journal/db', async (original) => {
  const db = await original<typeof import('../journal/db')>();
  // With a line in it: a recording's own save, not the hike's.
  return { ...db, writeLibrary: async (w: Parameters<typeof db.writeLibrary>[0]) => { if (h.fail && w.points?.length) throw new Error('full'); return db.writeLibrary(w); } };
});
vi.mock('../tracks/layer', () => ({ trackRegion: () => null }));
vi.mock('../position/live', () => ({ startLive: () => Symbol('live'), stopLive: () => {} }));

import EndHikeSheet from './EndHikeSheet.svelte';
import * as journal from '../journal/store';
import { activeHike, deleteHike, hikes, logHike, replaceAll, startHike } from '../journal/store';
import { newLine } from '../tracks/measure';
import { claimRecording } from '../hike/recording';
import { TrackNotReadError } from '../track/recorder';

const LINE = expect.objectContaining({ source: 'recorded' });

/** The End hike sheet of the app, over `points` recorded, each a minute after the last. */
async function open(points: number, { own = false, recording = true, locked = false, at = undefined as string | undefined } = {}) {
  const hike = await startHike('r1');
  if (locked) await replaceAll({ hikes: [{ ...get(hikes).get(hike.id)!, owner: 'u1' }], routeNotes: [] });
  if (own) claimRecording(hike.id);
  const from = Date.now();
  h.track.set({ recording, points: Array.from({ length: points }, (_, i) => ({ lon: 18.4, lat: -33.9 + i / 100, at: from + i * 60_000, accuracy: 5 })), problem: null });
  const onfinished = vi.fn();
  render(EndHikeSheet, { hikeId: hike.id, at, onfinished, ondiscarded: vi.fn(), onclose: vi.fn() });
  await new Promise((r) => setTimeout(r));
  return { id: hike.id, onfinished };
}
const NONE = 'This hike will be saved without a line.';
const KEPT = 'This hike will be saved without a line, and the recording on the map stays there for you to save as a hike or clear.';
const APART = 'This hike will be saved without a line, and what was recorded is saved as a separate hike that only you can see.';
const PART = 'The line ends where the hike did. The rest of the recording is kept, and only you can see it. You can move the end later, on the hike\'s page.';
/** A time from now, by when one of the points is taken each minute. */
const inMinutes = (min: number) => new Date(Date.now() + min * 60_000).toISOString();
const said = () => screen.queryByText(/without a line/)?.textContent ?? null;

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
});
beforeEach(async () => {
  h.fail = false;
  h.ready = Promise.resolve();
  localStorage.clear();
  h.track.set({ recording: false, points: [], problem: null });
  await replaceAll({ hikes: [], routeNotes: [] });
});

describe('ending a hike that is saved with no line', () => {
  it('says so when nothing was recorded, and not as an error', async () => {
    await open(0, { recording: false });
    expect(said()).toBe(NONE);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(NONE).className).not.toContain('error');
  });

  it("says so when the hike's own recording has no line in it, until it has", async () => {
    await open(1, { own: true });
    expect(said()).toBe(NONE);
    h.track.set({ recording: true, points: [{ at: 1 }, { at: 2 }], problem: null });
    await tick();
    expect(said()).toBeNull();
  });

  it("says that a recording that is not the hike's stays on the recorder, paused or running", async () => {
    await open(2, { recording: false });
    expect(said()).toBe(KEPT);
    h.track.set({ recording: true, points: [], problem: null });
    await tick();
    expect(said()).toBe(KEPT);
  });

  it('says where the line ends when the hike ended before now', async () => {
    const { id, onfinished } = await open(4, { own: true, at: inMinutes(1.5) });
    expect(screen.getByText(PART).getAttribute('role')).toBe('status');
    expect(said()).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await waitFor(() => expect(onfinished).toHaveBeenCalled());
    expect([...get(hikes).keys()]).toEqual([id]);
    expect(get(hikes).get(id)!.line).toMatchObject({ source: 'recorded', part: { from: null } });
  });

  it('says nothing of the line where the hike ended after the last of it', async () => {
    await open(2, { own: true, at: inMinutes(5) });
    expect(screen.queryByText(PART)).toBeNull();
    expect(said()).toBeNull();
  });

  it.each([['before its second point', { at: 0.5 }], ['signed out of its account', { at: 1.5, locked: true }]])(
    'says where the recording goes when the hike ended before now: %s', async (_why, { at, ...how }) => {
      await open(4, { own: true, at: inMinutes(at), ...how });
      expect(said()).toBe(APART);
      expect(screen.queryByText(PART)).toBeNull();
    });

  it("says that the line goes to a separate hike when signed out of the hike's account, as it then does", async () => {
    const { id, onfinished } = await open(2, { own: true, locked: true });
    expect(said()).toBe(APART);
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await waitFor(() => expect(onfinished).toHaveBeenCalled());
    const all = get(hikes);
    expect(all.get(id)!.finishedAt).not.toBeNull();
    expect(all.get(id)!.line).toBeNull();
    expect([...all.values()].filter((h) => h.id !== id)).toEqual([expect.objectContaining({ line: LINE, visibility: 'PRIVATE' })]);
  });

  it('signed out, one that ended before now has its recording as a separate hike too', async () => {
    await open(2, { own: true, locked: true, at: new Date().toISOString() });
    expect(said()).toBe(APART);
  });

  it('says nothing when the hike has its line, nor while it is saved', async () => {
    const { onfinished } = await open(2, { own: true });
    expect(said()).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await waitFor(() => expect(onfinished).toHaveBeenCalled());
    // The recorder is empty by now, and the sheet not yet gone.
    expect(said()).toBeNull();
  });

  it('says nothing before the recorder has been read; tapped by then, it waits, and asks again if there is no line', async () => {
    let read = () => {};
    h.ready = new Promise((done) => (read = done));
    const { id, onfinished } = await open(0, { own: true, recording: false });
    expect(said()).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await screen.findByRole('button', { name: 'Saving…' });
    expect(said()).toBeNull();
    read();
    await waitFor(() => expect(said()).toBe(NONE));
    expect(get(hikes).get(id)!.finishedAt).toBeNull();
    expect(onfinished).not.toHaveBeenCalled();
    await fireEvent.click(await screen.findByRole('button', { name: 'Save hike' }));
    await waitFor(() => expect(onfinished).toHaveBeenCalled());
  });

  it('tapped before the recorder has been read, a hike with its line is asked how others see it before it is saved', async () => {
    let read = () => {};
    h.ready = new Promise((done) => (read = done));
    const { id, onfinished } = await open(2, { own: true });
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    read();
    await fireEvent.click(await screen.findByRole('switch', { name: 'Hide where it starts and ends' }));
    expect(screen.getByRole('status').textContent).toBe('This hike has a line. Check how others see it, then save.');
    expect(onfinished).not.toHaveBeenCalled();
    await fireEvent.click(await screen.findByRole('button', { name: 'Save hike' }));
    await waitFor(() => expect(onfinished).toHaveBeenCalled());
    expect(get(hikes).get(id)).toMatchObject({ line: { source: 'recorded' }, hideEnds: true });
  });

  it('tapped before then, one that only the hiker will see is saved without another question', async () => {
    let read = () => {};
    h.ready = new Promise((done) => (read = done));
    const { id, onfinished } = await open(2, { own: true });
    await fireEvent.click(screen.getByRole('radio', { name: 'Just me' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    read();
    await waitFor(() => expect(onfinished).toHaveBeenCalled());
    expect(get(hikes).get(id)!.line).toEqual(LINE);
  });

  it('with a recorder that cannot be read, keeps the hike going and says so', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.ready = Promise.reject(new TrackNotReadError());
    h.ready.catch(() => {});
    const { id, onfinished } = await open(0, { own: true, recording: false });
    expect(said()).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    expect((await screen.findByRole('alert')).textContent).toBe("Spoorsny couldn't read what was recorded for this hike, so it hasn't ended. Close the app and open it again.");
    expect(get(hikes).get(id)!.finishedAt).toBeNull();
    expect(onfinished).not.toHaveBeenCalled();
    expect(said()).toBeNull();
  });

  it('says nothing of it once the hike has ended', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.fail = true;
    await open(2, { own: true, at: new Date().toISOString() });
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await screen.findByRole('alert');
    expect(said()).toBeNull();
  });
});

describe('Hide where it starts and ends', () => {
  const hide = () => screen.queryByRole('switch', { name: 'Hide where it starts and ends' }) as HTMLInputElement | null;

  it.each([[false], [true]])('is asked of a hike with its line, off, and saved as answered: %s', async (on) => {
    const { id, onfinished } = await open(2, { own: true });
    expect(hide()!.checked).toBe(false);
    expect(screen.getByText(/^Others see exactly where your line starts and ends\./)).toBeTruthy();
    if (on) await fireEvent.click(hide()!);
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await waitFor(() => expect(onfinished).toHaveBeenCalled());
    expect(get(hikes).get(id)).toMatchObject({ line: { source: 'recorded' }, hideEnds: on });
  });

  it.each([[false], [true]])('of one that hides them, is on, and shows them only when turned off: %s', async (off) => {
    const { id, onfinished } = await open(2, { own: true });
    // From another phone, after the sheet opened.
    await replaceAll({ hikes: [{ ...get(hikes).get(id)!, hideEnds: true }], routeNotes: [] });
    await tick();
    expect(hide()!.checked).toBe(true);
    if (off) await fireEvent.click(hide()!);
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await waitFor(() => expect(onfinished).toHaveBeenCalled());
    expect(get(hikes).get(id)).toMatchObject({ line: { source: 'recorded' }, hideEnds: !off });
    expect(get(hikes).get(id)!.showEndsChosen).toBe(off ? true : undefined);
  });
});

describe('the line of a hike that ended before now', () => {
  it('has its own ends compared with the places other hikes hide, and how others see it is asked', async () => {
    // Another hike hides a place by the recording's end, where this one never was.
    await replaceAll({ hikes: [], routeNotes: [] });
    const other = await logHike({ routeId: null, date: null, notes: '', hideEnds: true }, newLine('o1', {
      name: 'Home', marks: [], segments: [[[18.4, -33.87, null, 1], [18.5, -33.5, null, 2]]]
    }, 'recorded'));
    await open(4, { own: true, at: inMinutes(1.5) });
    const words = () => screen.getByRole('switch', { name: 'Hide where it starts and ends' }).closest('.hide-ends')!.querySelector('p')!.textContent;
    const apart = words();
    expect(screen.getByRole('switch', { name: 'Show the route first' })).toBeTruthy();
    cleanup();
    await deleteHike(get(activeHike)!.id);
    await open(4, { own: true });
    expect(words()).not.toBe(apart);
    expect(other.hideEnds).toBe(true);
  });
});

describe('Show the route first', () => {
  const lead = () => screen.queryByRole('switch', { name: 'Show the route first' }) as HTMLInputElement | null;

  it('is asked of a hike with its line, off, and is saved with it', async () => {
    const { id, onfinished } = await open(2, { own: true });
    expect(lead()!.checked).toBe(false);
    expect(screen.getByText('Friends see the map before your photos.')).toBeTruthy();
    await fireEvent.click(lead()!);
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await waitFor(() => expect(onfinished).toHaveBeenCalled());
    expect(get(hikes).get(id)).toMatchObject({ line: { source: 'recorded' }, routeFirst: true });
  });

  it('is not asked of one that only the hiker will see, nor sent for it', async () => {
    const { id, onfinished } = await open(2, { own: true });
    await fireEvent.click(lead()!);
    await fireEvent.click(screen.getByRole('radio', { name: 'Just me' }));
    expect(lead()).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await waitFor(() => expect(onfinished).toHaveBeenCalled());
    expect(get(hikes).get(id)).not.toHaveProperty('routeFirst');
  });

  it.each([
    ['nothing was recorded', 0, {}], ["the recording is not the hike's", 2, {}], ['it ended before now', 2, { own: true, at: new Date().toISOString() }],
    ['it is an account\'s, signed out', 2, { own: true, locked: true }]
  ] as const)('is not asked when %s', async (_why, points, how) => {
    await open(points, how);
    expect(lead()).toBeNull();
  });
});
