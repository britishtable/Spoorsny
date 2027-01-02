import 'fake-indexeddb/auto';
import { get } from 'svelte/store';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hike } from '../data/types';
import { getAllPoints } from '../journal/db';
import { applyServerHike, hikes, journalLoaded, LockedHikeError, logHike, setClockForTests, setSummary, viewer } from '../journal/store';
import { measuredSummary } from '../library/figures';
import { pointsHere } from '../library/points';
import { clearLibrary } from '../library/seed-fixtures';
import * as photos from '../photos/store';
import { newLine } from '../tracks/measure';
import type { ParsedTrack } from '../tracks/gpx';
import { loadTracks, measure, resetTracksForTests, savedTracks } from '../tracks/store';
import { iso, min, point, twelve } from './fixtures/twelve';
import { movePart, NothingLeftError, NotOnThisPhoneError, partFields } from './move-part';
import { buildSummary } from './summary';

const hike = (): Hike => get(hikes).get('h1')!;
const line = () => get(savedTracks).find((t) => t.id === 'h1')!;
/** A recorded hike that the account has as it is. */
async function walked(over: Partial<Hike> = {}, of: ParsedTrack = twelve()): Promise<void> {
  await logHike({
    id: 'h1', routeId: null, title: 'Walk', date: '2026-12-28', notes: '', startedAt: iso(min(0)), finishedAt: iso(min(11))
  }, newLine('h1', of, 'recorded'));
  await applyServerHike({ ...hike(), pending: false, ...over });
}

beforeEach(async () => {
  let tick = 0;
  setClockForTests(() => iso(Date.UTC(2026, 11, 29) + 1000 * tick++));
  viewer.set(null);
  await resetTracksForTests();
  await clearLibrary();
  await loadTracks();
  journalLoaded.set(true);
});
afterEach(() => {
  setClockForTests(null);
  vi.restoreAllMocks();
});

