import type { Hike } from '$lib/data/types';
import type { SavedTrack } from '$lib/tracks/store';

/** A hike logged by hand, with no line, unless said otherwise. */
export function hikeOf(partial: Partial<Hike> = {}): Hike {
  return {
    id: 'hike', routeId: null, title: 'A walk', description: '', hideEnds: false, trackId: null, date: '2026-12-01', notes: '',
    visibility: 'PRIVATE', notesVisibility: 'PRIVATE', startedAt: null, finishedAt: null,
    updatedAt: '2026-12-01T12:00:00.000Z', deleted: false, owner: null, pending: false, ...partial
  };
}

const START = Date.parse('2026-12-01T08:00:00Z');
const END = Date.parse('2026-12-01T10:00:00Z');

/** A whole recording, with times and two points, unless said otherwise. */
export function trackOf(partial: Partial<SavedTrack> = {}): SavedTrack {
  return {
    id: 'track', name: 'A track', source: 'recorded', marks: [],
    segments: [[[18.4, -34, 100, START], [18.41, -34, 120, END]]],
    addedAt: END, distanceM: 924, ascentM: 20, startedAt: START, endedAt: END, bbox: [18.4, -34, 18.41, -34],
    visible: false, movingS: 7200, updatedAt: '2026-12-01T10:00:00.000Z', deleted: false, owner: null, pending: false,
    uploaded: false, ...partial
  };
}

/** One case of the moving rule, as plain data: the server's move is run on the same ones. */
export interface Case {
  name: string;
  hikes: Hike[];
  tracks: SavedTrack[];
  /** Ids of deleted things, besides the deleted hikes above. */
  tombstones: string[];
  expected: {
    /** The live hikes, newest first, each with the id of its line. */
    hikes: { id: string; line: string | null }[];
    routes: string[];
    /** Ids of the tracks a hike is made for, which are the new hikes' ids too. */
    adopt: string[];
    pair: { hikeId: string; trackId: string }[];
    unread: number;
  };
}

const NOTHING: Case['expected'] = { hikes: [], routes: [], adopt: [], pair: [], unread: 0 };

/** The rows of "Moving what exists" in the design of 30 December 2026, in its order; a row of two halves is two cases. */
export const CASES: Case[] = [
  {
    name: 'a recorded track a live hike points at is its line',
    hikes: [hikeOf({ id: 'h1', trackId: 't1' })],
    tracks: [trackOf({ id: 't1' })],
    tombstones: [],
    expected: { ...NOTHING, hikes: [{ id: 'h1', line: 't1' }] }
  },
  {
    name: 'an imported track a live hike points at is its line',
    hikes: [hikeOf({ id: 'h1', trackId: 't1' })],
    tracks: [trackOf({ id: 't1', source: 'imported' })],
    tombstones: [],
    expected: { ...NOTHING, hikes: [{ id: 'h1', line: 't1' }] }
  },
  {
    name: 'a recorded track no hike points at becomes a hike',
    hikes: [],
    tracks: [trackOf({ id: 't1' })],
    tombstones: [],
    expected: { ...NOTHING, adopt: ['t1'] }
  },
  {
    name: 'an imported track no hike points at is a route to follow',
    hikes: [],
    tracks: [trackOf({ id: 't1', source: 'imported' })],
    tombstones: [],
    expected: { ...NOTHING, routes: ['t1'] }
  },
  {
    name: 'a hike with no line and its recording, split by "ended earlier", are one hike',
    hikes: [hikeOf({ id: 'h1', startedAt: '2026-12-01T08:00:00Z', finishedAt: '2026-12-01T09:00:00Z' })],
    tracks: [trackOf({ id: 't1' })],
    tombstones: [],
    expected: { ...NOTHING, hikes: [{ id: 'h1', line: null }], pair: [{ hikeId: 'h1', trackId: 't1' }] }
  },
  {
    name: 'of two hikes on one track the older takes the line',
    hikes: [
      hikeOf({ id: 'newer', trackId: 't1', startedAt: '2026-12-02T08:00:00Z', finishedAt: '2026-12-02T10:00:00Z' }),
      hikeOf({ id: 'older', trackId: 't1', startedAt: '2026-12-01T08:00:00Z', finishedAt: '2026-12-01T10:00:00Z' })
    ],
    tracks: [trackOf({ id: 't1' })],
    tombstones: [],
    expected: { ...NOTHING, hikes: [{ id: 'newer', line: null }, { id: 'older', line: 't1' }] }
  },
  {
    name: 'a live recording whose hike was deleted becomes a new hike',
    hikes: [hikeOf({ id: 'h1', trackId: 't1', date: null, deleted: true })],
    tracks: [trackOf({ id: 't1' })],
    tombstones: [],
    expected: { ...NOTHING, adopt: ['t1'] }
  },
  {
    name: 'a deleted track stays deleted',
    hikes: [],
    tracks: [trackOf({ id: 't1', deleted: true, segments: [] }), trackOf({ id: 't2', source: 'imported', deleted: true, segments: [] })],
    tombstones: [],
    expected: NOTHING
  },
  {
    name: 'a tombstone under the track’s own id keeps it from becoming a hike',
    hikes: [hikeOf({ id: 't1', trackId: 't1', date: null, deleted: true })],
    tracks: [trackOf({ id: 't1' }), trackOf({ id: 't2' })],
    tombstones: ['t2'],
    expected: NOTHING
  },
  {
    name: 'a hike whose track is missing or deleted has no line',
    hikes: [hikeOf({ id: 'h2', trackId: 'gone', date: '2026-12-02' }), hikeOf({ id: 'h1', trackId: 't1' })],
    tracks: [trackOf({ id: 't1', deleted: true, segments: [] })],
    tombstones: [],
    expected: { ...NOTHING, hikes: [{ id: 'h2', line: null }, { id: 'h1', line: null }] }
  }
];
