import { render, screen, fireEvent, waitFor, within } from '@testing-library/svelte';
import { get } from 'svelte/store';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import 'fake-indexeddb/auto';
import DeleteHike from './DeleteHike.svelte';
import type { Hike } from '../data/types';
import * as journal from '../journal/store';
import { hikeOf, trackOf } from '../library/fixtures';
import { ownHikes, ownRoutes } from '../library/store';
import * as tracks from '../tracks/store';

const { hikes, logHike, replaceAll, viewer } = journal;
const { applyServerTrack, loadTracks, resetTracksForTests, savedTracks, trackRecords } = tracks;

beforeEach(async () => {
  viewer.set(null);
  await replaceAll({ hikes: [], routeNotes: [] });
  await loadTracks();
  for (const t of get(trackRecords)) await applyServerTrack(t.id, () => null);
});

const WITH_LINE = 'Delete this hike? Its line is deleted too.';
const ALONE = 'Delete this hike?';
const dialog = (name: string) => screen.getByRole('alertdialog', { name });
const ask = () => fireEvent.click(screen.getByRole('button', { name: 'Delete this hike' }));
const yes = () => fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
const live = () => [...get(hikes).values()].filter((h) => !h.deleted).map((h) => h.id).sort();

/** Hikes and lines on the device, and the first hike's Delete. */
async function open(all: Hike[], lines: ReturnType<typeof trackOf>[]) {
  await replaceAll({ hikes: all, routeNotes: [] });
  for (const t of lines) await applyServerTrack(t.id, () => t);
  const ondeleted = vi.fn();
  render(DeleteHike, { hike: all[0], ondeleted });
  return ondeleted;
}

