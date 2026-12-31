import 'fake-indexeddb/auto';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { describe, it, expect, vi } from 'vitest';
import { get } from 'svelte/store';
import { serialize, parse, merge, exportableHikes, exportableNotes, exportableVisits, collectTracks, replaceEffect } from './io';
import type { Visit } from '../visits/store';
import type { SavedTrack } from '../tracks/store';
import type { Hike } from '../data/types';
import { measure } from '../tracks/measure';
import type { MeasuredSummary } from '../hike/summary';
import type { OldHike } from '../library/move';
import { hikeOf, trackOf } from '../library/fixtures';
import { withSummary } from '../library/figures';
import { walkOf } from '../library/seed-fixtures';
import { visibilityOf } from './store';

const BASE = {
  routeId: 'a--b--c', title: '', date: '2026-07-02', notes: 'n', updatedAt: '2026-07-02T10:00:00.000Z', owner: 'u1'
};
/** A hike as an export file has it, and as this app keeps it. */
const o = (id: string, over: Partial<OldHike> = {}): OldHike => hikeOf({ id, ...BASE, ...over });
const h = (id: string, over: Partial<Hike> = {}): Hike => walkOf({ id, ...BASE, ...over });

describe('serialize / parse', () => {
  it('round-trip strips owner/pending/syncError and tombstones', () => {
    const live = o('1', { syncError: 'x', routeFirst: true, routeFirstWaiting: true, mapPictureCurrent: true, plan: { main: 'a--b--c/main/main', reversed: true } });
    const dead = o('2', { deleted: true });
    const json = serialize({ hikes: [live, dead], routeNotes: [{ routeId: 'r', notes: 'p', updatedAt: 't' }] });
    const raw = JSON.parse(json);
    expect(raw.version).toBe(3);
    expect(raw.hikes).toHaveLength(1);
    expect(raw.hikes[0]).not.toHaveProperty('owner');
    expect(raw.hikes[0]).not.toHaveProperty('pending');
    expect(raw.hikes[0]).not.toHaveProperty('syncError');
    expect(raw.hikes[0]).not.toHaveProperty('mapPictureCurrent');
    expect(raw.hikes[0]).not.toHaveProperty('routeFirstWaiting');
    const out = parse(json);
    const { syncError: _s, mapPictureCurrent: _m, routeFirstWaiting: _w, ...expected } = live;
    expect(out.hikes).toEqual([{ ...expected, owner: null, pending: true }]);
    expect(out.routeNotes).toEqual([{ routeId: 'r', notes: 'p', updatedAt: 't' }]);
  });

  it('a hike logged by hand comes back as it was: shared once chosen, its owner\u2019s alone in a file from before that', () => {
    const chosen = o('1', { visibility: 'FRIENDS', shareConfirmed: true });
    const old = o('2', { visibility: 'FRIENDS' });
    const out = parse(serialize({ hikes: [chosen, old], routeNotes: [] })).hikes;
    expect(out.map(visibilityOf)).toEqual(['FRIENDS', 'PRIVATE']);
    expect(out[1]).not.toHaveProperty('shareConfirmed');
  });

  it('export version 3 includes the new fields; import of version 2 still works', () => {
    const fields = { routeId: null, title: 'Kloof walk', description: 'Up the stream', hideEnds: true, trackId: 't1' };
    const json = serialize({ hikes: [o('1', fields)], routeNotes: [] });
    const raw = JSON.parse(json);
    expect(raw.version).toBe(3);
    expect(raw.hikes[0]).toMatchObject(fields);
    expect(parse(json).hikes[0]).toMatchObject({ ...fields, owner: null, pending: true });

    // A version 2 file, as builds before this one wrote it: no new fields, maybe shared notes.
    const { title: _t, description: _d, hideEnds: _e, trackId: _k, owner: _o, pending: _p, ...old } =
      o('2', { visibility: 'PUBLIC', notesVisibility: 'FRIENDS' });
    const [imported] = parse(JSON.stringify({ version: 2, exportedAt: '', hikes: [old], routeNotes: [] })).hikes;
    expect(imported).toEqual({
      ...old, visibility: 'PUBLIC', notesVisibility: 'PRIVATE',
      title: '', description: '', hideEnds: true, trackId: null, owner: null, pending: true
    });
  });

  it('a version 2 hike without a route is malformed; a version 3 one needs a route, a title or a track', () => {
    const { title: _t, description: _d, hideEnds: _e, trackId: _k, owner: _o, pending: _p, ...old } = o('2');
    const v2 = JSON.stringify({ version: 2, exportedAt: '', hikes: [{ ...old, routeId: null }], routeNotes: [] });
    expect(() => parse(v2)).toThrow('The file contains a malformed hike.');
    const bare = serialize({ hikes: [o('1', { routeId: null })], routeNotes: [] });
    expect(() => parse(bare)).toThrow('The file contains a malformed hike.');
    const tracked = serialize({ hikes: [o('1', { routeId: null, trackId: 't1' })], routeNotes: [] });
    expect(parse(tracked).hikes[0].trackId).toBe('t1');
  });

  it('v1 file converts', () => {
    const json = JSON.stringify({
      version: 1, exportedAt: '',
      entries: [
        { routeId: 'r1', done: true, date: '2026-07-02', notes: 'good day',
          plan: { main: 'r1/main/main', reversed: false } },
        { routeId: 'r2', done: false, date: null, notes: '' }
      ]
    });
    const out = parse(json);
    expect(out.hikes).toHaveLength(1);
    expect(out.hikes[0]).toMatchObject({ routeId: 'r1', date: '2026-07-02', owner: null, pending: true });
    expect(out.routeNotes).toHaveLength(1);
    expect(out.routeNotes[0].notes).toBe('good day');
  });

  it('junk fields are dropped', () => {
    const raw = JSON.parse(serialize({ hikes: [o('1', { plan: { main: 'm', reversed: false } })], routeNotes: [] }));
    raw.hikes[0].extra = 99;
    raw.hikes[0].plan.sneaky = 1;
    const [out] = parse(JSON.stringify(raw)).hikes;
    expect(out).not.toHaveProperty('extra');
    expect(out.plan).toEqual({ main: 'm', reversed: false });
  });

  it('malformed hike rejected with the message', () => {
    const bad = JSON.stringify({ version: 2, exportedAt: '', hikes: [{ id: 1 }], routeNotes: [] });
    expect(() => parse(bad)).toThrow('The file contains a malformed hike.');
  });

  it('a plan with null legs (as the server writes it) imports, nulls dropped', () => {
    const raw = JSON.parse(serialize({ hikes: [o('1')], routeNotes: [] }));
    raw.hikes[0].plan = { approach: null, main: 'm', exit: null, reversed: false };
    const [out] = parse(JSON.stringify(raw)).hikes;
    expect(out.plan).toEqual({ main: 'm', reversed: false });
  });

  it('a review round-trips through serialize/parse', () => {
    const review = { difficulty: 'HARDER' as const, enjoyment: 5, safety: 'NO' as const, safetyNote: 'rockfall', note: 'wow' };
    const out = parse(serialize({ hikes: [o('1', { review })], routeNotes: [] }));
    expect(out.hikes[0].review).toEqual(review);
  });

  it('a review the server would refuse makes the hike malformed', () => {
    const cases: [unknown, Partial<OldHike>?][] = [
      [{ enjoyment: 9 }], [{ water: 'MUDDY' }], [{ difficulty: 'IMPOSSIBLE' }], [{ note: 'x'.repeat(2001) }],
      [{}], [{ note: '  ' }], [{ safetyNote: 'x' }], [{ enjoyment: 0 }], [{ enjoyment: 2.5 }],
      [{ safety: 'NO', safetyNote: 'x'.repeat(1001) }], [[]], ['text'],
      [{ enjoyment: 3 }, { finishedAt: null, startedAt: '2026-07-02T06:00:00.000Z' }],
      [{ enjoyment: 3 }, { date: '2999-01-01' }]
    ];
    for (const [review, over] of cases) {
      const raw = JSON.parse(serialize({ hikes: [o('1', over)], routeNotes: [] }));
      raw.hikes[0].review = review;
      expect(() => parse(JSON.stringify(raw))).toThrow('The file contains a malformed hike.');
    }
  });

  it('a v2 file without reviews still imports', () => {
    const out = parse(serialize({ hikes: [o('1')], routeNotes: [] }));
    expect(out.hikes[0]).not.toHaveProperty('review');
  });

  it('a date not written as YYYY-MM-DD is a malformed hike', () => {
    const raw = JSON.parse(serialize({ hikes: [o('1')], routeNotes: [] }));
    raw.hikes[0].date = '21/07/2026';
    expect(() => parse(JSON.stringify(raw))).toThrow('The file contains a malformed hike.');
    raw.hikes[0].date = null;
    expect(parse(JSON.stringify(raw)).hikes[0].date).toBeNull();
  });

  it("exportable hikes: the viewer's and unowned; signed out, only unowned", () => {
    const all = [h('mine', { owner: 'u1' }), h('theirs', { owner: 'u2' }), h('free', { owner: null }),
      h('gone', { owner: null, deleted: true })];
    expect(exportableHikes(all, 'u1').map((x) => x.id)).toEqual(['mine', 'free']);
    expect(exportableHikes(all, null).map((x) => x.id)).toEqual(['free']);
  });

  it('rejects junk with the friendly messages', () => {
    expect(() => parse('not json')).toThrow('Not valid JSON.');
    expect(() => parse('null')).toThrow('Not a Spoorsny export.');
    expect(() => parse('{"nope":1}')).toThrow('Not a Spoorsny export.');
  });
});

