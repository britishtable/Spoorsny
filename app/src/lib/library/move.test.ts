import { describe, expect, it } from 'vitest';
import type { Hike } from '$lib/data/types';
import type { MeasuredSummary } from '$lib/hike/summary';
import { saDate } from '$lib/journal/sa-date';
import { HIKE_TITLE_MAX } from '$lib/journal/store';
import { CASES, hikeOf, trackOf } from './fixtures';
import type { SavedTrack } from '$lib/tracks/store';
import { moveOf, type Moved, type OldHike } from './move';

const byId = <T extends { id: string }>(items: T[]): T[] => [...items].sort((a, b) => (a.id < b.id ? -1 : 1));
const lineOf = (h: Hike) => ({ id: h.id, line: h.line?.fileId ?? null });
const live = (m: Moved) => m.hikes.filter((h) => !h.deleted);
const only = (m: Moved): Hike => {
  expect(live(m)).toHaveLength(1);
  return live(m)[0];
};

const summaryOf = (actual: Partial<MeasuredSummary['actual']> = {}): MeasuredSummary => ({
  version: 1, planned: null, pace: 1.1, passed: [], shape: [], routeLine: null, profile: null,
  actual: { distanceM: 5000, ascentM: 300, elapsedS: 9000, movingS: 6000, stoppedS: 3000, ...actual }
});
/** A hike that says 5 km and its track that says 924 m, each measured on what is given. */
const measured = (hikeMark: number | undefined, trackMark: number | undefined) => only(moveOf(
  [hikeOf({ id: 'h', trackId: 't', summary: summaryOf({ terrain: hikeMark }) })],
  [trackOf({ id: 't', measuredOn: trackMark })]
));
const SUMMARYS = { distanceM: 5000, ascentM: 300, movingS: 6000 };
const TRACKS = { distanceM: 924, ascentM: 20, movingS: 7200 };

describe('the cases the server’s move is run on too', () => {
  it.each(CASES)('$name', ({ hikes, tracks, tombstones, expected }) => {
    const moved = moveOf(hikes, tracks, new Set(tombstones));
    const startOf = (id: string) => tracks.find((t) => t.id === id)!.startedAt!;
    const made = [...expected.adopt, ...expected.pair.map((p) => ({ id: p.trackId, date: saDate(startOf(p.trackId)) }))];
    expect(byId(live(moved).map(lineOf))).toEqual(byId([...expected.hikes, ...made.map(({ id }) => ({ id, line: id }))]));
    for (const { id, date } of made) {
      expect(moved.hikes.find((h) => h.id === id)).toMatchObject({ date, visibility: 'PRIVATE', routeId: null });
    }
    // One made for a recording that another hike has is not listed: it is deleted.
    const listed = new Set(expected.hikes.map((h) => h.id));
    expect(moved.hikes.filter((h) => h.deleted).map((h) => h.id)).toEqual(hikes.filter((h) => !listed.has(h.id)).map((h) => h.id));
    // None of the cases has a recording the rule counts as unread: that is tested below.
    expect(expected.unread).toBe(0);
    expect(moved.routes.filter((r) => !r.deleted).map((r) => r.id)).toEqual(expected.routes);
  });
});

it.each([
  ['no times', trackOf({ id: 't', startedAt: null, endedAt: null })],
  ['one point', trackOf({ id: 't', segments: [[[18.4, -34, null, 0]]] })]
])('a recording with %s is a route to follow, still said to be recorded', (_, t) => {
  const { hikes, routes } = moveOf([], [t]);
  expect(hikes).toEqual([]);
  expect(routes).toMatchObject([{ id: 't', source: 'recorded', name: 'A track', deleted: false }]);
});
it('a recording whose id a hike with another line has is a route to follow, not lost', () => {
  const { hikes, routes } = moveOf([hikeOf({ id: 't', trackId: 'other' })], [trackOf({ id: 't' }), trackOf({ id: 'other' })]);
  expect(hikes.map(lineOf)).toEqual([{ id: 't', line: 'other' }]);
  expect(routes.map((r) => r.id)).toEqual(['t']);
});

