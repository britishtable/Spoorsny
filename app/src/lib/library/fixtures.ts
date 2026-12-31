import type { SavedTrack } from '$lib/tracks/store';
import type { OldHike } from './move';

/** A hike as before the move: logged by hand, with no line, unless said otherwise. */
export function hikeOf(partial: Partial<OldHike> = {}): OldHike {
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
  hikes: OldHike[];
  tracks: SavedTrack[];
  /** Ids of deleted things, besides the deleted hikes above. */
  tombstones: string[];
  expected: {
    /** The live hikes, newest first, each with the id of its line. */
    hikes: { id: string; line: string | null }[];
    routes: string[];
    /** The tracks a hike is made for, by id, which is the new hike's id too, and the day it is dated. */
    adopt: { id: string; date: string }[];
    pair: { hikeId: string; trackId: string }[];
    unread: number;
  };
}

const NOTHING: Case['expected'] = { hikes: [], routes: [], adopt: [], pair: [], unread: 0 };

/** A hike with its times and no line, and a recording, both of 21 December 2026 (UTC times). */
const timedHike = (id: string, from: string, to: string, date = '2026-12-21') =>
  hikeOf({ id, date, startedAt: `2026-12-21T${from}Z`, finishedAt: `2026-12-21T${to}Z` });
const recording = (id: string, from: string, to: string) =>
  trackOf({ id, startedAt: Date.parse(`2026-12-21T${from}Z`), endedAt: Date.parse(`2026-12-21T${to}Z`) });

