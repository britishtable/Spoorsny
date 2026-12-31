import { render, screen, fireEvent, waitFor, within } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import DeleteHike from './DeleteHike.svelte';
import * as journal from '../journal/store';
import { hikeOf, trackOf } from '../library/fixtures';
import type { OldHike } from '../library/move';
import { pointsHere } from '../library/points';
import { clearLibrary, seed } from '../library/seed-fixtures';
import { ownRoutes } from '../library/store';
import { loadTracks, savedTracks, type SavedTrack } from '../tracks/store';

const { hikes, viewer } = journal;

beforeEach(async () => {
  viewer.set(null);
  await clearLibrary();
  await loadTracks();
});

const WITH_LINE = 'Delete this hike? Its line is deleted too.';
const ALONE = 'Delete this hike?';
const dialog = (name: string) => screen.getByRole('alertdialog', { name });
const ask = () => fireEvent.click(screen.getByRole('button', { name: 'Delete this hike' }));
const yes = () => fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
const live = () => [...get(hikes).values()].filter((h) => !h.deleted).map((h) => h.id).sort();

/** Hikes and lines on the device, and the first hike's Delete. */
async function open(all: OldHike[], lines: SavedTrack[] = []) {
  await seed(all, lines);
  const ondeleted = vi.fn();
  render(DeleteHike, { hike: get(hikes).get(all[0].id)!, ondeleted });
  return ondeleted;
}

describe('DeleteHike', () => {
  it('asks once, saying what goes with it, and then it is gone', async () => {
    const ondeleted = await open([hikeOf({ id: 'h1', routeId: 'r1', notes: 'n' })]);
    await ask();
    const said = dialog(ALONE).textContent;
    expect(said).toContain("Its photos, your notes and review, and what friends said on it go too. You can't undo this.");
    expect(said).not.toMatch(/line|track/i);
    await fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await ask();
    await yes();
    await waitFor(() => expect(ondeleted).toHaveBeenCalled());
    expect(get(hikes).get('h1')).toMatchObject({ deleted: true, notes: '', pending: true });
  });

  it('says its line goes too, and deletes both: the line is not left as a route to follow, nor another line touched', async () => {
    const ondeleted = await open(
      [hikeOf({ id: 'h1', trackId: 't1', routeId: 'r1' }), hikeOf({ id: 'h2', trackId: 't2' })],
      [trackOf({ id: 't1', source: 'imported' }), trackOf({ id: 't2' })]
    );
    await ask();
    expect(dialog(WITH_LINE).textContent).not.toMatch(/track/i);
    await yes();
    await waitFor(() => expect(ondeleted).toHaveBeenCalledOnce());
    expect(live()).toEqual(['h2']);
    expect(get(savedTracks).map((t) => t.id)).toEqual(['t2']);
    expect([...get(pointsHere).keys()]).toEqual(['t2']);
    expect(get(ownRoutes)).toEqual([]);
  });

  it("an account's hike is left as a tombstone with no line, to be deleted there too", async () => {
    viewer.set('u1');
    const ondeleted = await open([hikeOf({ id: 'h1', trackId: 't1', owner: 'u1' })], [trackOf({ id: 't1', owner: 'u1', uploaded: true })]);
    await ask();
    await yes();
    await waitFor(() => expect(ondeleted).toHaveBeenCalled());
    expect(get(hikes).get('h1')).toMatchObject({ deleted: true, pending: true, line: null });
  });

  it('a line whose points have not come down from the account goes too, and the question says so', async () => {
    viewer.set('u1');
    const ondeleted = await open([hikeOf({ id: 'h1', trackId: 't1', owner: 'u1' })], [trackOf({ id: 't1', owner: 'u1', uploaded: true, needsFile: true, segments: [] })]);
    await ask();
    dialog(WITH_LINE);
    await yes();
    await waitFor(() => expect(ondeleted).toHaveBeenCalled());
    expect(live()).toEqual([]);
  });

  it('deletes nothing when it cannot, and says so; Delete then works', async () => {
    const ondeleted = await open([hikeOf({ id: 'h1', trackId: 't1' })], [trackOf({ id: 't1' })]);
    const boom = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(() => { throw new Error('disk full'); });
    await ask();
    await yes();
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't delete that on this device. Try again.");
    boom.mockRestore();
    expect(ondeleted).not.toHaveBeenCalled();
    expect(live()).toEqual(['h1']);
    expect(get(savedTracks)).toHaveLength(1);
    await yes();
    await waitFor(() => expect(ondeleted).toHaveBeenCalledOnce());
    expect([live(), get(savedTracks)]).toEqual([[], []]);
  });

  it('is deleted once however often the button is pressed, and is not called off meanwhile', async () => {
    const ondeleted = await open([hikeOf({ id: 'h1', trackId: 't1' })], [trackOf({ id: 't1' })]);
    let done = () => {};
    const slow = vi.spyOn(journal, 'deleteHike').mockImplementation(() => new Promise((ok) => { done = ok; }));
    await ask();
    await yes();
    await waitFor(() => expect(slow).toHaveBeenCalledOnce());
    await yes();
    await fireEvent.keyDown(screen.getByRole('alertdialog'), { key: 'Escape' });
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(slow).toHaveBeenCalledOnce();
    done();
    await waitFor(() => expect(ondeleted).toHaveBeenCalledOnce());
    slow.mockRestore();
  });

  it.each(['Keep', 'Escape'])('the question takes the focus, and %s gives it back', async (how) => {
    await open([hikeOf({ id: 'h1' })]);
    await ask();
    const keep = screen.getByRole('button', { name: 'Keep' });
    await waitFor(() => expect(document.activeElement).toBe(keep));
    if (how === 'Escape') await fireEvent.keyDown(keep, { key: 'Escape' });
    else await fireEvent.click(keep);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete this hike' })));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it("an account's hike, signed out, cannot be deleted here", async () => {
    await open([hikeOf({ id: 'h1', trackId: 't1', owner: 'u1' })], [trackOf({ id: 't1', owner: 'u1' })]);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