it('a route named by the old default says route, and a name the hiker typed is left alone', () => {
  const { tracks, tombstones } = CASES.find((c) => c.name.startsWith('a route to follow the app named'))!;
  expect(moveOf([], tracks, new Set(tombstones)).routes.map((r) => r.name))
    .toEqual(['Route 17 Dec 2026', 'Track 17 Dec 2026 with Sam', 'Track to the beacon', 'Route 5 Sept 2026']);
});

it('routes from one file keep the file’s order', () => {
  const file = ['b', 'a'].map((id, seq) => ({ ...trackOf({ id, source: 'imported' }), seq }));
  expect(moveOf([], file).routes.map((r) => [r.id, r.seq])).toEqual([['b', 0], ['a', 1]]);
});

describe('one set of figures', () => {
  it.each([[203, 103], [203, 203], [203, undefined], [undefined, undefined]])(
    'the summary’s figures are the hike’s when its mark is not less than the track’s: %s and %s', (hike, track) => {
      const h = measured(hike, track);
      expect(h).toMatchObject(SUMMARYS);
      expect(h.measuredOn).toBe(hike);
    });
  it.each([[103, 203], [undefined, 203], [undefined, 0]])(
    'the track’s figures are the hike’s when its mark is greater: %s and %s', (hike, track) => {
      const h = measured(hike, track);
      expect(h).toMatchObject(TRACKS);
      expect(h.measuredOn).toBe(track);
    });
  it('the track’s figures are the hike’s when the summary has none, or there is no summary', () => {
    const t = trackOf({ id: 't', measuredOn: 3 });
    const none = summaryOf({ distanceM: null, ascentM: null, movingS: null, terrain: 203 });
    for (const summary of [none, undefined]) {
      expect(only(moveOf([hikeOf({ id: 'h', trackId: 't', summary })], [t]))).toMatchObject({ ...TRACKS, measuredOn: 3 });
    }
  });
  it('a track measured on a map nobody noted has the mark the account has for it, 0', () => {
    const t = trackOf({ id: 't', heightsFrom: 'map' });
    const h = only(moveOf([hikeOf({ id: 'h', trackId: 't', summary: summaryOf() })], [t]));
    expect(h).toMatchObject({ ...TRACKS, measuredOn: 0 });
  });
  it('a hike with no line keeps its summary’s figures with no mark', () => {
    const h = only(moveOf([hikeOf({ id: 'h', summary: summaryOf({ terrain: 203 }) })], []));
    expect(h).toMatchObject({ ...SUMMARYS, line: null });
    expect(h.measuredOn).toBeUndefined();
  });
  it('a hike with no line and no summary has no figures', () => {
    expect(only(moveOf([hikeOf({ id: 'h' })], []))).toMatchObject({ distanceM: null, ascentM: null, movingS: null });
  });
  it('summary.actual keeps only the times', () => {
    const summary = summaryOf({ terrain: 203 });
    const h = only(moveOf([hikeOf({ id: 'h', summary })], []));
    expect(h.summary).toEqual({ ...summary, actual: { elapsedS: 9000, stoppedS: 3000 } });
  });
  it('a climb or a moving time that the summary lacks stays the line’s, and nothing is filled where the line’s figures win', () => {
    const move = (actual: Partial<MeasuredSummary['actual']>) =>
      only(moveOf([hikeOf({ id: 'h', trackId: 't', summary: summaryOf(actual) })], [trackOf({ id: 't', measuredOn: 103 })]));
    expect(move({ terrain: 203, ascentM: null })).toMatchObject({ distanceM: 5000, ascentM: 20, movingS: 6000, measuredOn: 203 });
    expect(move({ terrain: 203, movingS: null })).toMatchObject({ distanceM: 5000, ascentM: 300, movingS: 7200, measuredOn: 203 });
    expect(move({ terrain: 3, ascentM: null })).toMatchObject({ ...TRACKS, measuredOn: 103 });
  });
  it('a repair already sent is remembered only with the figures it was of', () => {
    const repairSent = { of: 'x', to: 203 };
    const move = (hikeMark: number) => only(moveOf(
      [hikeOf({ id: 'h', trackId: 't', repairSent, summary: summaryOf({ terrain: hikeMark }) })], [trackOf({ id: 't', measuredOn: 103 })]));
    expect(move(103).repairSent).toEqual(repairSent);
    expect(move(3).repairSent).toBeUndefined();
  });
});