describe('DeleteHike', () => {
  it('asks once, saying what goes with it, and then it is gone', async () => {
    const hike = await logHike({ routeId: 'r1', date: '2026-07-14', notes: 'n' });
    const ondeleted = vi.fn();
    render(DeleteHike, { hike, ondeleted });
    await ask();
    const said = dialog(ALONE).textContent;
    expect(said).toContain("Its photos, your notes and review, and what friends said on it go too. You can't undo this.");
    expect(said).not.toMatch(/line|track/i);
    await fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await ask();
    await yes();
    await waitFor(() => expect(ondeleted).toHaveBeenCalled());
    expect(get(hikes).get(hike.id)).toMatchObject({ deleted: true, notes: '', pending: true });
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
    expect(get(ownRoutes)).toEqual([]);
  });

  it("an account's line is left as a tombstone, to be deleted there too", async () => {
    viewer.set('u1');
    const ondeleted = await open([hikeOf({ id: 'h1', trackId: 't1', owner: 'u1' })], [trackOf({ id: 't1', owner: 'u1', uploaded: true })]);
    await ask();
    await yes();
    await waitFor(() => expect(ondeleted).toHaveBeenCalled());
    expect(get(trackRecords)).toMatchObject([{ id: 't1', deleted: true, pending: true, segments: [] }]);
    expect(get(hikes).get('h1')).toMatchObject({ deleted: true, pending: true });
  });

  it('deletes with it the hidden hike made for the same recording, which would come back otherwise', async () => {
    const ondeleted = await open([hikeOf({ id: 'own', trackId: 't1' }), hikeOf({ id: 't1', trackId: 't1' })], [trackOf({ id: 't1' })]);
    expect(get(ownHikes).map((o) => o.hike.id)).toEqual(['own']);
    await ask();
    await yes();
    await waitFor(() => expect(ondeleted).toHaveBeenCalled());
    expect(live()).toEqual([]);
    expect(get(ownHikes)).toEqual([]);
  });

  it('of two hikes on one line, deleting the one that does not own it leaves the line and what is hidden with it', async () => {
    const ondeleted = await open([
      hikeOf({ id: 'newer', trackId: 't1', date: '2026-12-05' }), hikeOf({ id: 'older', trackId: 't1', date: '2026-12-01' }), hikeOf({ id: 't1', trackId: 't1' })
    ], [trackOf({ id: 't1' })]);
    await ask();
    dialog(ALONE);
    await yes();
    await waitFor(() => expect(ondeleted).toHaveBeenCalled());
    expect(live()).toEqual(['older', 't1']);
    expect(get(ownHikes).map((o) => [o.hike.id, o.line?.id])).toEqual([['older', 't1']]);
  });

  it.each([
    ['owns it', false],
    ['owns it, and has a hidden one beside it', true]
  ])('of two hikes on one line, deleting the one that %s leaves the line to the other', async (_, hidden) => {
    const ondeleted = await open([
      hikeOf({ id: 'older', trackId: 't1', date: '2026-12-01' }), hikeOf({ id: 'newer', trackId: 't1', date: '2026-12-05', visibility: 'FRIENDS' }),
      ...(hidden ? [hikeOf({ id: 't1', trackId: 't1' })] : [])
    ], [trackOf({ id: 't1' })]);
    expect(get(ownHikes).map((o) => [o.hike.id, o.line?.id])).toEqual([['newer', undefined], ['older', 't1']]);
    await ask();
    dialog(ALONE);
    await yes();
    await waitFor(() => expect(ondeleted).toHaveBeenCalled());
    expect(live()).toEqual(['newer']);
    expect(get(ownHikes).map((o) => [o.hike.id, o.line?.id])).toEqual([['newer', 't1']]);
  });

  it('a line that has not come down from the account goes too, and the question says so', async () => {
    viewer.set('u1');
    const ondeleted = await open([hikeOf({ id: 'h1', trackId: 't1', owner: 'u1' })], []);
    await ask();
    dialog(WITH_LINE);
    await yes();
    await waitFor(() => expect(ondeleted).toHaveBeenCalled());
    expect(get(trackRecords)).toMatchObject([{ id: 't1', deleted: true, pending: true, owner: 'u1' }]);
  });

  it.each([
    ['another hike has it too', [hikeOf({ id: 'h2', trackId: 't1', owner: 'u1' })], []],
    ['it is deleted already', [], [trackOf({ id: 't1', owner: 'u1', deleted: true, pending: false, segments: [] })]]
  ])('a line that is not here is left alone when %s', async (_, others, lines) => {
    viewer.set('u1');
    const ondeleted = await open([hikeOf({ id: 'h1', trackId: 't1', owner: 'u1' }), ...others], lines);
    await ask();
    dialog(ALONE);
    await yes();
    await waitFor(() => expect(ondeleted).toHaveBeenCalled());
    expect(get(trackRecords)).toEqual(lines);
  });

  it('cannot be asked before the lines are read, so the question never leaves the line out', async () => {
    const hike = hikeOf({ id: 'h1', trackId: 't1' });
    await replaceAll({ hikes: [hike], routeNotes: [] });
    await applyServerTrack('t1', () => trackOf({ id: 't1' }));
    await resetTracksForTests();
    render(DeleteHike, { hike });
    const opener = screen.getByRole<HTMLButtonElement>('button', { name: 'Delete this hike' });
    expect(opener.disabled).toBe(true);
    await waitFor(() => expect(opener.disabled).toBe(false));
    await ask();
    dialog(WITH_LINE);
  });

  it('with the lines unreadable it can still be asked, and Delete works once they can be read', async () => {
    const hike = hikeOf({ id: 'h1', trackId: 't1' });
    await replaceAll({ hikes: [hike], routeNotes: [] });
    await applyServerTrack('t1', () => trackOf({ id: 't1' }));
    await resetTracksForTests();
    const device = indexedDB.open.bind(indexedDB);
    const broken = vi.spyOn(indexedDB, 'open').mockImplementation((name, version) => {
      if (name === 'spoorsny-tracks') throw new Error('disk');
      return device(name, version);
    });
    const ondeleted = vi.fn();
    render(DeleteHike, { hike, ondeleted });
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Delete this hike' }).disabled).toBe(false));
    await ask();
    await screen.findByRole('alertdialog');
    await yes();
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't delete that on this device. Try again.");
    expect(live()).toEqual(['h1']);
    broken.mockRestore();
    await yes();
    await waitFor(() => expect(ondeleted).toHaveBeenCalledOnce());
    expect(live()).toEqual([]);
    expect(get(savedTracks)).toEqual([]);
  });

  it('deletes nothing when the line cannot be deleted, and says so', async () => {
    const ondeleted = await open([hikeOf({ id: 'h1', trackId: 't1' })], [trackOf({ id: 't1' })]);
    const boom = vi.spyOn(tracks, 'deleteTrack').mockRejectedValue(new Error('disk full'));
    await ask();
    await yes();
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't delete that on this device. Try again.");
    boom.mockRestore();
    expect(ondeleted).not.toHaveBeenCalled();
    expect(live()).toEqual(['h1']);
    expect(get(savedTracks)).toHaveLength(1);
  });

  it('says so when the line went and the hike did not, and Delete then finishes it, the hidden one with it', async () => {
    const ondeleted = await open([hikeOf({ id: 'own', trackId: 't1' }), hikeOf({ id: 't1', trackId: 't1' })], [trackOf({ id: 't1' })]);
    const boom = vi.spyOn(journal, 'deleteHike').mockRejectedValue(new Error('disk full'));
    await ask();
    await yes();
    expect((await screen.findByRole('alert')).textContent).toBe("The line is deleted, but the hike couldn't be. Press Delete again.");
    boom.mockRestore();
    expect(get(savedTracks)).toEqual([]);
    expect(live()).toEqual(['own', 't1']);
    await yes();
    await waitFor(() => expect(ondeleted).toHaveBeenCalledOnce());
    expect(live()).toEqual([]);
  });

  it('is deleted once however often the button is pressed, and is not called off meanwhile', async () => {
    const ondeleted = await open([hikeOf({ id: 'h1', trackId: 't1' })], [trackOf({ id: 't1' })]);
    let done = () => {};
    const slow = vi.spyOn(tracks, 'deleteTrack').mockImplementation(() => new Promise((ok) => { done = ok; }));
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
    await open([hikeOf({ id: 'h1' })], []);
    await ask();
    const keep = screen.getByRole('button', { name: 'Keep' });
    await waitFor(() => expect(document.activeElement).toBe(keep));
    if (how === 'Escape') await fireEvent.keyDown(keep, { key: 'Escape' });
    else await fireEvent.click(keep);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete this hike' })));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it.each([
    ["an account's hike", { owner: 'u1' }, {}],
    ["a hike whose line is an account's", {}, { owner: 'u1' }]
  ])('%s, signed out, cannot be deleted here', async (_, hike, line) => {
    await open([hikeOf({ id: 'h1', trackId: 't1', ...hike })], [trackOf({ id: 't1', ...line })]);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