const tk = (id: string, over: Partial<SavedTrack> = {}): SavedTrack => ({
  id, name: `Track ${id}`, source: 'imported', addedAt: 5, segments: [[[18.4, -33.9, 10, null], [18.5, -33.95, 20, null]]],
  marks: [], distanceM: 1, ascentM: null, startedAt: null, endedAt: null, bbox: [0, 0, 0, 0], visible: true,
  movingS: null, updatedAt: '2026-07-02T10:00:00.000Z', deleted: false, owner: 'u1', pending: false,
  uploaded: true, ...over
} as SavedTrack);

describe('export of tracks', () => {
  it("export includes my tracks as GPX, not another account's", async () => {
    const all = [tk('mine'), tk('theirs', { owner: 'u2' }), tk('free', { owner: null }), tk('gone', { deleted: true })];
    const { tracks, leftOut } = await collectTracks(all, 'u1', null);
    expect(leftOut).toBe(0);
    expect(tracks.map((t) => t.id)).toEqual(['mine', 'free']);
    expect(tracks[0]).toMatchObject({ name: 'Track mine', source: 'imported', addedAt: 5 });
    expect(tracks[0].gpx).toContain('<trkpt lat="-33.9" lon="18.4">');
    const raw = JSON.parse(serialize({ hikes: [], routeNotes: [], tracks }));
    expect(raw.version).toBe(3);
    expect(raw.tracks).toHaveLength(2);
    expect(parse(JSON.stringify(raw)).hikes).toEqual([]);
    expect(JSON.parse(serialize({ hikes: [], routeNotes: [] })).tracks).toEqual([]);
  });

  it('export of a track not on the phone downloads it or counts it as left out', async () => {
    const bare = (id: string) => tk(id, { segments: [], needsFile: true });
    const all = [bare('got'), bare('offline'), bare('failed'), tk('here')];
    const ensure = async (id: string): Promise<SavedTrack | undefined> => {
      if (id === 'got') return tk('got');
      if (id === 'offline') throw new Error('Offline');
      return undefined;
    };
    const { tracks, leftOut } = await collectTracks(all, 'u1', ensure);
    expect(tracks.map((t) => t.id)).toEqual(['got', 'here']);
    expect(tracks[0].gpx).toContain('<trkpt');
    expect(leftOut).toBe(2);
    expect((await collectTracks([bare('a'), bare('b')], 'u1', null)).leftOut).toBe(2);
  });
});

