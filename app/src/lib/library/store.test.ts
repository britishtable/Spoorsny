import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { get } from 'svelte/store';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedTrack } from '$lib/tracks/store';
import { hikeOf, trackOf } from './fixtures';
import { seed } from './seed-fixtures';
import type { OldHike } from './move';

// Kept across resetModules, as in tracks/store.test.ts.
vi.mock('svelte/store', (original) => original());
vi.mock('idb', (original) => original());

/** The app on a new device. */
async function open() {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  const journal = await import('$lib/journal/store');
  const tracks = await import('$lib/tracks/store');
  const store = await import('./store');
  await journal.hydrate();
  await tracks.loadTracks();
  /** A route to follow. */
  const seedRoute = (partial: Partial<SavedTrack>) => seed([], [trackOf({ source: 'imported', ...partial })]);
  /** A hike, with a line where one is given. */
  const seedHike = (partial: Partial<OldHike>, line?: Partial<SavedTrack>) =>
    seed([hikeOf({ ...partial, trackId: line?.id ?? null })], line ? [trackOf({ owner: partial.owner ?? null, ...line })] : []);
  const track = (id: string) => get(tracks.trackRecords).find((t) => t.id === id)!;
  /** Ids of the tracks that are on the map. */
  const onMap = () => get(tracks.trackRecords).filter((t) => t.visible).map((t) => t.id).sort();
  const hikeIds = () => get(store.ownHikes).map(({ hike, line }) => [hike.id, line?.id ?? null]);
  const routeIds = () => get(store.ownRoutes).map((t) => t.id);
  return { ...tracks, ...journal, ...store, seedRoute, seedHike, track, onMap, hikeIds, routeIds };
}

let app: Awaited<ReturnType<typeof open>>;
// The one-off transform of the modules is paid before the first test, not in its hook.
beforeAll(async () => { await open(); }, 30_000);
beforeEach(async () => { app = await open(); });

describe('the hikes and routes the pages read', () => {
  it('follow the stores: a hike with its line, newest first, and an import no hike owns', async () => {
    expect([app.hikeIds(), app.routeIds()]).toEqual([[], []]);
    await app.seedRoute({ id: 'gpx' });
    await app.seedHike({ id: 'old', date: '2026-11-01' });
    await app.seedHike({ id: 'new', date: '2026-12-01' }, { id: 't1' });
    expect(app.hikeIds()).toEqual([['new', 't1'], ['old', null]]);
    expect(app.routeIds()).toEqual(['gpx']);
    // A line is called what its hike is.
    await app.updateHike('new', { title: 'Up the kloof' });
    expect(app.track('t1')).toMatchObject({ name: 'Up the kloof', distanceM: 924, ascentM: 20, movingS: 7200, startedAt: expect.any(Number) });
  });

  it('leave out deleted hikes, and their lines with them', async () => {
    await app.seedHike({ id: 'mine' }, { id: 't1' });
    await app.seedHike({ id: 'gone', deleted: true });
    expect(app.hikeIds()).toEqual([['mine', 't1']]);
    await app.deleteHike('mine');
    expect([app.hikeIds(), app.routeIds(), get(app.savedTracks)]).toEqual([[], [], []]);
  });

  it('are the viewer’s own, and another account’s line is nothing here', async () => {
    await app.seedRoute({ id: 'theirs', owner: 'user-a' });
    await app.seedHike({ id: 'h-a', owner: 'user-a' }, { id: 'walked' });
    await app.seedHike({ id: 'h-b', owner: 'user-b' });
    app.viewer.set('user-b');
    expect(app.hikeIds()).toEqual([['h-b', null]]);
    expect(app.routeIds()).toEqual([]);
    expect([app.kindOfLine('theirs'), app.kindOfLine('walked')]).toEqual([null, null]);
  });

  it('signed out, keep an account’s hikes with their lines, and its routes', async () => {
    await app.seedRoute({ id: 'gpx', owner: 'user-a' });
    await app.seedHike({ id: 'h1', owner: 'user-a' }, { id: 't1' });
    expect(app.hikeIds()).toEqual([['h1', 't1']]);
    expect(app.routeIds()).toEqual(['gpx']);
  });

  it('are walked once finished, or logged for a day that has come: not under way, nor planned for a day ahead', async () => {
    await app.seedHike({ id: 'done', date: '2026-01-02', startedAt: '2026-01-02T06:00:00Z', finishedAt: '2026-01-02T09:00:00Z' }, { id: 't1' });
    await app.seedHike({ id: 'by-hand', date: '2026-01-01' });
    await app.seedHike({ id: 'under-way', date: '2026-01-03', startedAt: '2026-01-03T06:00:00Z' });
    await app.seedHike({ id: 'ahead', date: '2999-01-01' });
    expect(get(app.walkedOwnHikes).map(({ hike, line }) => [hike.id, line?.id ?? null])).toEqual([['done', 't1'], ['by-hand', null]]);
    expect(app.hikeIds()).toHaveLength(4);
    await app.seedHike({ id: 'under-way', date: '2026-01-03', startedAt: '2026-01-03T06:00:00Z', finishedAt: '2026-01-03T09:00:00Z' });
    expect(get(app.walkedOwnHikes).map(({ hike }) => hike.id)).toEqual(['under-way', 'done', 'by-hand']);
  });

  it('have no line until the lines are read, and one whose points are missing is waited for', async () => {
    await app.seedHike({ id: 'h1' }, { id: 't1' });
    const [{ writeLibrary }, { followPoints }] = [await import('$lib/journal/db'), await import('./points')];
    await writeLibrary({ pointsGone: ['t1'] });
    followPoints('t1', null);
    expect(app.track('t1')).toMatchObject({ needsFile: true, segments: [] });
    await app.resetTracksForTests();
    expect(app.hikeIds()).toEqual([['h1', null]]);
    expect(get(app.tracksLoaded)).toBe(false);
    await app.loadTracks();
    expect(app.hikeIds()).toEqual([['h1', 't1']]);
    expect(get(app.tracksLoaded)).toBe(true);
  });
});