describe('moving where a hike starts and ends', () => {
  it('the line, distance, climb and time become those of the part', async () => {
    await walked();
    await movePart('h1', { from: null, to: min(7) });
    const eight = [Array.from({ length: 8 }, (_, i) => point(i))];
    const of = measure({ segments: eight });
    expect(line().segments).toEqual(eight);
    expect(of.distanceM).toBeCloseTo(700, 0);
    expect(hike()).toMatchObject({
      distanceM: of.distanceM, ascentM: of.ascentM, movingS: of.movingS, startedAt: iso(min(0)), finishedAt: iso(min(7)), pending: true,
      line: { startedAt: min(0), endedAt: min(7), bbox: of.bbox, part: { from: null, to: min(7) }, partWaiting: true }
    });
    expect(line()).toMatchObject({ distanceM: of.distanceM, ascentM: of.ascentM, startedAt: min(0), endedAt: min(7), bbox: of.bbox });
  });

  it('the recording keeps every point', async () => {
    await walked();
    await movePart('h1', { from: min(2), to: min(7) });
    expect(get(pointsHere).get('h1')!.segments).toEqual(twelve().segments);
    expect((await getAllPoints())[0].segments).toEqual(twelve().segments);
  });

  it('moved back out, it is the whole again', async () => {
    await walked();
    await movePart('h1', { from: min(2), to: min(7) });
    expect(line().segments[0]).toHaveLength(6);
    expect(hike().startedAt).toBe(iso(min(2)));
    await movePart('h1', { from: null, to: null });
    expect(line().segments).toEqual(twelve().segments);
    expect(hike()).toMatchObject({
      startedAt: iso(min(0)), finishedAt: iso(min(11)), distanceM: measure(twelve()).distanceM, line: { endedAt: min(11), part: { from: null, to: null } }
    });
  });

  it('only the side that moved moves the start or the finish', async () => {
    // Start was tapped three minutes before the first fix.
    await walked({ startedAt: iso(min(-3)) });
    await movePart('h1', { from: null, to: min(7) });
    expect(hike()).toMatchObject({ startedAt: iso(min(-3)), finishedAt: iso(min(7)) });
    await movePart('h1', { from: min(1), to: min(7) });
    expect(hike()).toMatchObject({ startedAt: iso(min(1)), finishedAt: iso(min(7)) });
  });

  it('a hike that says no time of its own still says none', async () => {
    await walked({ startedAt: null, finishedAt: null });
    await movePart('h1', { from: null, to: min(7) });
    expect(hike()).toMatchObject({ startedAt: null, finishedAt: null, line: { endedAt: min(7) } });
  });

  it('a move is later than the last, by a clock that is behind', async () => {
    await walked();
    const ahead = Date.UTC(2030, 0, 1);
    await applyServerHike({ ...hike(), line: { ...hike().line!, part: { from: null, to: min(9), movedAt: ahead } } });
    await movePart('h1', { from: null, to: min(7) });
    expect(hike().line!.part).toEqual({ from: null, to: min(7), movedAt: ahead + 1 });
  });

  it('nothing else of the hike is made later by it', async () => {
    await walked({ summary: undefined });
    await setSummary('h1', buildSummary({ plan: null, track: twelve(), startedAt: min(0), finishedAt: min(11), hideEnds: false, passes: [] }));
    const { updatedAt } = hike();
    await movePart('h1', { from: null, to: min(7) });
    expect(hike()).toMatchObject({ updatedAt, pending: true, summary: { part: { to: min(7) } }, line: { partWaiting: true } });
  });

  it('one the account refused is sent again with its new part', async () => {
    await walked({ syncError: 'No.', nextTryAt: 9e12, repairSent: { of: 'x', to: 103 } });
    await movePart('h1', { from: null, to: min(7) });
    for (const k of ['syncError', 'nextTryAt', 'repairSent']) expect(hike()).not.toHaveProperty(k);
  });

  it('put down where it was, nothing changes', async () => {
    await walked();
    const before = hike();
    await movePart('h1', { from: null, to: null });
    expect(hike()).toBe(before);
  });

  it('an end that is not given stays where it is by then', async () => {
    await walked();
    await movePart('h1', { from: min(4), to: null });
    await movePart('h1', { to: min(7) });
    expect(hike()).toMatchObject({ startedAt: iso(min(4)), finishedAt: iso(min(7)), line: { part: { from: min(4), to: min(7) } } });
    await movePart('h1', { from: null });
    expect(hike().line!.part).toMatchObject({ from: null, to: min(7) });
  });

  it('one point is not a hike, and nothing changes', async () => {
    await walked();
    const before = hike();
    await expect(movePart('h1', { from: min(11), to: null })).rejects.toBeInstanceOf(NothingLeftError);
    expect(hike()).toBe(before);
    expect(partFields({ ...before, line: before.line! }, get(pointsHere).get('h1')!, { from: min(11), to: null, movedAt: 1 })).toBeNull();
  });

  it('signed out of its account it is not moved', async () => {
    await walked({ owner: 'u1' });
    const before = hike();
    await expect(movePart('h1', { from: null, to: min(7) })).rejects.toBeInstanceOf(LockedHikeError);
    expect(hike()).toBe(before);
  });

  it('one whose points are not here is not moved', async () => {
    await walked();
    await applyServerHike({ ...hike(), line: { ...hike().line!, fileId: 'elsewhere' } });
    await expect(movePart('h1', { from: null, to: min(7) })).rejects.toBeInstanceOf(NotOnThisPhoneError);
  });

  it('what it came to is of the part, and keeps the figures measured', async () => {
    await walked();
    await setSummary('h1', buildSummary({
      plan: null, track: twelve(), startedAt: min(0), finishedAt: min(11), hideEnds: false,
      passes: [{ id: 'a', name: 'Gate', kind: 'gate', at: min(3), alongM: 300 }, { id: 'b', name: 'Hut', kind: 'hut', at: min(9), alongM: 900 }]
    }));
    await movePart('h1', { from: null, to: min(7) });
    expect(hike().summary).toMatchObject({ part: { from: null, to: min(7) }, passed: [{ name: 'Gate' }] });
    expect(hike().summary!.shape.flat().at(-1)![1]).toBeCloseTo(point(7)[1], 4);
    expect(measuredSummary(hike())!.actual).toMatchObject({ elapsedS: 420, distanceM: measure({ segments: line().segments }).distanceM });
  });
});