describe('a hike made for a recording', () => {
  it('a recording named by the old default is a hike named by the new one', () => {
    expect(only(moveOf([], [trackOf({ name: 'Track 17 Dec 2026' })])).title).toBe('Hike 17 Dec 2026');
  });
  it('its title is no longer than the account takes', () => {
    expect(only(moveOf([], [trackOf({ name: 'x'.repeat(500) })])).title).toHaveLength(HIKE_TITLE_MAX);
  });
  it('a made hike is dated by its track’s end time so a human edit wins', () => {
    expect(only(moveOf([], [trackOf({ updatedAt: '2026-12-30T10:00:00.000Z' })]))).toMatchObject({
      updatedAt: '2026-12-01T10:00:00.000Z', startedAt: '2026-12-01T08:00:00.000Z', finishedAt: '2026-12-01T10:00:00.000Z'
    });
  });
  it('is the hiker’s alone, by their own choice as far as the account is told, with its ends shown', () => {
    expect(only(moveOf([], [trackOf()]))).toMatchObject({ visibility: 'PRIVATE', shareConfirmed: true, hideEnds: false, notes: '' });
  });
});

describe('a hike made for a recording that another hike has', () => {
  const twin = hikeOf({
    id: 't', trackId: 't', routeId: 'r', summary: summaryOf({ terrain: 203 }), plan: { reversed: false }, routeFirst: true,
    startedAt: '2026-12-01T08:00:00.000Z', finishedAt: '2026-12-01T10:00:00.000Z', syncError: 'No.'
  });
  const own = hikeOf({ id: 'own', trackId: 't', owner: 'me' });
  const gone = trackOf({ id: 't', deleted: true, segments: [] });
  const kept = { id: 't', deleted: false, line: null, ...SUMMARYS, visible: false, pending: false };
  it.each([
    ['with the track here', [trackOf({ id: 't', visible: true })], 't'], ['with it deleted', [gone], null],
    ['with its deletion waiting to sync', [{ ...gone, pending: true }], null], ['with it missing', [], null]
  ])('an empty twin that was never synced is deleted by the move: %s', (_, tracks, line) => {
    const { hikes, points } = moveOf([twin, own], tracks);
    expect(hikes.map(lineOf)).toEqual([{ id: 't', line: null }, { id: 'own', line }]);
    // As deleteHike leaves one, its clock as it was: a tombstone wins by being one.
    expect(hikes[0]).toEqual({
      id: 't', routeId: 'r', title: '', description: '', hideEnds: false, date: null, notes: '', visibility: 'PRIVATE', notesVisibility: 'PRIVATE',
      startedAt: null, finishedAt: null, updatedAt: twin.updatedAt, deleted: true, owner: null, pending: true,
      line: null, distanceM: null, ascentM: null, movingS: null, visible: false, lineKnown: true
    });
    expect(hikes[1].deleted).toBe(false);
    // The line's points are kept once, for the other hike.
    expect(points.map((p) => p.id)).toEqual(line ? ['t'] : []);
  });
  it.each([
    ['with the track here', [trackOf({ id: 't' })]], ['with its deletion waiting to sync', [{ ...gone, pending: true }]]
  ])('an empty twin already on the account is left for the account to decide: %s', (_, tracks) => {
    const [left] = moveOf([{ ...twin, owner: 'me' }, own], tracks).hikes;
    expect(left).toMatchObject({ ...kept, owner: 'me', title: 'A walk', syncError: 'No.', updatedAt: twin.updatedAt });
    expect(left.lineRemoved).toBeUndefined();
    // A change of the hiker's that was waiting still is.
    expect(moveOf([{ ...twin, owner: 'me', pending: true }, own], tracks).hikes[0]).toMatchObject({ deleted: false, pending: true });
  });
  it('is not deleted once that other hike is itself deleted', () => {
    expect(only(moveOf([twin, { ...own, deleted: true }], [trackOf({ id: 't' })]))).toMatchObject({ id: 't', title: 'A walk', line: { fileId: 't' } });
  });
  // Another device may have made it, and the hiker have used it, before their own hike came from the first.
  it.each([
    ['notes', { notes: 'Windy.' }], ['a description', { description: 'Up the kloof.' }], ['a review', { review: { enjoyment: 4 } as OldHike['review'] }],
    ['someone else to see it', { visibility: 'FRIENDS' as const }]
  ])('a twin with words in it is kept and listed, without a line: %s', (_, written) => {
    const { hikes } = moveOf([{ ...twin, ...written }, own], [trackOf({ id: 't' })]);
    expect(hikes).toMatchObject([{ ...kept, ...written }, { id: 'own', line: { fileId: 't' } }]);
    expect(hikes[0].measuredOn).toBeUndefined();
  });
  it('a twin with a photo is kept', () => {
    const move = (withPhotos: string[]) => moveOf([twin, own], [trackOf({ id: 't' })], new Set(), new Set(withPhotos)).hikes[0];
    expect(move(['t'])).toMatchObject(kept);
    expect(move(['own']).deleted).toBe(true);
  });
});

