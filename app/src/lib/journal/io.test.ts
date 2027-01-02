import 'fake-indexeddb/auto';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { beforeAll, describe, it, expect, vi } from 'vitest';
import { get } from 'svelte/store';
import {
  collectLines, exportableHikes, exportableNotes, exportableVisits, merge, parse, replaceEffect, serialize, serializeOld, type OldData
} from './io';
import type { Visit } from '../visits/store';
import type { SavedTrack, WholeLine } from '../tracks/store';
import { min, point, trimmed, twelve } from '../hike/fixtures/twelve';
import type { Hike, LinePart } from '../data/types';
import { cutTo } from '../tracks/part';
import { measure } from '../tracks/measure';
import type { MeasuredSummary } from '../hike/summary';
import type { OldHike } from '../library/move';
import { hikeOf, trackOf } from '../library/fixtures';
import { withSummary } from '../library/figures';
import { walkOf } from '../library/seed-fixtures';
import { visibilityOf } from './store';

// Each phone loads the whole app again: under a full run of the suite a test here can take many times what it does alone.
vi.setConfig({ testTimeout: 30_000 });

const BASE = {
  routeId: 'a--b--c', title: '', date: '2026-07-02', notes: 'n', updatedAt: '2026-07-02T10:00:00.000Z', owner: 'u1'
};
/** A hike as an export file has it, and as this app keeps it. */
const o = (id: string, over: Partial<OldHike> = {}): OldHike => hikeOf({ id, ...BASE, ...over });
const h = (id: string, over: Partial<Hike> = {}): Hike => walkOf({ id, ...BASE, ...over });

/** These lines as the store has them whole. */
const wholes = (...lines: SavedTrack[]): WholeLine[] => lines.map((t) => ({ ...t, whole: true }));

/** A file from before version 4, read. */
const parseOld = (json: string): OldData => {
  const file = parse(json);
  if ('routes' in file) throw new Error('not an old file');
  return file;
};

