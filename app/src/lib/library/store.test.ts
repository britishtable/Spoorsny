import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { get } from 'svelte/store';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedTrack } from '$lib/tracks/store';
import { hikeOf, trackOf } from './fixtures';

// Kept across resetModules, as in tracks/store.test.ts.
vi.mock('svelte/store', (original) => original());
vi.mock('idb', (original) => original());

/** How often the rule was run. */
const ran = vi.hoisted(() => ({ times: 0 }));
vi.mock('./rule', async (original) => {
  const rule = await original<typeof import('./rule')>();
  return { ...rule, library: (...given: Parameters<typeof rule.library>) => { ran.times++; return rule.library(...given); } };
});

/** The app on a new device. */
async function open() {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  const journal = await import('$lib/journal/store');
  const tracks = await import('$lib/tracks/store');
  const store = await import('./store');
  await journal.hydrate();
  await tracks.loadTracks();
  const seedTrack = async (partial: Partial<SavedTrack>) => { await tracks.applyServerTrack(partial.id!, () => trackOf(partial)); };
  const seedHike = (partial: Parameters<typeof hikeOf>[0]) => journal.applyServerHike(hikeOf(partial));
  const track = (id: string) => get(tracks.trackRecords).find((t) => t.id === id)!;
  /** Ids of the tracks that are on the map. */
  const onMap = () => get(tracks.trackRecords).filter((t) => t.visible).map((t) => t.id).sort();
  const hikeIds = () => get(store.ownHikes).map(({ hike, line }) => [hike.id, line?.id ?? null]);
  const routeIds = () => get(store.ownRoutes).map((t) => t.id);
  return { ...tracks, ...journal, ...store, seedTrack, seedHike, track, onMap, hikeIds, routeIds };
}

let app: Awaited<ReturnType<typeof open>>;
// The one-off transform of the modules is paid before the first test, not in its hook.
beforeAll(async () => { await open(); }, 30_000);
beforeEach(async () => { app = await open(); });