describe('a line without its points here, that the account is about to lose', () => {
  const away = trackOf({ id: 't', owner: 'me', uploaded: true, segments: [], needsFile: true });
  const gone = (over: Partial<OldHike> = {}) => hikeOf({ id: 'h', trackId: 't', deleted: true, owner: 'me', pending: true, ...over });
  it('is still to go up, and the deletion says which file is to be fetched before it is sent', () => {
    const { hikes } = moveOf([gone()], [away]);
    expect(hikes).toMatchObject([{ id: 'h', deleted: true, fetchFirst: 't' }, { id: 't', pending: true, line: { uploaded: false, needsFile: true } }]);
    expect(moveOf([gone()], [{ ...away, source: 'imported' }])).toMatchObject({ hikes: [{ fetchFirst: 't' }], routes: [{ pending: true, uploaded: false, needsFile: true }] });
    expect(moveOf([gone({ id: 't', trackId: null })], [away]).hikes[0].fetchFirst).toBe('t');
  });
  it('no deletion waits that the account has heard of, whose points are here, or that has another line', () => {
    const cases: [OldHike, SavedTrack[]][] = [
      [gone({ pending: false }), [away]], [gone(), [trackOf({ id: 't' })]], [gone({ id: 't', trackId: 'other' }), [away, trackOf({ id: 'other' })]]
    ];
    for (const [h, tracks] of cases) expect(moveOf([h], tracks).hikes[0]).not.toHaveProperty('fetchFirst');
  });
});