describe('the photos of a hike whose ends are moved', () => {
  const file = new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
  const add = (takenAt: number | null, pin: photos.Photo['pin']) =>
    photos.addPhoto('h1', { full: file, thumb: file, width: 4, height: 3, takenAt: takenAt === null ? null : iso(takenAt), place: null }, pin);
  const at = (n: number) => ({ lon: point(n)[0], lat: point(n)[1], alongM: n * 100 });
  const pinOf = (id: string) => get(photos.photoRecords).find((p) => p.id === id)!.pin;
  /** Half an hour between points, so that a photo of one is of no other. */
  const slow = (): ParsedTrack => ({ ...twelve(), segments: twelve().segments.map((s) => s.map((p, i): typeof p => [p[0], p[1] + i * 0.002, p[2], min(i * 30)])) });

  beforeEach(async () => {
    await photos.loadPhotos();
    for (const p of get(photos.photoRecords)) await photos.deletePhoto(p.id);
  });

  it('are pinned to the part: by their time, else where they were if that is on it, else nowhere', async () => {
    await walked({}, slow());
    const spot = (i: number) => ({ lon: slow().segments[0][i][0], lat: slow().segments[0][i][1], alongM: 0 });
    const [inside, after, untimed, lost] = [await add(min(60), spot(2)), await add(min(300), spot(10)), await add(null, spot(3)), await add(null, spot(10))];
    await movePart('h1', { from: min(30), to: min(210) });
    expect(pinOf(inside.id)).toMatchObject({ lon: 18.4, lat: spot(2).lat });
    // Counted from where the hike starts now.
    expect(pinOf(inside.id)!.alongM).toBeCloseTo(322, 0);
    expect(pinOf(after.id)).toBeNull();
    expect(pinOf(untimed.id)!.lat).toBeCloseTo(spot(3).lat, 6);
    expect(pinOf(lost.id)).toBeNull();
    // Widened again, one with a time has its place back.
    await movePart('h1', { from: null, to: null });
    expect(pinOf(after.id)!.lat).toBeCloseTo(spot(10).lat, 6);
  });

  it('one taken just outside an end that was moved has no place on the hike, as it has at an end that is the recording’s own', async () => {
    await walked();
    const [early, late, last] = [await add(min(1), at(1)), await add(min(8), at(8)), await add(min(11) + 5 * 60_000, at(11))];
    await movePart('h1', { from: min(2), to: min(7) });
    expect([pinOf(early.id), pinOf(late.id), pinOf(last.id)]).toEqual([null, null, null]);
    // Only the start is moved: minutes after the recording's own end is still at that end.
    await movePart('h1', { from: min(2), to: null });
    expect(pinOf(early.id)).toBeNull();
    expect(pinOf(late.id)).toMatchObject({ lat: at(8).lat });
    expect(pinOf(last.id)).toMatchObject({ lat: at(11).lat });
  });

  it('one that has moved is no later for it, and is not sent', async () => {
    await walked();
    const { id } = await add(min(40), at(10));
    await photos.applyServerPhoto(id, (c) => ({ ...c!, pending: false, uploaded: true }));
    const { updatedAt } = get(photos.photoRecords).find((p) => p.id === id)!;
    const heard = vi.fn();
    const stop = photos.onPhotoWrite(heard);
    await movePart('h1', { from: null, to: min(7) });
    stop();
    expect(get(photos.photoRecords).find((p) => p.id === id)).toMatchObject({ pin: null, updatedAt, pending: false });
    expect(heard).not.toHaveBeenCalled();
  });

  it('one that has not moved is not written', async () => {
    await walked();
    const { id } = await add(min(3), null);
    await movePart('h1', { from: null, to: min(9) });
    const was = get(photos.photoRecords).find((p) => p.id === id)!;
    expect(was.pin).toMatchObject({ lat: at(3).lat });
    await movePart('h1', { from: null, to: min(7) });
    expect(get(photos.photoRecords).find((p) => p.id === id)).toBe(was);
  });

  it('one that cannot be written is said in the log, and the move stands', async () => {
    await walked();
    const { id } = await add(min(3), null);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(photos, 'applyServerPhoto').mockRejectedValue(new Error('disk full'));
    await movePart('h1', { from: null, to: min(7) });
    expect(warn).toHaveBeenCalled();
    expect(line().segments[0]).toHaveLength(8);
    expect(pinOf(id)).toBeNull();
  });
});
