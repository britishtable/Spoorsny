import { render, screen, fireEvent, waitFor } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';

const h = vi.hoisted(() => ({
  track: { recording: false, points: [] as { at: number }[], problem: null as string | null },
  stopTrack: vi.fn(async () => {}), clearTrack: vi.fn(async () => {}), fail: false
}));
vi.mock('../track/recorder', () => ({
  TrackNotReadError: class extends Error {}, trackReady: async () => {},
  trackState: { subscribe(run: (v: unknown) => void) { run(h.track); return () => {}; } },
  waypoints: { subscribe(run: (v: unknown) => void) { run([]); return () => {}; } },
  startTrack: vi.fn(async () => {}), stopTrack: h.stopTrack, clearTrack: h.clearTrack, flushTrack: vi.fn(async () => {})
}));
vi.mock('../position/live', () => ({ startLive: () => Symbol('live'), stopLive: () => {} }));
vi.mock('../journal/db', async (original) => {
  const db = await original<typeof import('../journal/db')>();
  return { ...db, writeLibrary: async (x: Parameters<typeof db.writeLibrary>[0]) => { if (h.fail) throw new Error('full'); return db.writeLibrary(x); } };
});

import EndHikeSheet from './EndHikeSheet.svelte';
import * as journal from '../journal/store';
import { finishHike, hikes, newHikeVisibility, replaceAll, startHike, updateHike } from '../journal/store';
import { claimRecording, recordingOwner } from '../hike/recording';
import { waitForMove } from '../journal/db';
import { NotMovedError } from '../library/move-stores';

const now = (id: string) => get(hikes).get(id)!;
async function open(over: Record<string, unknown> = {}) {
  const hike = await startHike('r1');
  const on = { onfinished: vi.fn(), ondiscarded: vi.fn(), onclose: vi.fn() };
  render(EndHikeSheet, { hikeId: hike.id, ...on, ...over });
  return { id: hike.id, ...on };
}
const checked = () => (screen.getAllByRole('radio') as HTMLInputElement[]).find((r) => r.checked)?.value;

beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.setAttribute('open', ''); };
});
beforeEach(async () => {
  h.fail = false;
  h.track = { recording: false, points: [], problem: null };
  h.stopTrack.mockClear(); h.clearTrack.mockClear();
  localStorage.clear();
  newHikeVisibility.set('FRIENDS');
  await replaceAll({ hikes: [], routeNotes: [] });
});