describe('the hikes and routes the pages read', () => {
  it('follow the stores: a hike with its line, newest first, and an import no hike owns', async () => {
    expect([app.hikeIds(), app.routeIds()]).toEqual([[], []]);
    await app.seedTrack({ id: 't1' });
    await app.seedTrack({ id: 'gpx', source: 'imported' });
    await app.seedHike({ id: 'old', date: '2026-11-01' });
    await app.seedHike({ id: 'new', date: '2026-12-01', trackId: 't1' });
    expect(app.hikeIds()).toEqual([['new', 't1'], ['old', null]]);
    expect(app.routeIds()).toEqual(['gpx']);

    await app.seedHike({ id: 'old', date: '2026-11-01', trackId: 'gpx' });
    expect(app.hikeIds()).toEqual([['new', 't1'], ['old', 'gpx']]);
    expect(app.routeIds()).toEqual([]);
  });

  it('leave out deleted hikes, and one made twice for the same recording', async () => {
    await app.seedTrack({ id: 't1' });
    await app.seedHike({ id: 't1', trackId: 't1' });
    await app.seedHike({ id: 'mine', trackId: 't1' });
    await app.seedHike({ id: 'gone', deleted: true });
    expect(app.hikeIds()).toEqual([['mine', 't1']]);
  });

  it('are the viewer’s own, and a line another account’s hike owns is not a route', async () => {
    await app.seedTrack({ id: 'theirs', source: 'imported', owner: 'user-a' });
    await app.seedTrack({ id: 'walked', source: 'imported' });
    await app.seedHike({ id: 'h-a', owner: 'user-a', trackId: 'walked' });
    await app.seedHike({ id: 'h-b', owner: 'user-b' });
    app.viewer.set('user-b');
    expect(app.hikeIds()).toEqual([['h-b', null]]);
    expect(app.routeIds()).toEqual([]);
    expect([app.kindOfLine('theirs'), app.kindOfLine('walked')]).toEqual([null, 'hike']);
  });

  it('signed out, keep an account’s hikes with their lines, and its routes', async () => {
    await app.seedTrack({ id: 't1', owner: 'user-a' });
    await app.seedTrack({ id: 'gpx', source: 'imported', owner: 'user-a' });
    await app.seedHike({ id: 'h1', owner: 'user-a', trackId: 't1' });
    expect(app.hikeIds()).toEqual([['h1', 't1']]);
    expect(app.routeIds()).toEqual(['gpx']);
  });

  it('are walked once finished, or logged for a day that has come: not under way, nor planned for a day ahead', async () => {
    await app.seedTrack({ id: 't1' });
    await app.seedHike({ id: 'done', date: '2026-01-02', startedAt: '2026-01-02T06:00:00Z', finishedAt: '2026-01-02T09:00:00Z', trackId: 't1' });
    await app.seedHike({ id: 'by-hand', date: '2026-01-01' });
    await app.seedHike({ id: 'under-way', date: '2026-01-03', startedAt: '2026-01-03T06:00:00Z' });
    await app.seedHike({ id: 'ahead', date: '2999-01-01' });
    expect(get(app.walkedOwnHikes).map(({ hike, line }) => [hike.id, line?.id ?? null])).toEqual([['done', 't1'], ['by-hand', null]]);
    expect(app.hikeIds()).toHaveLength(4);
    await app.seedHike({ id: 'under-way', date: '2026-01-03', startedAt: '2026-01-03T06:00:00Z', finishedAt: '2026-01-03T09:00:00Z' });
    expect(get(app.walkedOwnHikes).map(({ hike }) => hike.id)).toEqual(['under-way', 'done', 'by-hand']);
  });

  it('count the recordings that cannot be read as a walk', async () => {
    await app.seedTrack({ id: 'no-times', startedAt: null, endedAt: null });
    await app.seedTrack({ id: 'whole' });
    expect(get(app.unreadRecordings)).toBe(1);
  });

  it('count the recordings still to become hikes, split from one or not, and those only signing in can add', async () => {
    const counts = () => [get(app.waitingRecordings), get(app.recordingsToSignInFor)];
    expect(counts()).toEqual([0, 0]);
    await app.seedTrack({ id: 'mine' });
    await app.seedTrack({ id: 'split', startedAt: Date.parse('2026-12-05T08:00:00Z'), endedAt: Date.parse('2026-12-05T10:00:00Z') });
    await app.seedHike({ id: 'h1', date: '2026-12-05', startedAt: '2026-12-05T08:00:00.000Z', finishedAt: '2026-12-05T09:00:00.000Z' });
    await app.seedTrack({ id: 'no-times', startedAt: null, endedAt: null });
    expect(counts()).toEqual([2, 0]);
    await app.seedTrack({ id: 'account', owner: 'user-a' });
    expect(counts()).toEqual([3, 1]);
    app.viewer.set('user-a');
    expect(counts()).toEqual([3, 0]);
    app.viewer.set('user-b');
    expect(counts()).toEqual([2, 0]);
    await app.seedHike({ id: 'h2', trackId: 'mine' });
    expect(counts()).toEqual([1, 0]);
  });

  it('run the rule once for each change, however many read it', async () => {
    await app.seedHike({ id: 'h1', owner: 'user-a' });
    await app.seedTrack({ id: 't1' });
    const stop = [app.ownHikes, app.ownRoutes, app.unreadRecordings, app.waitingRecordings, app.recordingsToSignInFor, app.ownHikes].map((s) => s.subscribe(() => {}));
    const runs = async (change: () => unknown) => {
      const before = ran.times;
      await change();
      app.kindOfLine('t1');
      get(app.ownRoutes);
      return ran.times - before;
    };
    expect(await runs(() => app.seedHike({ id: 'h2', trackId: 't1' }))).toBe(1);
    expect(await runs(() => app.setTrackVisible('t1', true))).toBe(1);
    expect(await runs(() => app.viewer.set('user-a'))).toBe(1);
    expect(await runs(() => {})).toBe(0);
    for (const s of stop) s();
  });
});

describe('what a line is', () => {
  it('is a hike’s when a live hike owns it, a route for an import none owns, and nothing for no live track', async () => {
    await app.seedTrack({ id: 'walked', source: 'imported' });
    await app.seedTrack({ id: 'gpx', source: 'imported' });
    await app.seedTrack({ id: 'gone', deleted: true });
    await app.seedHike({ id: 'h1', trackId: 'walked' });
    expect(['walked', 'gpx', 'gone', 'nothing'].map(app.kindOfLine)).toEqual(['hike', 'route', null, null]);
    await app.seedHike({ id: 'h1', trackId: 'walked', deleted: true });
    expect(app.kindOfLine('walked')).toBe('route');
  });

  it('is a hike’s for a recording still without one: to be given one, split from one, or not readable as a walk', async () => {
    await app.seedTrack({ id: 'waiting' });
    await app.seedTrack({ id: 'split', startedAt: Date.parse('2026-12-05T08:00:00Z'), endedAt: Date.parse('2026-12-05T10:00:00Z') });
    await app.seedHike({ id: 'h1', date: '2026-12-05', startedAt: '2026-12-05T08:00:00.000Z', finishedAt: '2026-12-05T09:00:00.000Z' });
    await app.seedTrack({ id: 'no-times', startedAt: null, endedAt: null });
    expect(app.hikeIds()).toEqual([['h1', null]]);
    expect(['waiting', 'split', 'no-times'].map(app.kindOfLine)).toEqual(['hike', 'hike', 'hike']);
  });

  it('is already up to date for whoever is told of the change', async () => {
    const seen: (string | null)[] = [];
    const note = () => { seen.push(app.kindOfLine('gpx')); };
    const stops = [app.ownRoutes.subscribe(note), app.lineKinds.subscribe(note)];
    await app.seedTrack({ id: 'gpx', source: 'imported' });
    await app.seedHike({ id: 'h1', trackId: 'gpx' });
    for (const stop of stops) stop();
    expect(seen).toEqual([null, null, 'route', 'route', 'hike', 'hike']);
  });
});