describe('serializeOld / parse', () => {
  it('round-trip strips owner/pending/syncError and tombstones', () => {
    const live = o('1', { syncError: 'x', routeFirst: true, routeFirstWaiting: true, mapPictureCurrent: true, plan: { main: 'a--b--c/main/main', reversed: true } });
    const dead = o('2', { deleted: true });
    const json = serializeOld({ hikes: [live, dead], routeNotes: [{ routeId: 'r', notes: 'p', updatedAt: 't' }] });
    const raw = JSON.parse(json);
    expect(raw.version).toBe(3);
    expect(raw.hikes).toHaveLength(1);
    expect(raw.hikes[0]).not.toHaveProperty('owner');
    expect(raw.hikes[0]).not.toHaveProperty('pending');
    expect(raw.hikes[0]).not.toHaveProperty('syncError');
    expect(raw.hikes[0]).not.toHaveProperty('mapPictureCurrent');
    expect(raw.hikes[0]).not.toHaveProperty('routeFirstWaiting');
    const out = parseOld(json);
    const { syncError: _s, mapPictureCurrent: _m, routeFirstWaiting: _w, ...expected } = live;
    expect(out.hikes).toEqual([{ ...expected, owner: null, pending: true }]);
    expect(out.routeNotes).toEqual([{ routeId: 'r', notes: 'p', updatedAt: 't' }]);
  });

  it('a hike logged by hand comes back as it was: shared once chosen, its owner\u2019s alone in a file from before that', () => {
    const chosen = o('1', { visibility: 'FRIENDS', shareConfirmed: true });
    const old = o('2', { visibility: 'FRIENDS' });
    const out = parseOld(serializeOld({ hikes: [chosen, old], routeNotes: [] })).hikes;
    expect(out.map(visibilityOf)).toEqual(['FRIENDS', 'PRIVATE']);
    expect(out[1]).not.toHaveProperty('shareConfirmed');
  });

  it('export version 3 includes the new fields; import of version 2 still works', () => {
    const fields = { routeId: null, title: 'Kloof walk', description: 'Up the stream', hideEnds: true, trackId: 't1' };
    const json = serializeOld({ hikes: [o('1', fields)], routeNotes: [] });
    const raw = JSON.parse(json);
    expect(raw.version).toBe(3);
    expect(raw.hikes[0]).toMatchObject(fields);
    expect(parseOld(json).hikes[0]).toMatchObject({ ...fields, owner: null, pending: true });

    // A version 2 file, as builds before this one wrote it: no new fields, maybe shared notes.
    const { title: _t, description: _d, hideEnds: _e, trackId: _k, owner: _o, pending: _p, ...old } =
      o('2', { visibility: 'PUBLIC', notesVisibility: 'FRIENDS' });
    const [imported] = parseOld(JSON.stringify({ version: 2, exportedAt: '', hikes: [old], routeNotes: [] })).hikes;
    expect(imported).toEqual({
      ...old, visibility: 'PUBLIC', notesVisibility: 'PRIVATE',
      title: '', description: '', hideEnds: true, trackId: null, owner: null, pending: true
    });
  });

  it('a version 2 hike without a route is malformed; a version 3 one needs a route, a title or a track', () => {
    const { title: _t, description: _d, hideEnds: _e, trackId: _k, owner: _o, pending: _p, ...old } = o('2');
    const v2 = JSON.stringify({ version: 2, exportedAt: '', hikes: [{ ...old, routeId: null }], routeNotes: [] });
    expect(() => parseOld(v2)).toThrow('The file contains a malformed hike.');
    const bare = serializeOld({ hikes: [o('1', { routeId: null })], routeNotes: [] });
    expect(() => parseOld(bare)).toThrow('The file contains a malformed hike.');
    const tracked = serializeOld({ hikes: [o('1', { routeId: null, trackId: 't1' })], routeNotes: [] });
    expect(parseOld(tracked).hikes[0].trackId).toBe('t1');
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
    const out = parseOld(json);
    expect(out.hikes).toHaveLength(1);
    expect(out.hikes[0]).toMatchObject({ routeId: 'r1', date: '2026-07-02', owner: null, pending: true });
    expect(out.routeNotes).toHaveLength(1);
    expect(out.routeNotes[0].notes).toBe('good day');
  });

  it('junk fields are dropped', () => {
    const raw = JSON.parse(serializeOld({ hikes: [o('1', { plan: { main: 'm', reversed: false } })], routeNotes: [] }));
    raw.hikes[0].extra = 99;
    raw.hikes[0].plan.sneaky = 1;
    const [out] = parseOld(JSON.stringify(raw)).hikes;
    expect(out).not.toHaveProperty('extra');
    expect(out.plan).toEqual({ main: 'm', reversed: false });
  });

  it('malformed hike rejected with the message', () => {
    const bad = JSON.stringify({ version: 2, exportedAt: '', hikes: [{ id: 1 }], routeNotes: [] });
    expect(() => parseOld(bad)).toThrow('The file contains a malformed hike.');
  });

  it('a plan with null legs (as the server writes it) imports, nulls dropped', () => {
    const raw = JSON.parse(serializeOld({ hikes: [o('1')], routeNotes: [] }));
    raw.hikes[0].plan = { approach: null, main: 'm', exit: null, reversed: false };
    const [out] = parseOld(JSON.stringify(raw)).hikes;
    expect(out.plan).toEqual({ main: 'm', reversed: false });
  });

  it('a review round-trips through serialize/parse', () => {
    const review = { difficulty: 'HARDER' as const, enjoyment: 5, safety: 'NO' as const, safetyNote: 'rockfall', note: 'wow' };
    const out = parseOld(serializeOld({ hikes: [o('1', { review })], routeNotes: [] }));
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
      const raw = JSON.parse(serializeOld({ hikes: [o('1', over)], routeNotes: [] }));
      raw.hikes[0].review = review;
      expect(() => parseOld(JSON.stringify(raw))).toThrow('The file contains a malformed hike.');
    }
  });

  it.each(['Pacific/Kiritimati', 'Pacific/Pago_Pago'])('a review in a file is allowed by the day in South Africa, on a phone in %s', async (zone) => {
    const { saDate } = await import('./sa-date');
    const was = process.env.TZ;
    process.env.TZ = zone;
    try {
      const read = (date: string) => {
        const raw = JSON.parse(serializeOld({ hikes: [o('1', { date })], routeNotes: [] }));
        raw.hikes[0].review = { enjoyment: 3 };
        return () => parseOld(JSON.stringify(raw));
      };
      expect(read(saDate(Date.now()))().hikes[0].review).toEqual({ enjoyment: 3 });
      expect(read(saDate(Date.now() + 86_400_000))).toThrow('The file contains a malformed hike.');
    } finally {
      if (was === undefined) delete process.env.TZ;
      else process.env.TZ = was;
    }
  });

  it('a v2 file without reviews still imports', () => {
    const out = parseOld(serializeOld({ hikes: [o('1')], routeNotes: [] }));
    expect(out.hikes[0]).not.toHaveProperty('review');
  });

  it('a date not written as YYYY-MM-DD is a malformed hike', () => {
    const raw = JSON.parse(serializeOld({ hikes: [o('1')], routeNotes: [] }));
    raw.hikes[0].date = '21/07/2026';
    expect(() => parseOld(JSON.stringify(raw))).toThrow('The file contains a malformed hike.');
    raw.hikes[0].date = null;
    expect(parseOld(JSON.stringify(raw)).hikes[0].date).toBeNull();
  });

  it("exportable hikes: the viewer's and unowned; signed out, only unowned", () => {
    const all = [h('mine', { owner: 'u1' }), h('theirs', { owner: 'u2' }), h('free', { owner: null }),
      h('gone', { owner: null, deleted: true })];
    expect(exportableHikes(all, 'u1').map((x) => x.id)).toEqual(['mine', 'free']);
    expect(exportableHikes(all, null).map((x) => x.id)).toEqual(['free']);
  });

  it('rejects junk with the friendly messages', () => {
    expect(() => parseOld('not json')).toThrow('Not valid JSON.');
    expect(() => parseOld('null')).toThrow('Not a Spoorsny export.');
    expect(() => parseOld('{"nope":1}')).toThrow('Not a Spoorsny export.');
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
    const { lines, leftOut } = await collectLines(all, 'u1', null);
    expect(leftOut).toBe(0);
    expect(lines.map((t) => t.id)).toEqual(['mine', 'free']);
    const raw = JSON.parse(serializeOld({ hikes: [], routeNotes: [], lines }));
    expect(raw.version).toBe(3);
    expect(raw.tracks).toHaveLength(2);
    expect(raw.tracks[0]).toMatchObject({ name: 'Track mine', source: 'imported', addedAt: 5 });
    expect(raw.tracks[0].gpx).toContain('<trkpt lat="-33.9" lon="18.4">');
    expect(parseOld(JSON.stringify(raw)).hikes).toEqual([]);
    expect(JSON.parse(serializeOld({ hikes: [], routeNotes: [] })).tracks).toEqual([]);
  });

  it('export of a track not on the phone downloads it or counts it as left out', async () => {
    const bare = (id: string) => tk(id, { segments: [], needsFile: true });
    const all = [bare('got'), bare('offline'), bare('failed'), tk('here')];
    const ensure = async (id: string): Promise<SavedTrack | undefined> => {
      if (id === 'got') return tk('got');
      if (id === 'offline') throw new Error('Offline');
      return undefined;
    };
    const { lines, leftOut } = await collectLines(all, 'u1', ensure);
    expect(lines.map((t) => t.id)).toEqual(['got', 'here']);
    expect(lines[0].segments).toHaveLength(1);
    expect(leftOut).toBe(2);
    expect((await collectLines([bare('a'), bare('b')], 'u1', null)).leftOut).toBe(2);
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
    const raw = JSON.parse(serializeOld({ hikes: [], routeNotes: notes }));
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

describe('a file as written now', () => {
  const file = (hikes: Hike[], lines: SavedTrack[] = []) => serialize({ hikes, routeNotes: [], lines: wholes(...lines) });

  it('has each hike with its figures, its line and the whole of its GPX, and the routes apart', () => {
    const line = trackOf({ id: 't1', heightsFrom: 'map', terrain: 2, measuredOn: 201 });
    const raw = JSON.parse(file([walkOf({ id: '1', title: 'Up' }, line)], [line, trackOf({ id: 'r1', name: 'Plan', source: 'imported', addedAt: 5 })]));
    expect(raw.version).toBe(5);
    expect(raw).not.toHaveProperty('tracks');
    expect(raw.hikes[0]).toMatchObject({ id: '1', title: 'Up', distanceM: 924, ascentM: 20, movingS: 7200, measuredOn: 201 });
    expect(raw.hikes[0].line).toEqual({
      fileId: 't1', source: 'recorded', startedAt: line.startedAt, endedAt: line.endedAt, bbox: line.bbox, heightsFrom: 'map', terrain: 2
    });
    expect(raw.hikes[0].gpx.match(/<trkpt/g)).toHaveLength(2);
    expect(raw.routes).toEqual([{ id: 'r1', name: 'Plan', source: 'imported', addedAt: 5, gpx: expect.stringContaining('<trkpt') }]);
  });

  it('has nothing of this phone’s own, and no deleted hike', () => {
    const line = trackOf({ id: 't1', uploaded: true, nextTryAt: 1, attempts: 2, visible: true });
    const h1 = walkOf({
      id: '1', owner: 'u1', pending: true, syncError: 'x', mapPictureCurrent: true, routeFirstWaiting: true, repairSent: { of: 'a', to: 1 },
      showEndsChosen: true, hideEndsChosen: true, lineRemoved: true, removedFile: 't0', leftPart: { from: null, to: 5, movedAt: 6, fileId: 't0' },
      lineKnown: true, notTaken: 'sharing', left: { title: '', notes: '', description: '', routeId: null, date: null, startedAt: null, finishedAt: null }
    }, line);
    h1.line = { ...h1.line!, part: { from: null, to: 5, movedAt: 6 }, partWaiting: true, untaken: true, refused: 'no', held: 'shared', needsFile: false };
    const raw = JSON.parse(file([h1, walkOf({ id: '2', deleted: true })], [line]));
    expect(raw.hikes).toHaveLength(1);
    for (const key of ['owner', 'pending', 'syncError', 'mapPictureCurrent', 'routeFirstWaiting', 'repairSent', 'showEndsChosen', 'hideEndsChosen', 'lineRemoved', 'removedFile', 'leftPart', 'lineKnown', 'notTaken', 'left', 'joinedTo', 'visible', 'trackId']) {
      expect(raw.hikes[0]).not.toHaveProperty(key);
    }
    expect(Object.keys(raw.hikes[0].line).sort()).toEqual(['bbox', 'endedAt', 'fileId', 'part', 'source', 'startedAt']);
  });

  it('says of a line whose points are not here what is known, with no GPX', () => {
    const [raw] = JSON.parse(file([walkOf({ id: '1' }, trackOf({ id: 't1' }))])).hikes;
    expect(raw).toMatchObject({ distanceM: 924, line: { fileId: 't1' } });
    expect(raw).not.toHaveProperty('gpx');
  });

  it('does not say that a recording with the map’s heights beside its own has them in its points', () => {
    const line = trackOf({ id: 't1', heightsFrom: 'map', terrain: 2, measuredOn: 201, mapHeights: [[1, 2]] });
    const [raw] = JSON.parse(file([walkOf({ id: '1' }, line)], [line])).hikes;
    expect(raw.measuredOn).toBe(201);
    expect(raw.line).not.toHaveProperty('heightsFrom');
    expect(raw.line).not.toHaveProperty('terrain');
  });

  it('is refused where a hike, its line or its figures are not as they should be', () => {
    const line = trackOf({ id: 't1' });
    const good = JSON.parse(file([walkOf({ id: '1', title: '' }, line)], [line]));
    expect(parse(JSON.stringify(good)).hikes).toHaveLength(1);
    const bad = [
      { line: 'x' }, { line: { ...good.hikes[0].line, fileId: '' } }, { line: { ...good.hikes[0].line, source: 'drawn' } },
      { line: { ...good.hikes[0].line, bbox: [1, 2] } }, { line: { ...good.hikes[0].line, startedAt: 'noon' } }, { distanceM: 'far' }, { measuredOn: 'x' }, { gpx: 7 }
    ];
    for (const over of bad) {
      expect(() => parse(JSON.stringify({ ...good, hikes: [{ ...good.hikes[0], ...over }] })), JSON.stringify(over)).toThrow('The file contains a malformed hike.');
    }
  });

  it('takes a hike with no route, name or line, as one whose line was deleted is, and the rest of the file with it', () => {
    const json = file([walkOf({ id: '1', title: ' ', routeId: null, line: null, notes: 'windy' }), walkOf({ id: '2', title: 'Kloof' })]);
    expect(parse(json).hikes).toMatchObject([{ id: '1', notes: 'windy', line: null }, { id: '2', title: 'Kloof' }]);
  });

  it('keeps a hike’s summary, without a second set of figures', () => {
    const summary: MeasuredSummary = {
      version: 1, planned: null, pace: null, passed: [], shape: [], routeLine: null, profile: null,
      actual: { distanceM: 5120, ascentM: 310, elapsedS: 7200, movingS: 6100, stoppedS: 1100 }
    };
    const [out] = parse(file([withSummary(h('1'), summary)])).hikes as Hike[];
    expect(out).toMatchObject({ distanceM: 5120, ascentM: 310, movingS: 6100 });
    expect(out.summary!.actual).toEqual({ elapsedS: 7200, stoppedS: 1100 });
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
    const file = async (hikes = [...get(journal.hikes).values()]) => io.serialize({ hikes, routeNotes: [], lines: (await io.collectLines(get(lines.wholeLines), get(journal.viewer), null)).lines });
    return { lines, journal, routes, io, seed, own, live, routeIds, file, measuredSummary };
  };
  // The modules' first load is slow, and no case's own.
  beforeAll(async () => { await load(); }, 60_000);
  /** An export of version 3 with these hikes and these lines in it. */
  const holding = async (hikes: OldHike[], tracks: SavedTrack[] = []) =>
    serializeOld({ hikes, routeNotes: [], lines: (await collectLines(tracks, null, null)).lines });
  const imported = (id: string, over: Partial<SavedTrack> = {}) => trackOf({ id, source: 'imported', ...over });

  it('an export and its import give the same hikes, lines and routes', async () => {
    const a = await load();
    await a.seed([hikeOf({ id: 'h1', trackId: 't1', title: 'Up' }), hikeOf({ id: 'h2', title: 'By hand' })], [trackOf({ id: 't1', name: 'Up', ...measure(trackOf()), measuredOn: 201, marks: [{ lon: 18.405, lat: -34, name: 'Spring' }] }), imported('r1', { name: 'Plan' })]);
    const [was, line, route] = [a.own('h1')!, get(a.lines.trackRecords).find((t) => t.id === 't1')!, get(a.routes.ownRouteRecords)[0]];
    const file = await a.file();

    const b = await load();
    expect(b.live()).toEqual([]);
    expect(await b.io.importFile(file, 'merge')).toEqual({ skipped: 0 });
    expect(b.live()).toEqual([['h1', 't1'], ['h2', null]]);
    expect(b.own('h1')).toMatchObject({ title: 'Up', distanceM: was.distanceM, ascentM: was.ascentM, movingS: was.movingS, measuredOn: 201, owner: null, pending: true, line: { fileId: 't1', source: 'recorded', bbox: was.line!.bbox, uploaded: false } });
    expect(get(b.lines.trackRecords).find((t) => t.id === 't1')).toMatchObject({ segments: line.segments, marks: line.marks });
    expect(get(b.routes.ownRouteRecords)).toMatchObject([{ id: 'r1', name: 'Plan', owner: null, pending: true, uploaded: false, addedAt: route.addedAt }]);
    // And it is all there when the app is opened again.
    const again = await load(false);
    expect([again.live(), again.routeIds()]).toEqual([[['h1', 't1'], ['h2', null]], ['r1']]);
    expect(get(again.lines.trackRecords).find((t) => t.id === 't1')!.segments).toEqual(line.segments);
  });

  it('a version 3 file is read through the moving rule', async () => {
    const a = await load();
    const json = await holding([hikeOf({ id: 'h1', trackId: 't1' })], [trackOf({ id: 't1' }), trackOf({ id: 'alone' }), imported('plan')]);
    expect(JSON.parse(json).version).toBe(3);
    await a.io.importFile(json, 'merge');
    expect([a.live(), a.routeIds()]).toEqual([[['alone', 'alone'], ['h1', 't1']], ['plan']]);
  });

  it('a recording in a version 3 file whose line a hike here has is not a second hike', async () => {
    const a = await load();
    await a.seed([hikeOf({ id: 'mine', trackId: 't1' })], [trackOf({ id: 't1' })]);
    await a.io.importFile(await holding([], [trackOf({ id: 't1' })]), 'merge');
    expect(a.live()).toEqual([['mine', 't1']]);
  });

  /** A version 4 file of one hike, `h1`, with the line `t1`. */
  const withLine = (over: Partial<Hike> = {}, line: Partial<SavedTrack> = {}, gpx = true): string => {
    const t = trackOf({ id: 't1', ...line });
    return serialize({ hikes: [walkOf({ id: 'h1', title: 'File', ...over }, t)], routeNotes: [], lines: gpx ? wholes(t) : [] });
  };
  const [EARLY, HERE, LATE] = ['2026-01-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z', '2026-07-01T00:00:00.000Z'];
  const OTHER: SavedTrack['segments'] = [[[18.4, -34, 90, 1000], [18.42, -34, 95, 2000], [18.43, -34, 99, 3000]]];
  const phone = async (line: Partial<SavedTrack> = {}, over: Partial<OldHike> = {}) => {
    const a = await load();
    await a.seed([hikeOf({ id: 'h1', trackId: 't1', title: 'Here', updatedAt: HERE, ...over })], [trackOf({ id: 't1', ...line })]);
    return a;
  };
  const line = (a: Awaited<ReturnType<typeof load>>, id = 't1') => get(a.lines.trackRecords).filter((t) => t.id === id);

  it.each(['merge', 'replace'] as const)('%s: what this phone knows of a hike with no line stays: that it had one, and that it waits to be deleted', async (mode) => {
    const a = await phone();
    await a.journal.applyServerHike({ ...a.own('h1')!, line: null, joinedTo: 'mine' });
    expect(a.own('h1')).toMatchObject({ lineKnown: true });
    await a.io.importFile(serialize({ hikes: [walkOf({ id: 'h1', title: 'File', updatedAt: LATE })], routeNotes: [] }), mode);
    expect(a.own('h1')).toMatchObject({ title: 'File', line: null, lineKnown: true, joinedTo: 'mine' });
  });

  it.each(['merge', 'replace'] as const)('%s: importing a hike already here by id does not double its line', async (mode) => {
    const a = await phone({ uploaded: true, visible: false, mapHeights: [[7, 8]], heightsFrom: 'map', terrain: 2, measuredOn: 201 });
    await a.io.importFile(await a.file(), mode);
    expect([a.live(), a.routeIds()]).toEqual([[['h1', 't1']], []]);
    // The very points that are here: nothing about them has changed.
    expect(line(a)).toMatchObject([{ uploaded: true, visible: false, mapHeights: [[7, 8]], heightsFrom: 'map', terrain: 2, measuredOn: 201 }]);
  });

  it('the points here are kept unless the file’s hike is the later and brings its own', async () => {
    const a = await phone({ uploaded: true });
    await a.io.importFile(withLine({ updatedAt: EARLY }, { segments: OTHER }), 'merge');
    expect(a.own('h1')!.title).toBe('Here');
    expect(line(a)[0].segments).toEqual(trackOf().segments);
    await a.io.importFile(withLine({ updatedAt: LATE }, {}, false), 'merge');
    expect(a.own('h1')).toMatchObject({ title: 'File', line: { fileId: 't1', uploaded: true } });
    expect(line(a)[0].segments).toEqual(trackOf().segments);
    expect(line(a)[0].needsFile).toBeFalsy();
    await a.io.importFile(withLine({ updatedAt: LATE, notes: 'again' }, { segments: OTHER }), 'merge');
    expect(line(a)).toMatchObject([{ segments: OTHER, uploaded: false }]);
    expect(line(await load(false))[0].segments).toEqual(OTHER);
  });

  it('a line that is here without its points takes the file’s, whichever hike is the later', async () => {
    const a = await phone({ segments: [], needsFile: true, uploaded: true });
    await a.io.importFile(withLine({ updatedAt: EARLY }), 'merge');
    expect(a.own('h1')!.title).toBe('Here');
    expect(line(a)[0].segments).toEqual(trackOf().segments);
    expect(line(a)[0].needsFile).toBeFalsy();
  });

  it('figures are replaced only by better measured ones, whichever hike is the later', async () => {
    const a = await phone({ measuredOn: 201, distanceM: 900 });
    await a.io.importFile(withLine({ updatedAt: LATE }, { measuredOn: 101, distanceM: 800 }), 'merge');
    expect(a.own('h1')).toMatchObject({ title: 'File', distanceM: 900, measuredOn: 201 });
    await a.io.importFile(withLine({ updatedAt: EARLY, title: 'Old' }, { measuredOn: 301, distanceM: 950 }), 'merge');
    expect(a.own('h1')).toMatchObject({ title: 'File', distanceM: 950, measuredOn: 301, pending: true });
  });

  it('a hike whose line was not on the phone that wrote the file has it still to download', async () => {
    const a = await load();
    expect(await a.io.importFile(withLine({}, {}, false), 'merge')).toEqual({ skipped: 0 });
    expect(a.own('h1')).toMatchObject({ distanceM: 924, line: { fileId: 't1', needsFile: true, uploaded: false } });
    // As one whose GPX cannot be read, which is said.
    const b = await load();
    const broken = JSON.parse(withLine());
    broken.hikes[0].gpx = 'not gpx';
    expect(await b.io.importFile(JSON.stringify(broken), 'merge')).toEqual({ skipped: 1 });
    expect(b.own('h1')).toMatchObject({ title: 'File', line: { needsFile: true } });
  });

  it('a line that is another hike’s here, or another account’s, is not given to the file’s hike', async () => {
    const a = await load();
    await a.seed([hikeOf({ id: 'mine', trackId: 't1' })], [trackOf({ id: 't1' }), imported('r1', { owner: 'u2' })]);
    await a.io.importFile(withLine({}, { segments: OTHER }), 'merge');
    await a.io.importFile(serialize({ hikes: [walkOf({ id: 'h2', title: 'W' }, imported('r1'))], routeNotes: [], lines: wholes(imported('r1', { segments: OTHER })) }), 'merge');
    expect([a.live(), a.routeIds()]).toEqual([[['h1', null], ['h2', null], ['mine', 't1']], ['r1']]);
    for (const id of ['t1', 'r1']) expect(line(a, id)[0].segments).toEqual(trackOf().segments);
  });

  it('a hike deleted here is not brought back by a version 4 file, nor its points', async () => {
    const a = await load();
    await a.seed([hikeOf({ id: 'h1', deleted: true })]);
    await a.io.importFile(withLine({ updatedAt: '2030-01-01T00:00:00.000Z' }), 'merge');
    expect([a.live(), a.routeIds()]).toEqual([[], []]);
    expect(await (await import('./db')).getAllPoints()).toEqual([]);
  });

  it('of two hikes with one line in the file, the one made for the recording gives way', async () => {
    const a = await load();
    const t = trackOf({ id: 't1' });
    await a.io.importFile(serialize({ hikes: [walkOf({ id: 't1' }, t), walkOf({ id: 'own' }, t)], routeNotes: [], lines: wholes(t) }), 'merge');
    expect(a.live()).toEqual([['own', 't1'], ['t1', null]]);
  });

  it('a route deleted here whose line the file’s hike has is not then deleted on the account, and the line with it', async () => {
    const a = await load();
    a.journal.viewer.set('u1');
    await a.seed([], [imported('t1', { owner: 'u1', uploaded: true })]);
    await a.routes.deleteRoute('t1');
    await a.io.importFile(withLine(), 'merge');
    expect(a.live()).toEqual([['h1', 't1']]);
    expect(get(a.routes.ownRouteRecords)).toMatchObject([{ id: 't1', deleted: true, pending: false }]);
  });

  describe.each(['merge', 'replace'] as const)('%s: a later hike in the file with another line', (mode) => {
    const kept = async (json: string, skipped = 0) => {
      const a = await phone({ measuredOn: 201, distanceM: 900, uploaded: true });
      expect(await a.io.importFile(json, mode)).toEqual({ skipped });
      for (const at of [a, await load(false)]) {
        expect(at.own('h1')).toMatchObject({ title: 'File', updatedAt: LATE, pending: true, distanceM: 900, measuredOn: 201, line: { fileId: 't1', uploaded: true } });
        expect(line(at)).toMatchObject([{ segments: trackOf().segments }]);
      }
    };
    it('that has no GPX keeps the line here, with its figures and points', () => kept(withLine({ updatedAt: LATE }, { id: 't2' }, false)));

    it('whose GPX cannot be read keeps the line here', async () => {
      const broken = JSON.parse(withLine({ updatedAt: LATE }, { id: 't2' }));
      broken.hikes[0].gpx = 'not gpx';
      await kept(JSON.stringify(broken), 1);
    });

    it('that another hike or a route here has keeps the line here, and so do they', async () => {
      for (const gpx of [true, false]) {
        const a = await load();
        await a.seed([hikeOf({ id: 'h1', trackId: 't1', updatedAt: HERE }), hikeOf({ id: 'h2', trackId: 't2', updatedAt: HERE }), hikeOf({ id: 'h3', trackId: 't3', updatedAt: HERE })],
          [trackOf({ id: 't1' }), trackOf({ id: 't2' }), trackOf({ id: 't3' }), imported('r1')]);
        const [t2, r1] = [trackOf({ id: 't2', segments: OTHER }), imported('r1', { segments: OTHER })];
        await a.io.importFile(serialize({
          hikes: [walkOf({ id: 'h1', title: 'File', updatedAt: LATE }, t2), walkOf({ id: 'h2', updatedAt: HERE }, trackOf({ id: 't2' })), walkOf({ id: 'h3', title: 'File', updatedAt: LATE }, r1)],
          routeNotes: [], lines: gpx ? wholes(r1) : []
        }), mode);
        expect([a.live(), a.routeIds()]).toEqual([[['h1', 't1'], ['h2', 't2'], ['h3', 't3']], ['r1']]);
        expect([a.own('h1')!.title, a.own('h3')!.title]).toEqual(['File', 'File']);
        for (const id of ['t1', 't2', 't3', 'r1']) expect(line(a, id)[0].segments).toEqual(trackOf().segments);
      }
    });

    it('that another hike here has, which is not in the file, keeps the line here', async () => {
      const a = await load();
      await a.seed([hikeOf({ id: 'h1', trackId: 't1', updatedAt: HERE }), hikeOf({ id: 'h2', trackId: 't2', updatedAt: HERE })], [trackOf({ id: 't1' }), trackOf({ id: 't2' })]);
      await a.io.importFile(withLine({ updatedAt: LATE }, { id: 't2' }, false), mode);
      expect(a.live()).toEqual(mode === 'merge' ? [['h1', 't1'], ['h2', 't2']] : [['h1', 't1']]);
      expect(line(a)[0].segments).toEqual(trackOf().segments);
    });

    it('whose points are here takes it where its own are not and the hike that has them is going', async () => {
      const a = await load();
      await a.seed([hikeOf({ id: 'h1', trackId: 't1', updatedAt: HERE }), hikeOf({ id: 'h2', trackId: 't2', updatedAt: HERE })],
        [trackOf({ id: 't1', segments: [], needsFile: true, uploaded: true }), trackOf({ id: 't2' })]);
      await a.io.importFile(withLine({ updatedAt: LATE }, { id: 't2' }, false), mode);
      // Merged, the other hike stays, and so does its line.
      expect(a.live()).toEqual(mode === 'merge' ? [['h1', 't1'], ['h2', 't2']] : [['h1', 't2']]);
      expect(line(a, 't2')[0].segments).toEqual(trackOf().segments);
      expect((await (await import('./db')).getAllPoints()).map((p) => p.id)).toEqual(['t2']);
    });

    it('that it brings takes it', async () => {
      const a = await phone();
      await a.io.importFile(withLine({ updatedAt: LATE }, { id: 't2', segments: OTHER }), mode);
      expect(a.live()).toEqual([['h1', 't2']]);
      expect(line(a, 't2')[0].segments).toEqual(OTHER);
    });

    it('that a hike kept as it is turns out to have keeps the line here too', async () => {
      const a = await load();
      await a.seed([hikeOf({ id: 'h1', trackId: 't1', updatedAt: HERE }), hikeOf({ id: 'h2', trackId: 't2', updatedAt: HERE })], [trackOf({ id: 't1' }), trackOf({ id: 't2' })]);
      // h2 cannot have t9, so it still has the t2 that the file gives h1.
      const t2 = trackOf({ id: 't2', segments: OTHER });
      await a.io.importFile(serialize({ hikes: [walkOf({ id: 'h1', updatedAt: LATE }, t2), walkOf({ id: 'h2', updatedAt: LATE }, trackOf({ id: 't9' }))], routeNotes: [], lines: wholes(t2) }), mode);
      expect(a.live()).toEqual([['h1', 't1'], ['h2', 't2']]);
      for (const id of ['t1', 't2']) expect(line(a, id)[0].segments).toEqual(trackOf().segments);
    });
  });

  describe('with a part of its recording', () => {
    const PART = { from: null, to: min(7), movedAt: 5 };
    /** A phone with a hike of twelve points, `part` of them the hike. */
    const walked = async (part?: LinePart, over: Partial<Hike> = {}) => {
      const a = await load();
      await a.seed([hikeOf({ id: 'h1', trackId: 't1', title: 'Up', updatedAt: HERE, startedAt: new Date(min(0)).toISOString(), finishedAt: new Date(min(11)).toISOString() })],
        [trackOf({ id: 't1', segments: twelve().segments, ...measure(twelve()) })]);
      const h = a.own('h1')!;
      const { distanceM, ascentM, movingS } = a.lines.measure(cutTo(twelve(), part));
      await a.journal.applyServerHike({ ...(part ? trimmed(h, part) : h), distanceM, ascentM, movingS, ...over });
      return a;
    };
    const shown = (a: Awaited<ReturnType<typeof load>>) => line(a)[0].segments.flat().length;
    const stored = async () => (await (await import('./db')).getAllPoints())[0].segments.flat().length;

    it('the file has the whole recording and its marks, and reads back the same', async () => {
      const a = await walked(PART);
      const [was, file] = [a.own('h1')!, await a.file()];
      const raw = JSON.parse(file);
      expect(raw.version).toBe(5);
      expect(raw.hikes[0].gpx.match(/<trkpt/g)).toHaveLength(12);
      expect(raw.hikes[0].line).toMatchObject({ part: PART, endedAt: min(7) });
      expect(raw.hikes[0].line).not.toHaveProperty('partWaiting');
      const b = await load();
      expect(await b.io.importFile(file, 'merge')).toEqual({ skipped: 0 });
      const { distanceM, ascentM, movingS, startedAt, finishedAt } = was;
      expect(b.own('h1')).toMatchObject({
        distanceM, ascentM, movingS, startedAt, finishedAt, line: { part: PART, startedAt: min(0), endedAt: min(7), bbox: was.line!.bbox, partWaiting: true }
      });
      expect([shown(b), await stored()]).toEqual([8, 12]);
      const again = await load(false);
      expect([shown(again), again.own('h1')!.line!.part]).toEqual([8, PART]);
    });

    it('a part that makes no sense is refused with its hike, and never read as the whole', async () => {
      const good = JSON.parse(await (await walked(PART)).file());
      const b = await load();
      for (const part of ['x', 7, [], {}, { from: null }, { from: null, to: 'noon', movedAt: 1 }, { from: null, to: min(7) }, { from: null, to: min(7), movedAt: 'x' },
        { from: min(7), to: min(3), movedAt: 1 }, { from: null, to: 9e15, movedAt: 1 }, { from: null, to: min(7), movedAt: 9e15 }]) {
        const bad = JSON.stringify({ ...good, hikes: [{ ...good.hikes[0], line: { ...good.hikes[0].line, part } }] });
        await expect(b.io.importFile(bad, 'merge'), JSON.stringify(part)).rejects.toThrow('The file contains a malformed hike.');
      }
      expect(b.live()).toEqual([]);
    });

    it('the photos here are pinned to the part that comes', async () => {
      const file = await (await walked(PART, { updatedAt: LATE })).file();
      const a = await walked();
      const photos = await import('../photos/store');
      const blob = new Blob([new Uint8Array([1])], { type: 'image/jpeg' });
      const add = (n: number) => photos.addPhoto('h1', { full: blob, thumb: blob, width: 4, height: 3, takenAt: null, place: null }, { lon: point(n)[0], lat: point(n)[1], alongM: n * 100 });
      const [on, off] = [await add(3), await add(11)];
      await a.io.importFile(file, 'merge');
      const pin = (id: string) => get(photos.photoRecords).find((p) => p.id === id)!.pin;
      expect(pin(on.id)!.lat).toBeCloseTo(point(3)[1], 6);
      expect(pin(off.id)).toBeNull();
    });

    describe('of which nothing is left by its marks', () => {
      const NOTHING = { from: min(50), to: null, movedAt: 9 };
      const empty = async (updatedAt: string) => {
        const raw = JSON.parse(await (await walked(PART, { updatedAt, visibility: 'PUBLIC', shareConfirmed: true })).file());
        raw.hikes[0].line.part = NOTHING;
        raw.hikes[0].summary = {
          version: 1, planned: null, pace: 1, passed: [{ name: 'Hut', kind: 'hut', at: min(3) }], shape: [[[18.4, -34], [18.41, -34]]], routeLine: null,
          profile: [{ distanceM: 0, elevationM: 1 }], actual: { elapsedS: 60, stoppedS: 0 }
        };
        return JSON.stringify(raw);
      };

      const NO_LINE = { line: null, distanceM: null, ascentM: null, movingS: null, visible: false };
      const MODES = [['merge', EARLY], ['merge', LATE], ['replace', EARLY], ['replace', LATE]] as const;
      const points = async () => (await import('./db')).getAllPoints();

      it('one that is not here comes without its line, and its points are not kept', async () => {
        const file = await empty(LATE);
        const a = await load();
        expect(await a.io.importFile(file, 'merge')).toEqual({ skipped: 1 });
        expect(a.own('h1')).toMatchObject({ title: 'Up', visibility: 'PUBLIC', line: null, visible: false });
        expect(a.own('h1')).not.toHaveProperty('measuredOn');
        expect(a.own('h1')!.summary).toMatchObject({ shape: [], profile: null, passed: [] });
        expect(a.own('h1')!.summary).not.toHaveProperty('part');
        expect(await points()).toEqual([]);
      });

      it.each(MODES)('one that is here with no line has none after: %s, %s', async (mode, updatedAt) => {
        const file = await empty(updatedAt);
        const a = await load();
        await a.journal.applyServerHike(walkOf({ id: 'h1', title: 'Here', visibility: 'FRIENDS', shareConfirmed: true, updatedAt: HERE }));
        expect(a.own('h1')).toMatchObject(NO_LINE);
        expect(await a.io.importFile(file, mode)).toEqual({ skipped: 1 });
        const files = mode === 'replace' || updatedAt === LATE;
        // All else is as the mode says.
        expect(a.own('h1')).toMatchObject({ line: null, visible: false, title: files ? 'Up' : 'Here', visibility: files ? 'PUBLIC' : 'FRIENDS' });
        expect(await points()).toEqual([]);
      });

      it.each(MODES)('one that is here with a line keeps it just as it is: %s, %s', async (mode, updatedAt) => {
        for (const part of [PART, undefined]) {
          const file = await empty(updatedAt);
          const a = await walked(part);
          const { line: was, startedAt, finishedAt, distanceM, ascentM, movingS, summary } = a.own('h1')!;
          expect(await a.io.importFile(file, mode)).toEqual({ skipped: 1 });
          expect(a.own('h1')!.line).toEqual(was);
          expect(a.own('h1')).toMatchObject({ startedAt, finishedAt, distanceM, ascentM, movingS });
          expect(a.own('h1')!.summary).toEqual(summary);
          expect([shown(a), await stored()]).toEqual([part ? 8 : 12, 12]);
        }
      });

      it('a line that is here without its points is not given those of the file', async () => {
        const file = await empty(LATE);
        const a = await load();
        const away = trackOf({ id: 't1', needsFile: true, segments: [] });
        await a.journal.applyServerHike(walkOf({ id: 'h1', updatedAt: HERE }, away));
        const was = a.own('h1')!.line;
        await a.io.importFile(file, 'merge');
        expect(a.own('h1')!.line).toEqual(was);
        expect(await points()).toEqual([]);
      });
    });

    it('a recording’s own hike that a file brings has the join look again, and one that was here does not', async () => {
      const file = await (await walked()).file();
      const b = await load();
      const { getMeta, setMeta } = await import('./db');
      await setMeta('joined:none', true);
      await b.io.importFile(file, 'merge');
      expect(b.own('h1')!.line!.fileId).toBe('t1');
      // Not its recording's own: nothing to join it to.
      expect(await getMeta('joined:none')).toBe(true);
      const own = JSON.parse(file);
      own.hikes[0].id = own.hikes[0].line.fileId = 't9';
      await b.io.importFile(JSON.stringify(own), 'merge');
      expect(b.own('t9')!.line!.fileId).toBe('t9');
      expect(await getMeta('joined:none')).toBe(false);
      await setMeta('joined:none', true);
      await b.io.importFile(JSON.stringify(own), 'merge');
      expect(await getMeta('joined:none')).toBe(true);
    });

    it('a version 4 file reads as it did', async () => {
      const file = JSON.parse(await (await walked()).file());
      const b = await load();
      await b.io.importFile(JSON.stringify({ ...file, version: 4 }), 'merge');
      expect(b.own('h1')!.line).not.toHaveProperty('part');
      expect(shown(b)).toBe(12);
    });

    it.each([[EARLY, 'Up'], [LATE, 'File']])('of two sets of marks of one hike the later is taken, with all that goes with it, whichever hike is the later: %s', async (updatedAt, title) => {
      const [inFile, here] = [{ from: null, to: min(7), movedAt: 5 }, { from: null, to: min(4), movedAt: 9 }];
      const file = async (part: LinePart | undefined, updatedAt: string) => (await walked(part, { updatedAt, title: 'File' })).file();
      const get4 = (a: Awaited<ReturnType<typeof load>>) => { const x = a.own('h1')!; return [x.title, shown(a), x.finishedAt, Math.round(x.distanceM! / 100), x.line!.endedAt, x.line!.part?.movedAt]; };
      const at = (n: number) => new Date(min(n)).toISOString();
      const older = await file(inFile, updatedAt);
      const a = await walked(here);
      await a.io.importFile(older, 'merge');
      expect(get4(a), updatedAt).toEqual([title, 5, at(4), 4, min(4), 9]);
      const newer = await file(here, updatedAt);
      const b = await walked(inFile);
      await b.io.importFile(newer, 'merge');
      expect(get4(b), updatedAt).toEqual([title, 5, at(4), 4, min(4), 9]);
      // A file from before there were marks undoes none.
      const none = await file(undefined, updatedAt);
      const c = await walked(inFile);
      await c.io.importFile(none, 'merge');
      expect(get4(c), updatedAt).toEqual([title, 8, at(7), 7, min(7), 5]);
      expect(await stored()).toBe(12);
    });

    it('Replace never makes the hike wider than it is here: against a file’s wider marks, or none, those here stay as they are', async () => {
      const here = { from: null, to: min(4), movedAt: 9 };
      for (const part of [PART, { ...PART, movedAt: 20 }, undefined]) {
        const file = await (await walked(part)).file();
        const a = await walked(here);
        const was = a.own('h1')!;
        await a.io.importFile(file, 'replace');
        const h = a.own('h1')!;
        expect([shown(a), h.line!.part, h.line!.endedAt]).toEqual([5, here, min(4)]);
        // All that is of the part is as it was here, not the file's of more.
        expect([h.distanceM, h.ascentM, h.movingS, h.startedAt, h.finishedAt]).toEqual([was.distanceM, was.ascentM, was.movingS, was.startedAt, was.finishedAt]);
        expect(await stored()).toBe(12);
      }
    });

    it('Replace takes what the file cut off: the narrower of the two at each end, said later than both', async () => {
      const at = (n: number) => new Date(min(n)).toISOString();
      for (const [inFile, here, first, last] of [
        [{ from: null, to: min(4), movedAt: 5 }, { from: null, to: min(7), movedAt: 9 }, 0, 4],
        [{ from: min(2), to: null, movedAt: 5 }, { from: null, to: min(7), movedAt: 9 }, 2, 7],
        [{ from: min(2), to: min(9), movedAt: 20 }, { from: min(1), to: min(7), movedAt: 9 }, 2, 7]
      ] as const) {
        const file = await (await walked(inFile)).file();
        const a = await walked(here);
        await a.io.importFile(file, 'replace');
        const h = a.own('h1')!;
        const { distanceM, ascentM, movingS } = a.lines.measure(cutTo(twelve(), { from: min(first), to: min(last) }));
        expect([shown(a), h.line!.startedAt, h.line!.endedAt]).toEqual([last - first + 1, min(first), min(last)]);
        expect(h.line!.part).toMatchObject({ from: first === 0 ? null : min(first), to: min(last) });
        expect([h.startedAt, h.finishedAt, h.distanceM, h.ascentM, h.movingS]).toEqual([at(first), at(last), distanceM, ascentM, movingS]);
        // Later than the marks that were here and the file's, or the account would bring the wider back.
        expect(h.line).toMatchObject({ partWaiting: true });
        expect(h.line!.part!.movedAt).toBeGreaterThan(Math.max(inFile.movedAt, here.movedAt));
      }
    });

    it('Replace with a file that has marks, where the hike here has none, takes them', async () => {
      const file = await (await walked(PART)).file();
      const a = await walked();
      await a.io.importFile(file, 'replace');
      expect([shown(a), a.own('h1')!.line!.part, a.own('h1')!.line!.endedAt]).toEqual([8, PART, min(7)]);
    });

    it('marks at the same ends keep the later time they were moved', async () => {
      const whole = { from: null, to: null, movedAt: 9 };
      for (const [inFile, here, mode] of [[PART, { ...PART, movedAt: 9 }, 'replace'], [undefined, whole, 'replace'], [undefined, whole, 'merge']] as const) {
        const file = await (await walked(inFile, { updatedAt: LATE })).file();
        const a = await walked(here);
        await a.io.importFile(file, mode);
        expect(a.own('h1')!.line!.part, mode).toEqual(here);
      }
    });

    it('better figures of another part are not taken for this one’s', async () => {
      const file = await (await walked(undefined, { measuredOn: 301 })).file();
      const a = await walked(PART);
      const { distanceM } = a.own('h1')!;
      await a.io.importFile(file, 'merge');
      expect(a.own('h1')).toMatchObject({ distanceM });
    });

    it('a file from before hikes had lines leaves the marks of the hike here', async () => {
      const json = await holding([hikeOf({ id: 'h1', trackId: 't1', title: 'Old', updatedAt: LATE, startedAt: new Date(min(0)).toISOString(), finishedAt: new Date(min(11)).toISOString() })],
        [trackOf({ id: 't1', segments: twelve().segments })]);
      const a = await walked(PART);
      const { distanceM } = a.own('h1')!;
      await a.io.importFile(json, 'merge');
      expect(a.own('h1')).toMatchObject({ title: 'Old', distanceM, finishedAt: new Date(min(7)).toISOString(), line: { part: PART, endedAt: min(7) } });
      expect([shown(a), await stored()]).toEqual([8, 12]);
    });
  });

  it('another account’s hike is not filled from a file', async () => {
    const a = await phone({ segments: [], needsFile: true, uploaded: true, owner: 'u2' }, { owner: 'u2' });
    await a.io.importFile(withLine({ updatedAt: LATE }), 'merge');
    expect(a.own('h1')).toMatchObject({ title: 'Here', owner: 'u2', line: { needsFile: true } });
    expect(await (await import('./db')).getAllPoints()).toEqual([]);
  });

  it('a line filled from a file has its bounds from the points, where they were not known', async () => {
    const none: SavedTrack['bbox'] = [Infinity, Infinity, -Infinity, -Infinity];
    const a = await phone({ segments: [], needsFile: true, uploaded: true, bbox: none });
    await a.io.importFile(withLine({ updatedAt: EARLY }), 'merge');
    expect(a.own('h1')!.line!.bbox).toEqual([18.4, -34, 18.41, -34]);
    const b = await load();
    await b.io.importFile(withLine({}, { bbox: none }), 'merge');
    expect(b.own('h1')!.line!.bbox).toEqual([18.4, -34, 18.41, -34]);
  });

  it.each(['startedAt', 'endedAt'])('a line whose %s is no time there can be is taken without that time', async (key) => {
    const json = JSON.parse(withLine({ updatedAt: LATE }));
    json.hikes[0].line[key] = 1e300;
    const a = await load();
    expect(await a.io.importFile(JSON.stringify(json), 'merge')).toEqual({ skipped: 0 });
    expect(a.own('h1')).toMatchObject({ title: 'File', line: { fileId: 't1', [key]: null, needsFile: false } });
    expect(line(a)[0].segments).toEqual(trackOf().segments);
    const b = await phone();
    await b.io.importFile(JSON.stringify(json), 'merge');
    expect(line(b)).toMatchObject([{ segments: trackOf().segments, startedAt: trackOf().startedAt, endedAt: trackOf().endedAt }]);
  });

  it('Replace deletes the lines of hikes it removes', async () => {
    const a = await load();
    await a.seed([hikeOf({ id: 'h1', trackId: 't1' }), hikeOf({ id: 'h2', trackId: 't2' })], [trackOf({ id: 't1' }), trackOf({ id: 't2' }), imported('r1')]);
    await a.io.importFile(withLine(), 'replace');
    expect([a.live(), a.routeIds()]).toEqual([[['h1', 't1']], ['r1']]);
    expect((await (await import('./db')).getAllPoints()).map((p) => p.id).sort()).toEqual(['r1', 't1']);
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
    expect(await a.io.importFile(serializeOld({ hikes: [], routeNotes: [] }), 'merge')).toEqual({ skipped: 0 });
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
    const json = serializeOld({ hikes: [o('1', { summary })], routeNotes: [] });
    expect(parseOld(json).hikes[0].summary).toEqual(summary);
  });

  it('a summary that is not a version 1 object is dropped, the hike kept', () => {
    for (const bad of [null, 'x', 7, [], {}, { ...summary, version: 2 }]) {
      const json = serializeOld({ hikes: [o('1', { summary: bad as unknown as MeasuredSummary })], routeNotes: [] });
      const [out] = parseOld(json).hikes;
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