describe('route notes in an export', () => {
  const notes = [
    { routeId: 'mine', notes: 'a', updatedAt: 't', owner: 'u1', pending: false },
    { routeId: 'phone', notes: 'b', updatedAt: 't' },
    { routeId: 'theirs', notes: 'c', updatedAt: 't', owner: 'u2', pending: true, syncError: 'x' }
  ];
  it("only the viewer's own and this phone's: never another account's", () => {
    expect(exportableNotes(notes, 'u1').map((n) => n.routeId)).toEqual(['mine', 'phone']);
    expect(exportableNotes(notes, null).map((n) => n.routeId)).toEqual(['phone']);
  });
  it('the file carries no owner, pending or sync error', () => {
    const raw = JSON.parse(serialize({ hikes: [], routeNotes: notes }));
    for (const n of raw.routeNotes) {
      expect(n).not.toHaveProperty('owner');
      expect(n).not.toHaveProperty('pending');
      expect(n).not.toHaveProperty('syncError');
    }
  });
});

describe('merge', () => {
  const cur = { hikes: [h('1', { notes: 'cur' }), h('2')], routeNotes: [{ routeId: 'r', notes: 'cur', updatedAt: '2026-02' }] };

  it('merge keeps newer by updatedAt', () => {
    const inc = {
      hikes: [h('1', { notes: 'old', updatedAt: '2026-01-01T00:00:00.000Z' }), h('3')],
      routeNotes: [{ routeId: 'r', notes: 'inc', updatedAt: '2026-03' }]
    };
    const out = merge(cur, inc, 'merge');
    expect(out.hikes.find((x) => x.id === '1')!.notes).toBe('cur');
    expect(out.hikes.map((x) => x.id).sort()).toEqual(['1', '2', '3']);
    expect(out.routeNotes[0].notes).toBe('inc');
  });

  it('merge compares instants, not strings', () => {
    const c = { hikes: [h('1', { notes: 'cur', updatedAt: '2026-07-02T10:00:05Z' })], routeNotes: [] };
    const inc = { hikes: [h('1', { notes: 'inc', updatedAt: '2026-07-02T10:00:05.500Z' })], routeNotes: [] };
    expect(merge(c, inc, 'merge', 'u1').hikes[0].notes).toBe('inc');
  });

  it('replace replaces', () => {
    const inc = { hikes: [h('9')], routeNotes: [] };
    const out = merge(cur, inc, 'replace', 'u1');
    expect(out.hikes.filter((x) => !x.deleted)).toEqual(inc.hikes);
    // The viewer's own hikes it replaced go as deletions, so the account loses them too.
    expect(out.hikes.filter((x) => x.deleted).map((x) => x.id).sort()).toEqual(['1', '2']);
    expect(out.routeNotes).toEqual([]);
  });

  it("replace keeps another owner's hikes and local tombstones", () => {
    const c = {
      hikes: [h('mine', { owner: 'u1' }), h('theirs', { owner: 'u2' }), h('dead', { deleted: true, owner: null })],
      routeNotes: []
    };
    const out = merge(c, { hikes: [h('new')], routeNotes: [] }, 'replace', 'u1');
    // The viewer's own synced hike is not just dropped: it goes as a deletion, so the account agrees.
    expect(out.hikes.map((x) => x.id).sort()).toEqual(['dead', 'mine', 'new', 'theirs']);
    expect(out.hikes.find((x) => x.id === 'mine')).toMatchObject({ deleted: true, pending: true, notes: '', owner: 'u1' });
  });

  it("signed in, replace clears the viewer's synced route notes on the account too", () => {
    const c = { hikes: [], routeNotes: [
      { routeId: 'a', notes: 'synced', updatedAt: '2026-02-01T00:00:00.000Z', owner: 'u1', pending: false },
      { routeId: 'b', notes: 'local', updatedAt: '2026-02-01T00:00:00.000Z' }
    ] };
    const out = merge(c, { hikes: [], routeNotes: [{ routeId: 'c', notes: 'file', updatedAt: '2026-01-01T00:00:00.000Z' }] },
      'replace', 'u1', '2026-12-22T10:00:00.000Z');
    expect(out.routeNotes).toEqual([
      { routeId: 'c', notes: 'file', updatedAt: '2026-01-01T00:00:00.000Z', owner: 'u1', pending: true },
      { routeId: 'a', notes: '', updatedAt: '2026-12-22T10:00:00.000Z', owner: 'u1', pending: true }
    ]);
  });

  it("imported notes are the viewer's and wait to upload, so the account takes the file's text", () => {
    const c = { hikes: [], routeNotes: [{ routeId: 'a', notes: 'synced', updatedAt: '2026-02-01T00:00:00.000Z', owner: 'u1', pending: false }] };
    const inc = { hikes: [], routeNotes: [{ routeId: 'a', notes: 'file, newer', updatedAt: '2026-03-01T00:00:00.000Z' }] };
    for (const mode of ['merge', 'replace'] as const) {
      expect(merge(c, inc, mode, 'u1').routeNotes.find((n) => n.routeId === 'a'))
        .toEqual({ routeId: 'a', notes: 'file, newer', updatedAt: '2026-03-01T00:00:00.000Z', owner: 'u1', pending: true });
    }
    // Signed out they are this phone's, still waiting to upload.
    expect(merge({ hikes: [], routeNotes: [] }, inc, 'merge', null).routeNotes[0]).toMatchObject({ owner: null, pending: true });
    // Merge keeps a newer local note as it was.
    const older = { hikes: [], routeNotes: [{ routeId: 'a', notes: 'file, older', updatedAt: '2026-01-01T00:00:00.000Z' }] };
    expect(merge(c, older, 'merge', 'u1').routeNotes[0]).toEqual(c.routeNotes[0]);
  });

  it('replaceEffect counts what Replace removes, and what of it leaves the account', () => {
    const c = {
      hikes: [h('mine', { owner: 'u1' }), h('local', { owner: null }), h('theirs', { owner: 'u2' }), h('kept', { owner: 'u1' })],
      routeNotes: [{ routeId: 'a', notes: 'x', updatedAt: 't', owner: 'u1' }, { routeId: 'b', notes: 'y', updatedAt: 't' }]
    };
    const inc = { hikes: [h('kept')], routeNotes: [{ routeId: 'b', notes: 'z', updatedAt: 't' }] };
    expect(replaceEffect(c, inc, 'u1')).toEqual({ hikes: 2, notes: 2, fromAccount: 2 });
    expect(replaceEffect(c, inc, null)).toEqual({ hikes: 1, notes: 2, fromAccount: 0 });
  });

  it('merge skips incoming ids owned by another user', () => {
    const c = { hikes: [h('theirs', { owner: 'u2', notes: 'theirs' })], routeNotes: [] };
    const inc = {
      hikes: [h('theirs', { notes: 'x', owner: null, updatedAt: '2030-01-01T00:00:00.000Z' })], routeNotes: []
    };
    expect(merge(c, inc, 'merge', 'u1').hikes[0].notes).toBe('theirs');
  });

  it('signed out: replace keeps a synced hike, merge skips its id', () => {
    const c = { hikes: [h('s', { owner: 'u1', notes: 'synced' })], routeNotes: [] };
    const inc = { hikes: [h('s', { owner: null, notes: 'x', updatedAt: '2030-01-01T00:00:00.000Z' })], routeNotes: [] };
    expect(merge(c, { hikes: [], routeNotes: [] }, 'replace', null).hikes.map((x) => x.id)).toEqual(['s']);
    expect(merge(c, inc, 'merge', null).hikes[0].notes).toBe('synced');
  });

  it('signed in: unowned incoming hikes become the viewer\'s, so they never upload to the next account', () => {
    const inc = { hikes: [h('new', { owner: null, pending: true })], routeNotes: [] };
    expect(merge({ hikes: [], routeNotes: [] }, inc, 'merge', 'u1').hikes[0].owner).toBe('u1');
    expect(merge({ hikes: [], routeNotes: [] }, inc, 'replace', 'u1').hikes[0].owner).toBe('u1');
  });

  it('signed out: unowned incoming hikes stay unowned', () => {
    const inc = { hikes: [h('new', { owner: null, pending: true })], routeNotes: [] };
    expect(merge({ hikes: [], routeNotes: [] }, inc, 'merge', null).hikes[0].owner).toBeNull();
  });

  it('does not resurrect a local tombstone, even with a newer live hike', () => {
    const c = { hikes: [h('d', { deleted: true, notes: '' })], routeNotes: [] };
    const inc = { hikes: [h('d', { updatedAt: '2030-01-01T00:00:00.000Z' })], routeNotes: [] };
    expect(merge(c, inc, 'merge').hikes[0].deleted).toBe(true);
    expect(merge(c, inc, 'replace').hikes[0].deleted).toBe(true);
  });
});