describe('what a line brings with it', () => {
  it('visible carries over from the track to its hike or route', () => {
    for (const visible of [true, false]) {
      const { hikes, routes } = moveOf(
        [hikeOf({ id: 'h', trackId: 'owned' })],
        [trackOf({ id: 'owned', visible }), trackOf({ id: 'free', visible }), trackOf({ id: 'file', source: 'imported', visible })]
      );
      expect([...hikes, ...routes].map((x) => x.visible)).toEqual([visible, visible, visible]);
    }
    expect(only(moveOf([hikeOf()], [])).visible).toBe(false);
  });
  it('its box, its times, where it came from and what its heights were read from', () => {
    const t = trackOf({ id: 't', source: 'imported', heightsFrom: 'map', terrain: 2, uploaded: true, nextTryAt: 5, attempts: 1 });
    expect(only(moveOf([hikeOf({ trackId: 't' })], [t])).line).toEqual({
      fileId: 't', source: 'imported', startedAt: t.startedAt, endedAt: t.endedAt, bbox: t.bbox,
      heightsFrom: 'map', terrain: 2, uploaded: true, nextTryAt: 5, attempts: 1
    });
  });
  it('the points of every live track are kept once, under the track’s id', () => {
    const marks = [{ lon: 18.4, lat: -34, name: 'Gate' }];
    const owned = trackOf({ id: 'owned', marks, mapHeights: [[90, 110]] });
    const tracks = [owned, trackOf({ id: 'free' }), trackOf({ id: 'file', source: 'imported' }), trackOf({ id: 'gone', deleted: true, segments: [] })];
    // Two hikes point at the one track.
    const { points } = moveOf([hikeOf({ id: 'a', trackId: 'owned' }), hikeOf({ id: 'b', trackId: 'owned' })], tracks);
    expect(points).toEqual([
      { id: 'owned', segments: owned.segments, marks, mapHeights: [[90, 110]] },
      { id: 'free', segments: tracks[1].segments, marks: [] },
      { id: 'file', segments: tracks[2].segments, marks: [] }
    ]);
  });
  it('a track still to download keeps needsFile and has no points', () => {
    const away = { segments: [], needsFile: true, uploaded: true };
    const { hikes, routes, points } = moveOf([], [trackOf({ id: 'walk', ...away }), trackOf({ id: 'file', source: 'imported', ...away })]);
    expect(hikes[0].line).toMatchObject({ fileId: 'walk', needsFile: true, uploaded: true });
    expect(routes[0]).toMatchObject({ id: 'file', needsFile: true, uploaded: true });
    expect(points).toEqual([]);
  });
  it('uploaded, owner and pending carry over', () => {
    const move = (h: object, t: object) => only(moveOf([hikeOf({ trackId: 't', ...h })], [trackOf({ id: 't', ...t })]));
    const mine = { owner: 'me' };
    expect(move(mine, { ...mine, uploaded: true })).toMatchObject({ owner: 'me', pending: false, line: { uploaded: true } });
    expect(move({ ...mine, pending: true }, mine)).toMatchObject({ pending: true, line: { uploaded: false } });
    expect(move(mine, { ...mine, pending: true }).pending).toBe(true);
    // Never one for the next person to sign in here: the line is of an account already.
    expect(move({}, mine).owner).toBe('me');
    expect(only(moveOf([], [trackOf({ ...mine, pending: true, uploaded: true })]))).toMatchObject({ owner: 'me', pending: true, line: { uploaded: true, untaken: true } });
    // The account has it as that hike's already.
    expect(move(mine, { ...mine, uploaded: true }).line).not.toHaveProperty('untaken');
    expect(moveOf([], [trackOf({ source: 'imported', ...mine, pending: true, uploaded: true })]).routes[0])
      .toMatchObject({ owner: 'me', pending: true, uploaded: true });
  });
  // The file went up and the record of it was refused, or that of its hike.
  it.each([
    ['its line', {}, { syncError: 'No.' }], ['the hike', { syncError: 'No.' }, {}]
  ])('the account is not taken to have a line where it refused %s', (_, h, t) => {
    const track = trackOf({ id: 't', owner: 'me', uploaded: true, ...t });
    expect(only(moveOf([hikeOf({ trackId: 't', owner: 'me', ...h })], [track])))
      .toMatchObject({ pending: false, syncError: 'No.', line: { uploaded: true, untaken: true } });
    if ('syncError' in t) expect(only(moveOf([], [track]))).toMatchObject({ syncError: 'No.', line: { uploaded: true, untaken: true } });
  });
  it('a line the account refused is still known to be refused, unless its hike waits to be sent', () => {
    const refused = trackOf({ id: 't', syncError: 'Too big.' });
    expect(only(moveOf([hikeOf({ trackId: 't' })], [refused])).syncError).toBe('Too big.');
    expect(only(moveOf([hikeOf({ trackId: 't', pending: true })], [refused])).syncError).toBeUndefined();
    expect(only(moveOf([], [refused])).syncError).toBe('Too big.');
  });
});