describe('finishing', () => {
  it('asks who sees it, starting on the default and saying so, and nothing is finished before the answer', async () => {
    newHikeVisibility.set('PUBLIC');
    const s = await open();
    expect(screen.getByRole('dialog', { name: 'End this hike?' })).toBeTruthy();
    expect(checked()).toBe('PUBLIC');
    expect(screen.getByText(/Your default is Everyone\./)).toBeTruthy();
    expect(now(s.id).finishedAt).toBeNull();
    await fireEvent.click(screen.getByRole('radio', { name: 'Just me' }));
    expect(screen.getByText(/Only you can see this hike\./)).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await waitFor(() => expect(s.onfinished).toHaveBeenCalledWith(s.id, expect.objectContaining({ passed: [] })));
    // In one write: it was never finished and shared as anything else.
    expect(now(s.id)).toMatchObject({ visibility: 'PRIVATE', shareConfirmed: true, pending: true });
    expect(now(s.id).finishedAt).not.toBeNull();
  });

  it('on the website, which has no recorder, says nothing of a line', async () => {
    await open();
    expect(screen.queryByText(/without a line/)).toBeNull();
  });

  it('Keep hiking leaves it under way', async () => {
    const s = await open();
    await fireEvent.click(screen.getByRole('button', { name: 'Keep hiking' }));
    expect(s.onclose).toHaveBeenCalled();
    expect(now(s.id).finishedAt).toBeNull();
  });

  it('follows a default that arrives late, but not over an answer, or one given while hiking', async () => {
    const s = await open();
    newHikeVisibility.set('PRIVATE');
    await waitFor(() => expect(checked()).toBe('PRIVATE'));
    await updateHike(s.id, { visibility: 'PUBLIC' });
    await waitFor(() => expect(checked()).toBe('PUBLIC'));
    await fireEvent.click(screen.getByRole('radio', { name: 'Friends' }));
    newHikeVisibility.set('PUBLIC');
    await new Promise((r) => setTimeout(r));
    expect(checked()).toBe('FRIENDS');
  });

  it.each([[[], ''], [[{ at: 1 }, { at: 2 }], ' Your recording is kept.']])('says where to finish the update when that is why it cannot be ended or discarded (%#)', async (points, kept) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    h.track = { recording: false, points, problem: null };
    const s = await open();
    waitForMove(() => Promise.reject(new NotMovedError()));
    try {
      const said = `The update could not be finished, so this cannot be saved yet. Open Hikes and choose Try again.${kept}`;
      await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
      expect((await screen.findByRole('alert')).textContent).toBe(said);
      await fireEvent.click(screen.getByRole('button', { name: 'Discard this hike' }));
      await fireEvent.click(await screen.findByRole('button', { name: 'Discard hike' }));
      expect((await screen.findByRole('alert')).textContent).toBe(said);
      expect(now(s.id)).toMatchObject({ finishedAt: null, deleted: false });
    } finally { waitForMove(() => null); }
  });

  it('one that could not be saved is still going, and says so', async () => {
    const s = await open();
    h.fail = true;
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't end the hike. It's still going: try again.");
    expect(now(s.id).finishedAt).toBeNull();
    expect(s.onfinished).not.toHaveBeenCalled();
  });

  it("an account's hike, signed out: finished as its owner's alone, and not theirs to discard here", async () => {
    const hike = await startHike('r1');
    await replaceAll({ hikes: [{ ...now(hike.id), owner: 'u1' }], routeNotes: [] });
    const onfinished = vi.fn();
    render(EndHikeSheet, { hikeId: hike.id, onfinished, ondiscarded: vi.fn(), onclose: vi.fn() });
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByText("You're signed out of the account this hike is saved to, so only you will see it. Sign in to share it or to discard it.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Discard this hike' })).toBeNull();
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await waitFor(() => expect(onfinished).toHaveBeenCalled());
    expect(now(hike.id).visibility).toBe('PRIVATE');
  });
});

describe('a second tap while the page is still leaving', () => {
  it('on Save finishes the hike once', async () => {
    const s = await open();
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await waitFor(() => expect(s.onfinished).toHaveBeenCalled());
    const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Saving…' });
    expect(button.disabled).toBe(true);
    await fireEvent.submit(button.closest('form')!);
    await new Promise((r) => setTimeout(r, 20));
    expect(s.onfinished).toHaveBeenCalledTimes(1);
  });

  it('on Discard discards it once', async () => {
    const s = await open({ start: 'discard' });
    await fireEvent.click(screen.getByRole('button', { name: 'Discard hike' }));
    await waitFor(() => expect(s.ondiscarded).toHaveBeenCalled());
    const button = await screen.findByRole<HTMLButtonElement>('button', { name: 'Discarding…' });
    expect(button.disabled).toBe(true);
    await fireEvent.click(button);
    expect(s.ondiscarded).toHaveBeenCalledTimes(1);
  });
});