describe('what is kept of a hike goes into the file as it always was', () => {
  it('its line by its id, and its summary with the figures of its own', () => {
    const [raw] = JSON.parse(serialize({ hikes: [walkOf({ id: '1', visible: true, pending: true }, trackOf({ id: 't1' }))], routeNotes: [] })).hikes;
    expect(raw.trackId).toBe('t1');
    for (const key of ['line', 'distanceM', 'ascentM', 'movingS', 'visible', 'measuredOn', 'pending']) expect(raw).not.toHaveProperty(key);
  });
});

describe('import of a file', () => {
  const load = async (fresh = true) => {
    if (fresh) globalThis.indexedDB = new IDBFactory();
    vi.resetModules();
    const lines = await import('../tracks/store');
    const journal = await import('./store');
    const routes = await import('../library/routes');
    const io = await import('./io');
    const { measuredSummary } = await import('../library/figures');
    const { seed } = await import('../library/seed-fixtures');
    await journal.hydrate();
    await lines.loadTracks();
    const own = (id: string) => get(journal.hikes).get(id);
    const live = () => [...get(journal.hikes).values()].filter((x) => !x.deleted).map((x) => [x.id, x.line?.fileId ?? null]).sort();
    const routeIds = () => get(routes.ownRouteRecords).filter((r) => !r.deleted).map((r) => r.id).sort();
    const file = async (hikes = [...get(journal.hikes).values()]) => io.serialize({ hikes, routeNotes: [], tracks: (await io.collectTracks(get(lines.trackRecords), get(journal.viewer), null)).tracks });
    return { lines, journal, routes, io, seed, own, live, routeIds, file, measuredSummary };
  };
  /** An export with these hikes and these lines in it. */
  const holding = async (hikes: OldHike[], tracks: SavedTrack[] = []) =>
    serialize({ hikes, routeNotes: [], tracks: (await collectTracks(tracks, null, null)).tracks });
  const imported = (id: string, over: Partial<SavedTrack> = {}) => trackOf({ id, source: 'imported', ...over });

  it('an export read on an empty phone gives back the same hikes with their lines, and the same routes, waiting to be sent', async () => {
    const a = await load();
    await a.seed([hikeOf({ id: 'h1', trackId: 't1', title: 'Up' }), hikeOf({ id: 'h2', title: 'By hand' })], [trackOf({ id: 't1', name: 'Up', ...measure(trackOf()) }), imported('r1', { name: 'Plan' })]);
    const [was, line, route] = [a.own('h1')!, get(a.lines.trackRecords).find((t) => t.id === 't1')!, get(a.routes.ownRouteRecords)[0]];
    const file = await a.file();

    const b = await load();
    expect(b.live()).toEqual([]);
    expect(await b.io.importFile(file, 'merge')).toEqual({ skipped: 0 });
    expect(b.live()).toEqual([['h1', 't1'], ['h2', null]]);
    expect(b.own('h1')).toMatchObject({ title: 'Up', distanceM: was.distanceM, ascentM: was.ascentM, movingS: was.movingS, owner: null, pending: true, line: { fileId: 't1', source: 'recorded', bbox: was.line!.bbox, uploaded: false } });
    expect(get(b.lines.trackRecords).find((t) => t.id === 't1')).toMatchObject({ segments: line.segments, marks: line.marks });
    expect(get(b.routes.ownRouteRecords)).toMatchObject([{ id: 'r1', name: 'Plan', owner: null, pending: true, uploaded: false, addedAt: route.addedAt }]);
    // And it is all there when the app is opened again.
    const again = await load(false);
    expect([again.live(), again.routeIds()]).toEqual([[['h1', 't1'], ['h2', null]], ['r1']]);
    expect(get(again.lines.trackRecords).find((t) => t.id === 't1')!.segments).toEqual(line.segments);
  });

  it('a recording in the file no hike has is a hike, and one an older app left beside its hike is that hike’s', async () => {
    const a = await load();
    await a.io.importFile(await holding([hikeOf({ id: 'own', trackId: 't1', title: 'Mine' }), hikeOf({ id: 't1', trackId: 't1' })], [trackOf({ id: 't1' }), trackOf({ id: 'free' })]), 'merge');
    expect(a.live()).toEqual([['free', 'free'], ['own', 't1']]);
    expect(a.own('free')).toMatchObject({ visibility: 'PRIVATE' });
  });

  it('a route already here is left as it is; a line that does not parse is skipped, and said', async () => {
    const a = await load();
    await a.seed([], [imported('r1', { name: 'Renamed here' })]);
    const before = get(a.routes.ownRouteRecords);
    const file = JSON.parse(await holding([], [imported('r1', { name: 'From the file' })]));
    file.tracks.push({ id: 'broken', name: 'Broken', source: 'imported', addedAt: 1, gpx: 'not gpx' });
    expect(await a.io.importFile(JSON.stringify(file), 'merge')).toEqual({ skipped: 1 });
    expect(get(a.routes.ownRouteRecords)).toEqual(before);
  });

  it('a file without lines, or from before there were any, adds none', async () => {
    const a = await load();
    expect(await a.io.importFile(serialize({ hikes: [], routeNotes: [] }), 'merge')).toEqual({ skipped: 0 });
    expect(await a.io.importFile(JSON.stringify({ version: 1, entries: [{ routeId: 'r1', done: true, date: '2026-07-02', notes: 'good' }] }), 'merge')).toEqual({ skipped: 0 });
    expect(a.live()).toHaveLength(1);
    expect(get(a.lines.trackRecords)).toEqual([]);
  });

  it.each(['merge', 'replace'] as const)('%s: a line that is a hike’s here is not given to another hike in the file', async (mode) => {
    const a = await load();
    await a.seed([hikeOf({ id: 'here', trackId: 't1', updatedAt: '2030-01-01T00:00:00.000Z' })], [trackOf({ id: 't1' })]);
    await a.io.importFile(await holding([hikeOf({ id: 'other', trackId: 't1' }), hikeOf({ id: 'here', trackId: 't1' })], [trackOf({ id: 't1' })]), mode);
    expect(a.live()).toEqual([['here', 't1'], ['other', null]]);
    expect(get(a.lines.trackRecords).map((t) => t.id)).toEqual(['t1']);
  });

  it('a hike deleted here is not brought back, nor its line as a route', async () => {
    const a = await load();
    await a.seed([hikeOf({ id: 'gone', deleted: true }), hikeOf({ id: 'theirs', owner: 'u2' })]);
    await a.io.importFile(await holding([hikeOf({ id: 'gone', trackId: 't1' }), hikeOf({ id: 'theirs', trackId: 't2' })], [imported('t1'), imported('t2')]), 'merge');
    expect(a.live()).toEqual([['theirs', null]]);
    expect([a.own('gone')!.deleted, a.routeIds()]).toEqual([true, []]);
  });

  it('a route here that a hike in the file has walked is that hike’s line, with the points that are here', async () => {
    const a = await load();
    await a.seed([], [imported('r1')]);
    await a.io.importFile(await holding([hikeOf({ id: 'h1', trackId: 'r1' })]), 'merge');
    expect([a.live(), a.routeIds()]).toEqual([[['h1', 'r1']], []]);
    expect(get(a.lines.trackRecords)).toMatchObject([{ id: 'r1', segments: trackOf().segments }]);
    expect(get(a.lines.trackRecords)[0].needsFile).toBeFalsy();
  });

  it('newer words from the file keep the line that is here, and older ones change nothing', async () => {
    const a = await load();
    await a.seed([hikeOf({ id: 'h1', trackId: 't1', notes: 'here', updatedAt: '2026-06-01T00:00:00.000Z' })], [trackOf({ id: 't1' })]);
    await a.io.importFile(await holding([hikeOf({ id: 'h1', notes: 'newer', updatedAt: '2026-07-01T00:00:00.000Z' })]), 'merge');
    expect(a.own('h1')).toMatchObject({ notes: 'newer', line: { fileId: 't1' }, distanceM: expect.any(Number) });
    await a.io.importFile(await holding([hikeOf({ id: 'h1', notes: 'older', updatedAt: '2026-01-01T00:00:00.000Z' })]), 'merge');
    expect(a.own('h1')!.notes).toBe('newer');
  });

  it('is the viewer’s, hikes and routes, when signed in', async () => {
    const a = await load();
    a.journal.viewer.set('u1');
    await a.io.importFile(await holding([hikeOf({ id: 'h1', trackId: 't1' })], [trackOf({ id: 't1' }), imported('r1')]), 'merge');
    expect(a.own('h1')!.owner).toBe('u1');
    expect(get(a.routes.ownRouteRecords)).toMatchObject([{ id: 'r1', owner: 'u1', pending: true }]);
  });

  it.each([['is empty', new Map()], ['is behind', new Map([['h1', walkOf({ id: 'h1', title: 'Before' })]])]])('a merge is with what is on the device, where memory %s', async (_, memory) => {
    const a = await load();
    await a.seed([hikeOf({ id: 'h1', trackId: 't1', title: 'Now' })], [trackOf({ id: 't1' }), imported('r1')]);
    await a.journal.applyServerRouteNotes({ routeId: 'n1', notes: 'gate code', updatedAt: '2026-12-01T00:00:00.000Z' });
    // As a read of the hikes that failed leaves them, or another tab's change.
    a.journal.hikes.set(memory);
    a.journal.routeNotes.set(new Map());
    await a.io.importFile(await holding([hikeOf({ id: 'new' })]), 'merge');
    for (const at of [a, await load(false)]) {
      expect([at.live(), at.routeIds()]).toEqual([[['h1', 't1'], ['new', null]], ['r1']]);
      expect(at.own('h1')!.title).toBe('Now');
      expect(get(at.journal.routeNotes).get('n1')?.notes).toBe('gate code');
      expect(get(at.lines.trackRecords).find((t) => t.id === 't1')!.segments).toEqual(trackOf().segments);
    }
  });

  it('a replace takes away the points of what is on the device, where memory is empty', async () => {
    const a = await load();
    await a.seed([hikeOf({ id: 'h1', trackId: 't1' })], [trackOf({ id: 't1' })]);
    a.journal.hikes.set(new Map());
    await a.io.importFile(await holding([hikeOf({ id: 'new' })]), 'replace');
    const db = await import('./db');
    expect([(await db.getAllHikes()).map((x) => x.id), await db.getAllPoints()]).toEqual([['new'], []]);
  });

  it('changes nothing when it cannot all be written', async () => {
    const a = await load();
    await a.seed([hikeOf({ id: 'h1' })]);
    const put = IDBObjectStore.prototype.put;
    const full = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<typeof put>) {
      if (this.name === 'points') throw new Error('disk full');
      return put.apply(this, args);
    });
    await expect(a.io.importFile(await holding([hikeOf({ id: 'h2', trackId: 't2' })], [trackOf({ id: 't2' })]), 'replace')).rejects.toThrow('disk full');
    full.mockRestore();
    expect(a.live()).toEqual([['h1', null]]);
    expect((await load(false)).live()).toEqual([['h1', null]]);
  });
});