/** The rows of "Moving what exists" in the design of 30 December 2026, in its order; a row of two halves is two cases. Then the rule's finer points. */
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
    expected: { ...NOTHING, adopt: [{ id: 't1', date: '2026-12-01' }] }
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
    name: 'a hike made for a recording never takes the line from the hiker’s own hike, and is then not listed',
    hikes: [
      hikeOf({ id: 'a-track', trackId: 'a-track', startedAt: '2026-12-01T08:00:00Z', finishedAt: '2026-12-01T10:00:00Z' }),
      hikeOf({ id: 'own', trackId: 'a-track', startedAt: '2026-12-01T08:00:00Z', finishedAt: '2026-12-01T10:00:00Z' })
    ],
    tracks: [trackOf({ id: 'a-track' })],
    tombstones: [],
    expected: { ...NOTHING, hikes: [{ id: 'own', line: 'a-track' }] }
  },
  {
    name: 'a hike made for a recording gives way to the older of two others, and even to one walked later',
    hikes: [
      hikeOf({ id: 't1', trackId: 't1', startedAt: '2026-12-01T08:00:00Z', finishedAt: '2026-12-01T10:00:00Z' }),
      hikeOf({ id: 'newer', trackId: 't1', startedAt: '2026-12-03T08:00:00Z', finishedAt: '2026-12-03T10:00:00Z' }),
      hikeOf({ id: 'older', trackId: 't1', startedAt: '2026-12-02T08:00:00Z', finishedAt: '2026-12-02T10:00:00Z' })
    ],
    tracks: [trackOf({ id: 't1' })],
    tombstones: [],
    expected: { ...NOTHING, hikes: [{ id: 'newer', line: null }, { id: 'older', line: 't1' }] }
  },
  {
    name: 'a hike made for a recording has its line, and is listed, once the other hike on it is deleted',
    hikes: [hikeOf({ id: 't1', trackId: 't1' }), hikeOf({ id: 'own', trackId: 't1', date: null, deleted: true })],
    tracks: [trackOf({ id: 't1' })],
    tombstones: [],
    expected: { ...NOTHING, hikes: [{ id: 't1', line: 't1' }] }
  },
  {
    name: 'a hike made for a recording is not listed beside the hiker’s own hike when their track is deleted',
    hikes: [hikeOf({ id: 't1', trackId: 't1' }), hikeOf({ id: 'own', trackId: 't1' })],
    tracks: [trackOf({ id: 't1', deleted: true, segments: [] })],
    tombstones: [],
    expected: { ...NOTHING, hikes: [{ id: 'own', line: null }] }
  },
  {
    name: 'a hike made for a recording is still listed when its track is gone',
    hikes: [hikeOf({ id: 't1', trackId: 't1' })],
    tracks: [],
    tombstones: [],
    expected: { ...NOTHING, hikes: [{ id: 't1', line: null }] }
  },
  {
    name: 'a live recording whose hike was deleted becomes a new hike',
    hikes: [hikeOf({ id: 'h1', trackId: 't1', date: null, deleted: true })],
    tracks: [trackOf({ id: 't1' })],
    tombstones: [],
    expected: { ...NOTHING, adopt: [{ id: 't1', date: '2026-12-01' }] }
  },
  {
    name: 'a deleted track stays deleted',
    hikes: [],
    tracks: [trackOf({ id: 't1', deleted: true, segments: [] }), trackOf({ id: 't2', source: 'imported', deleted: true, segments: [] })],
    tombstones: [],
    expected: NOTHING
  },
  {
    name: 'a tombstone under a live recording’s own id keeps it from becoming a hike, and it is a route to follow',
    hikes: [hikeOf({ id: 't1', trackId: 't1', date: null, deleted: true })],
    tracks: [trackOf({ id: 't1' }), trackOf({ id: 't2' })],
    tombstones: ['t2'],
    expected: { ...NOTHING, routes: ['t1', 't2'] }
  },
  {
    name: 'a route to follow the app named by its old default says route, and one the hiker named keeps its name',
    hikes: [],
    tracks: [
      trackOf({ id: 't1', name: 'Track 17 Dec 2026' }), trackOf({ id: 't2', name: 'Track 17 Dec 2026 with Sam' }),
      trackOf({ id: 't3', name: 'Track to the beacon', source: 'imported' }), trackOf({ id: 't4', name: 'Track 5 Sept 2026', source: 'imported' })
    ],
    tombstones: ['t1', 't2'],
    expected: { ...NOTHING, routes: ['t1', 't2', 't3', 't4'] }
  },
  {
    name: 'a recording with a tombstone under its own id is the line of another live hike that points at it',
    hikes: [hikeOf({ id: 't1', trackId: 't1', date: null, deleted: true }), hikeOf({ id: 'own', trackId: 't1' })],
    tracks: [trackOf({ id: 't1' })],
    tombstones: [],
    expected: { ...NOTHING, hikes: [{ id: 'own', line: 't1' }] }
  },
  {
    name: 'a recording with a tombstone under its own id is a route to follow whatever its times, and is not paired',
    hikes: [
      hikeOf({ id: 't1', trackId: 't1', date: null, deleted: true }),
      hikeOf({ id: 'h1', startedAt: '2026-12-01T08:00:00Z', finishedAt: '2026-12-01T10:00:00Z' })
    ],
    tracks: [trackOf({ id: 't1' }), trackOf({ id: 't2', startedAt: null, endedAt: null })],
    tombstones: ['t2'],
    expected: { ...NOTHING, hikes: [{ id: 'h1', line: null }], routes: ['t1', 't2'] }
  },
  {
    name: 'a deleted recording with a tombstone under its own id is nothing',
    hikes: [hikeOf({ id: 't1', trackId: 't1', date: null, deleted: true })],
    tracks: [trackOf({ id: 't1', deleted: true, segments: [] })],
    tombstones: [],
    expected: NOTHING
  },
  {
    name: 'a hike whose track is missing or deleted has no line',
    hikes: [hikeOf({ id: 'h2', trackId: 'gone', date: '2026-12-02' }), hikeOf({ id: 'h1', trackId: 't1' })],
    tracks: [trackOf({ id: 't1', deleted: true, segments: [] })],
    tombstones: [],
    expected: { ...NOTHING, hikes: [{ id: 'h2', line: null }, { id: 'h1', line: null }] }
  },
  {
    name: 'a live hike with no link and a recording’s own id has it as its line',
    hikes: [hikeOf({ id: 't1' })],
    tracks: [trackOf({ id: 't1' })],
    tombstones: [],
    expected: { ...NOTHING, hikes: [{ id: 't1', line: 't1' }] }
  },
  {
    name: 'a hike and a recording that share a minute are one hike',
    hikes: [timedHike('h1', '05:00:00', '07:00:00')],
    tracks: [recording('t1', '06:59:00', '09:00:00')],
    tombstones: [],
    expected: { ...NOTHING, hikes: [{ id: 'h1', line: null }], pair: [{ hikeId: 'h1', trackId: 't1' }] }
  },
  {
    name: 'a hike and a recording that share under a minute are two',
    hikes: [timedHike('h1', '05:00:00', '07:00:00')],
    tracks: [recording('t1', '06:59:01', '09:00:00')],
    tombstones: [],
    expected: { ...NOTHING, hikes: [{ id: 'h1', line: null }], adopt: [{ id: 't1', date: '2026-12-21' }] }
  },
  {
    name: 'a hike and a recording of different days are two, whatever their times',
    hikes: [timedHike('h1', '05:00:00', '07:00:00', '2026-12-20')],
    tracks: [recording('t1', '05:00:00', '07:00:00')],
    tombstones: [],
    expected: { ...NOTHING, hikes: [{ id: 'h1', line: null }], adopt: [{ id: 't1', date: '2026-12-21' }] }
  },
  {
    name: 'a recording is dated by the day in South Africa',
    hikes: [],
    tracks: [recording('t1', '22:30:00', '23:30:00')],
    tombstones: [],
    expected: { ...NOTHING, adopt: [{ id: 't1', date: '2026-12-22' }] }
  },
  {
    name: 'a hike and its recording are of the same day by the day in South Africa',
    hikes: [timedHike('h1', '22:30:00', '23:00:00', '2026-12-22')],
    tracks: [recording('t1', '22:30:00', '23:30:00')],
    tombstones: [],
    expected: { ...NOTHING, hikes: [{ id: 'h1', line: null }], pair: [{ hikeId: 'h1', trackId: 't1' }] }
  },
  {
    name: 'two hikes and two recordings go together by the nearest start, each once',
    hikes: [timedHike('late', '09:00:00', '10:00:00'), timedHike('early', '05:00:00', '08:00:00')],
    tracks: [recording('long', '05:05:00', '11:00:00'), recording('short', '09:10:00', '09:50:00')],
    tombstones: [],
    expected: {
      ...NOTHING, hikes: [{ id: 'late', line: null }, { id: 'early', line: null }],
      pair: [{ hikeId: 'early', trackId: 'long' }, { hikeId: 'late', trackId: 'short' }]
    }
  },
  {
    name: 'of two recordings that overlap one hike the nearer start is its own, and the other becomes a hike',
    hikes: [timedHike('h1', '09:00:00', '10:00:00')],
    tracks: [recording('long', '05:05:00', '11:00:00'), recording('short', '09:10:00', '09:50:00')],
    tombstones: [],
    expected: {
      ...NOTHING, hikes: [{ id: 'h1', line: null }],
      adopt: [{ id: 'long', date: '2026-12-21' }], pair: [{ hikeId: 'h1', trackId: 'short' }]
    }
  },
  {
    name: 'a recording whose points are not downloaded yet is still a line, and still becomes a hike',
    hikes: [hikeOf({ id: 'h1', trackId: 'owned' })],
    tracks: [trackOf({ id: 'owned', segments: [], needsFile: true }), trackOf({ id: 'free', segments: [], needsFile: true })],
    tombstones: [],
    expected: { ...NOTHING, hikes: [{ id: 'h1', line: 'owned' }], adopt: [{ id: 'free', date: '2026-12-01' }] }
  }
];