describe('putting lines on the map', () => {
  beforeEach(async () => {
    await app.seedTrack({ id: 'line', visible: true });
    await app.seedTrack({ id: 'line2' });
    await app.seedTrack({ id: 'gpx', source: 'imported', visible: true });
    await app.seedTrack({ id: 'gpx2', source: 'imported' });
    await app.seedHike({ id: 'h1', trackId: 'line' });
    await app.seedHike({ id: 'h2', trackId: 'line2' });
    await app.seedHike({ id: 'h3' });
  });

  it('turns one on or off', async () => {
    await app.setOnMap('line2', true);
    await app.setOnMap('gpx', false);
    expect(app.onMap()).toEqual(['line', 'line2']);
  });

  it('shows those asked for and leaves the others as they are', async () => {
    await app.showOnMap(['line2', 'gpx2']);
    expect(app.onMap()).toEqual(['gpx', 'gpx2', 'line', 'line2']);
  });

  it('does not show a line whose points have not downloaded', async () => {
    await app.seedTrack({ id: 'line2', needsFile: true, segments: [] });
    await app.showOnMap(['line2', 'gpx2']);
    expect(app.onMap()).toEqual(['gpx', 'gpx2', 'line']);
  });

  it('hides every hike’s line and every route', async () => {
    await app.hideAll();
    expect(app.onMap()).toEqual([]);
  });

  it('hides a recording still waiting for its hike too, and one that cannot be read as a walk', async () => {
    await app.seedTrack({ id: 'waiting', visible: true });
    await app.seedTrack({ id: 'no-times', startedAt: null, endedAt: null, visible: true });
    await app.hideAll();
    expect(app.onMap()).toEqual([]);
  });

  it('leaves alone what is neither a hike’s line nor a route', async () => {
    await app.seedTrack({ id: 'waiting' });
    await app.seedTrack({ id: 'theirs', source: 'imported', owner: 'user-a', visible: true });
    app.viewer.set('user-b');
    await app.setOnMap('waiting', true);
    await app.setOnMap('nothing', true);
    await app.showOnMap(['waiting', 'h1']);
    await app.hideAll();
    expect(app.onMap()).toEqual(['theirs']);
  });

  it('turns the map’s switch for them back on when one is shown, and not for one taken off or for none', async () => {
    const { layerVisibility } = await import('$lib/map/layer-groups');
    const off = () => layerVisibility.update((v) => ({ ...v, myTracks: false, peaks: false }));
    const on = () => get(layerVisibility).myTracks;
    off();
    await app.setOnMap('line', false);
    await app.setOnMap('nothing', true);
    await app.showOnMap([]);
    await app.hideAll();
    expect(on()).toBe(false);
    await app.setOnMap('line', true);
    expect(on()).toBe(true);
    off();
    // On already, but not to be seen: asked for all the same.
    await app.showOnMap(['line']);
    expect(on()).toBe(true);
    expect(get(layerVisibility).peaks).toBe(false);
  });

  it('writes only the tracks that change', async () => {
    const before = ['line', 'line2', 'gpx', 'gpx2'].map(app.track);
    await app.setOnMap('line', true);
    await app.showOnMap(['line', 'gpx']);
    expect(['line', 'line2', 'gpx', 'gpx2'].map(app.track).every((t, i) => t === before[i])).toBe(true);
    await app.hideAll();
    expect(['line', 'line2', 'gpx', 'gpx2'].map(app.track).map((t, i) => t === before[i])).toEqual([false, true, false, true]);
  });
});