describe('hike summary', () => {
  const summary: MeasuredSummary = {
    version: 1, planned: null, pace: null, passed: [], shape: [[[18.4, -33.9], [18.41, -33.91]]],
    routeLine: null, profile: null,
    actual: { distanceM: 5120, ascentM: 310, elapsedS: 7200, movingS: 6100, stoppedS: 1100 }
  };

  it('export then import round-trips it', () => {
    const json = serialize({ hikes: [o('1', { summary })], routeNotes: [] });
    expect(parse(json).hikes[0].summary).toEqual(summary);
  });

  it('a summary that is not a version 1 object is dropped, the hike kept', () => {
    for (const bad of [null, 'x', 7, [], {}, { ...summary, version: 2 }]) {
      const json = serialize({ hikes: [o('1', { summary: bad as unknown as MeasuredSummary })], routeNotes: [] });
      const [out] = parse(json).hikes;
      expect(out.id).toBe('1');
      expect(out).not.toHaveProperty('summary');
    }
  });

  it('a hike Replace removes from the account keeps no summary', () => {
    const current = { hikes: [withSummary(h('1'), summary)], routeNotes: [] };
    const [gone] = merge(current, { hikes: [], routeNotes: [] }, 'replace', 'u1').hikes;
    expect(gone.deleted).toBe(true);
    expect(gone).not.toHaveProperty('summary');
  });
});