describe('what a line is', () => {
  it('is a hike’s when a live hike owns it, a route’s for an import none owns, and nothing for no live line', async () => {
    await app.seedHike({ id: 'h1' }, { id: 'walked', source: 'imported' });
    await app.seedRoute({ id: 'gpx' });
    await app.seedRoute({ id: 'gone', deleted: true });
    expect(['walked', 'gpx', 'gone', 'nothing'].map(app.kindOfLine)).toEqual(['hike', 'route', null, null]);
    await app.deleteHike('h1');
    expect(app.kindOfLine('walked')).toBe(null);
  });

  it('is already up to date for whoever is told of the change', async () => {
    const { walkedRoute } = await import('./routes');
    const seen = new Set<string | null>();
    const note = () => { seen.add(app.kindOfLine('gpx')); };
    const stops = [app.ownRoutes.subscribe(note), app.lineKinds.subscribe(note)];
    await app.seedRoute({ id: 'gpx' });
    await walkedRoute('gpx', '2026-12-01', 'PRIVATE');
    for (const stop of stops) stop();
    // Never nothing between the two.
    expect([...seen]).toEqual([null, 'route', 'hike']);
    expect(app.kindOfLine('gpx')).toBe('hike');
  });
});

describe('putting lines on the map', () => {
  beforeEach(async () => {
    await app.seedRoute({ id: 'gpx', visible: true });
    await app.seedRoute({ id: 'gpx2' });
    await app.seedHike({ id: 'h1' }, { id: 'line', visible: true });
    await app.seedHike({ id: 'h2' }, { id: 'line2' });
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
    await app.seedHike({ id: 'h2' }, { id: 'line3', needsFile: true, segments: [] });
    await app.showOnMap(['line3', 'gpx2']);
    expect(app.onMap()).toEqual(['gpx', 'gpx2', 'line']);
  });

  it('hides every hike’s line and every route', async () => {
    await app.hideAll();
    expect(app.onMap()).toEqual([]);
  });

  it('leaves alone what is neither a hike’s line nor a route', async () => {
    await app.seedRoute({ id: 'theirs', owner: 'user-a', visible: true });
    app.viewer.set('user-b');
    await app.setOnMap('nothing', true);
    await app.showOnMap(['h1']);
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

  it('writes only the lines that change', async () => {
    const before = ['line', 'line2', 'gpx', 'gpx2'].map(app.track);
    await app.setOnMap('line', true);
    await app.showOnMap(['line', 'gpx']);
    expect(['line', 'line2', 'gpx', 'gpx2'].map(app.track).every((t, i) => t === before[i])).toBe(true);
    await app.hideAll();
    expect(['line', 'line2', 'gpx', 'gpx2'].map(app.track).map((t, i) => t === before[i])).toEqual([false, true, false, true]);
  });
});