describe('a hike finished while the sheet is open', () => {
  it('its recording not saved: says so, keeps asking, and the last answer is the one kept', async () => {
    const s = await open({ at: new Date().toISOString() });
    claimRecording(s.id);
    h.track = { recording: true, points: [{ at: Date.now() }, { at: Date.now() }], problem: null };
    const full = vi.spyOn(journal, 'logHike').mockRejectedValue(new Error('full'));
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    expect((await screen.findByRole('alert')).textContent).toBe("The hike has ended, but its recording couldn't be saved. Try again, or close this and save it from the map.");
    expect(now(s.id)).toMatchObject({ visibility: 'FRIENDS' });
    expect(screen.getByRole('dialog', { name: 'This hike has ended' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Discard this hike' })).toBeNull();
    await fireEvent.click(screen.getByRole('radio', { name: 'Just me' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Save hike' }));
    await waitFor(() => expect(now(s.id).visibility).toBe('PRIVATE'));
    await screen.findByRole('alert');
    // Closed as it is: the recording stops, and its line stays to be saved.
    h.stopTrack.mockClear();
    await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(s.onclose).toHaveBeenCalled();
    await waitFor(() => expect(recordingOwner()).toBeNull());
    expect(h.clearTrack).not.toHaveBeenCalled();
  });

  it('discarding it keeps it, and says so', async () => {
    const s = await open({ start: 'discard' });
    await finishHike(s.id, { visibility: 'FRIENDS' });
    await fireEvent.click(screen.getByRole('button', { name: 'Discard hike' }));
    expect(await screen.findByRole('dialog', { name: 'This hike was kept' })).toBeTruthy();
    expect(screen.getByText("It has already ended, so it can't be discarded. You can delete it from its own page.")).toBeTruthy();
    expect(s.ondiscarded).not.toHaveBeenCalled();
    expect(now(s.id)).toMatchObject({ deleted: false, visibility: 'FRIENDS' });
    await fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(s.onclose).toHaveBeenCalled();
  });
});

describe('discarding', () => {
  const discard = async () => {
    await fireEvent.click(screen.getByRole('button', { name: 'Discard this hike' }));
    expect(screen.getByRole('dialog', { name: 'Discard this hike?' })).toBeTruthy();
  };

  it('asks once, saying what is lost, and then the hike and its own line are gone', async () => {
    const s = await open();
    claimRecording(s.id);
    h.track = { recording: true, points: [{ at: Date.now() }, { at: Date.now() }], problem: null };
    await discard();
    expect(screen.getByText("The hike and the line recorded for it will be lost. You can't undo this.")).toBeTruthy();
    expect(screen.getByText('Photos you took and spots you marked stay on your phone.')).toBeTruthy();
    expect(now(s.id).deleted).toBe(false);
    await fireEvent.click(screen.getByRole('button', { name: 'Discard hike' }));
    await waitFor(() => expect(s.ondiscarded).toHaveBeenCalled());
    expect(now(s.id)).toMatchObject({ deleted: true, finishedAt: null, pending: true });
    expect(h.stopTrack).toHaveBeenCalled();
    expect(h.clearTrack).toHaveBeenCalled();
    expect(recordingOwner()).toBeNull();
  });

  it('Go back asks nothing more of it', async () => {
    const s = await open();
    await discard();
    await fireEvent.click(screen.getByRole('button', { name: 'Go back' }));
    expect(screen.getByRole('dialog', { name: 'End this hike?' })).toBeTruthy();
    expect(now(s.id).deleted).toBe(false);
  });

  it("a recording the hiker started themselves, or before the hike, is kept, and said to be", async () => {
    const s = await open({ start: 'discard' });
    expect(screen.getByText("The hike will be lost. You can't undo this.")).toBeTruthy();
    h.track = { recording: true, points: [{ at: Date.now() - 3600_000 }, { at: Date.now() }], problem: null };
    await fireEvent.click(screen.getByRole('button', { name: 'Discard hike' }));
    await waitFor(() => expect(s.ondiscarded).toHaveBeenCalled());
    expect(h.clearTrack).not.toHaveBeenCalled();
    expect(h.stopTrack).not.toHaveBeenCalled();
  });

  it('one that could not be discarded says so and is still going', async () => {
    const s = await open({ start: 'discard' });
    h.fail = true;
    await fireEvent.click(screen.getByRole('button', { name: 'Discard hike' }));
    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't discard the hike. It's still going: try again.");
    expect(now(s.id).deleted).toBe(false);
  });
});