describe('what was deleted here and the account has not heard of', () => {
  const gone = (partial: object = {}) => trackOf({ id: 't', name: '', deleted: true, segments: [], pending: true, owner: 'me', ...partial });
  it('a hike whose track is a tombstone waiting to sync moves with lineRemoved', () => {
    const { hikes } = moveOf([hikeOf({ id: 'h', trackId: 't', owner: 'me' })], [gone()]);
    expect(hikes).toMatchObject([{ id: 'h', deleted: false, line: null, lineRemoved: true, pending: true }]);
  });
  it('a hike with a recording’s own id and its link lost has its line removed too', () => {
    expect(moveOf([hikeOf({ id: 't' })], [gone()]).hikes).toMatchObject([{ id: 't', deleted: false, lineRemoved: true, pending: true }]);
  });
  it('a hike whose track the account knows is deleted has nothing to remove', () => {
    expect(only(moveOf([hikeOf({ trackId: 't' })], [gone({ pending: false })])).lineRemoved).toBeUndefined();
    expect(only(moveOf([hikeOf({ trackId: 't' })], [])).lineRemoved).toBeUndefined();
  });
  it('a waiting tombstone of a recorded track nobody points at is also a hike tombstone', () => {
    // A deleted hike that points at it is nobody: on the account the recording may have been made a hike again.
    for (const hikes of [[], [hikeOf({ id: 'h', trackId: 't', deleted: true })]]) {
      const moved = moveOf(hikes, [gone()]);
      expect(moved.hikes.find((h) => h.id === 't')).toMatchObject({ deleted: true, pending: true, owner: 'me', line: null, lineKnown: true, title: '', date: null });
      expect(moved.routes).toMatchObject([{ id: 't', deleted: true, pending: true }]);
    }
  });
  it('one refused by the account is waiting too', () => {
    const { hikes } = moveOf([], [gone({ pending: false, syncError: 'No.' })]);
    expect(hikes).toMatchObject([{ id: 't', deleted: true, pending: false, syncError: 'No.' }]);
  });
  it('a tombstone never takes the place of a hike with its id', () => {
    const { hikes } = moveOf([hikeOf({ id: 't', trackId: 'other' })], [gone(), trackOf({ id: 'other' })]);
    expect(hikes).toMatchObject([{ id: 't', deleted: false, line: { fileId: 'other' } }]);
  });
  it('a waiting tombstone of an imported track stays a route tombstone', () => {
    const { hikes, routes, points } = moveOf([], [gone({ source: 'imported' })]);
    expect(hikes).toEqual([]);
    expect(routes).toMatchObject([{ id: 't', deleted: true, pending: true, owner: 'me' }]);
    expect(points).toEqual([]);
  });
});

describe('what the account is about to lose with a hike deleted here', () => {
  const waiting = [['still to be sent', { pending: true }], ['whose deletion was refused', { syncError: 'No.' }]] as const;
  const sent = trackOf({ id: 't', owner: 'me', uploaded: true });
  it.each(waiting)('its recording, made a hike of its own, goes up again: %s', (_, how) => {
    const { hikes } = moveOf([hikeOf({ id: 'h', trackId: 't', deleted: true, owner: 'me', ...how })], [sent]);
    const made = hikes.find((h) => h.id === 't')!;
    expect(made).toMatchObject({ deleted: false, pending: true, line: { fileId: 't', uploaded: false } });
    expect(made.line).not.toHaveProperty('untaken');
  });
  it.each(waiting)('so does a line that is a route to follow from now on, by its link or by its id: %s', (_, how) => {
    const imported = { ...sent, id: 'i', source: 'imported' as const };
    const { routes } = moveOf(
      [hikeOf({ id: 'h', trackId: 'i', deleted: true, ...how }), hikeOf({ id: 't', trackId: null, deleted: true, ...how })], [imported, sent]);
    expect(routes).toMatchObject([{ id: 'i', pending: true, uploaded: false }, { id: 't', pending: true, uploaded: false }]);
  });
  it('and one that another hike has here: on the account it may be the deleted one’s', () => {
    const { hikes } = moveOf([hikeOf({ id: 'h', trackId: 't', deleted: true, pending: true }), hikeOf({ id: 'other', trackId: 't', owner: 'me' })], [sent]);
    expect(hikes.find((h) => h.id === 'other')).toMatchObject({ pending: true, line: { fileId: 't', uploaded: false } });
  });
  it('nothing goes up again for a deletion the account has heard of', () => {
    const gone = hikeOf({ id: 'h', trackId: 't', deleted: true, owner: 'me' });
    expect(only(moveOf([gone], [sent]))).toMatchObject({ pending: false, line: { uploaded: true } });
  });
});

it('nothing of the old link is left on a moved hike', () => {
  const { hikes } = moveOf([hikeOf({ id: 'h', trackId: 't' }), hikeOf({ id: 'd', trackId: 't', deleted: true })], [trackOf({ id: 't' }), trackOf({ id: 'free' })]);
  expect(hikes).toHaveLength(3);
  for (const h of hikes) expect(h).not.toHaveProperty('trackId');
});