describe('visits in an export', () => {
  const v = (id: string, over: Partial<Visit> = {}): Visit => ({
    id, landmarkId: 'cape-town/kings-blockhouse', hikeId: null, visitedOn: '2019-07', description: 'Windy', visibility: 'FRIENDS',
    updatedAt: '2026-12-21T09:00:00.000Z', deleted: false, owner: 'u1', pending: false, ...over
  });
  const names = new Map([['cape-town/kings-blockhouse', "King's Blockhouse"]]);
  const hikes = new Map([
    ['h1', h('h1', { title: 'Up Devil\'s Peak', date: '2026-07-14', visibility: 'PUBLIC' })],
    ['h2', h('h2', { routeId: 'a--b--c', date: '2025-01-02' })],
    ['gone', h('gone', { deleted: true })],
    ['theirs', h('theirs', { owner: 'u2' })]
  ]);

  it('lists the viewer\'s and unowned live visits, by hand and from hikes', () => {
    const out = exportableVisits([
      v('a'),
      v('b', { owner: null, landmarkId: 'cape-town/devils-peak', visitedOn: null, description: '', visibility: 'PRIVATE' }),
      v('c', { hikeId: 'h1', visitedOn: null, description: '', visibility: null }),
      v('d', { hikeId: 'h2', visitedOn: null, description: '', visibility: null })
    ], hikes, 'u1', names);
    expect(out).toEqual([
      { landmarkId: 'cape-town/kings-blockhouse', name: "King's Blockhouse", hike: null, date: '2019-07', description: 'Windy', visibility: 'FRIENDS' },
      // No name on the phone for it: its id.
      { landmarkId: 'cape-town/devils-peak', name: 'cape-town/devils-peak', hike: null, date: null, description: '', visibility: 'PRIVATE' },
      { landmarkId: 'cape-town/kings-blockhouse', name: "King's Blockhouse", hike: "Up Devil's Peak", date: '2026-07-14', description: '', visibility: 'PUBLIC' },
      { landmarkId: 'cape-town/kings-blockhouse', name: "King's Blockhouse", hike: 'a--b--c', date: '2025-01-02', description: '', visibility: 'PRIVATE' }
    ]);
  });

  it('leaves out another account\'s, removed ones, and a hike\'s visit whose hike is gone or not the viewer\'s', () => {
    const all = [
      v('other', { owner: 'u2' }), v('dead', { deleted: true }),
      v('orphan', { hikeId: 'not-here', visibility: null }), v('of-deleted', { hikeId: 'gone', visibility: null }),
      v('of-theirs', { hikeId: 'theirs', visibility: null })
    ];
    expect(exportableVisits(all, hikes, 'u1', names)).toEqual([]);
    // Signed out, only what is on no account.
    expect(exportableVisits([v('mine'), v('unowned', { owner: null })], hikes, null, names).map((x) => x.date)).toEqual(['2019-07']);
  });

  it('serialize writes them, with nothing of the device\'s own (ids, owner, sync state)', () => {
    const visits = exportableVisits([v('a')], hikes, 'u1', names);
    const raw = JSON.parse(serialize({ hikes: [], routeNotes: [], visits }));
    expect(raw.visits).toEqual([
      { landmarkId: 'cape-town/kings-blockhouse', name: "King's Blockhouse", hike: null, date: '2019-07', description: 'Windy', visibility: 'FRIENDS' }
    ]);
    expect(JSON.parse(serialize({ hikes: [], routeNotes: [] })).visits).toEqual([]);
  });

  it('import leaves visits alone: a file with them reads as its hikes and notes only', () => {
    const visits = exportableVisits([v('a')], hikes, 'u1', names);
    const withVisits = parse(serialize({ hikes: [h('1')], routeNotes: [], visits }));
    const without = parse(serialize({ hikes: [h('1')], routeNotes: [] }));
    expect(withVisits).toEqual(without);
    expect(Object.keys(withVisits)).not.toContain('visits');
  });
});
