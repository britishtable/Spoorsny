import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { get } from 'svelte/store';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseGpx, type ParsedTrack } from './gpx';
import { syntheticWalk } from '../hike/fixtures/synthetic-walk';
import { walkedTrack } from './walked';

// Svelte's store runtime and idb hold nothing of a test's: a mocked module is kept across
// resetModules, so each test evaluates only the modules under test, not those again as well.
vi.mock('svelte/store', (original) => original());
vi.mock('idb', (original) => original());

let mod: typeof import('./store');
// Pays the one-off transform of the store and what it imports before the first test, so a loaded
// machine cannot spend a test's hook on it.
beforeAll(async () => {
  await import('./store');
}, 30_000);
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  mod = await import('./store');
});

// 0.001 deg of latitude is 111.2 m.
const climb: ParsedTrack = {
  name: 'Climb',
  segments: [
    [[19.3, -33.4, 100, 1_000], [19.3, -33.401, 150, 61_000], [19.3, -33.402, 140, 121_000]],
    [[19.31, -33.41, 140, 200_000], [19.31, -33.411, 200, 260_000]]
  ],
  marks: [{ lon: 19.3, lat: -33.4005, name: 'Spring' }]
};
const flat: ParsedTrack = { name: 'Plan', segments: [[[18.4, -33.9, null, null], [18.41, -33.9, null, null]]], marks: [] };

describe('the saved tracks', () => {
  it('starts empty', async () => {
    await mod.loadTracks();
    expect(get(mod.savedTracks)).toEqual([]);
  });

  it('works a track’s figures out once, on saving', async () => {
    const [t] = await mod.addTracks([climb], 'imported');
    expect(t.source).toBe('imported');
    expect(t.visible).toBe(true);
    // Three steps of 111.2 m; the gap between the segments is not walked.
    expect(t.distanceM).toBeCloseTo(333.6, 0);
    // 100→150 and 140→200; the 10 m dip is not a climb.
    expect(t.ascentM).toBe(110);
    expect(t.startedAt).toBe(1_000);
    expect(t.endedAt).toBe(260_000);
    expect(t.bbox).toEqual([19.3, -33.411, 19.31, -33.4]);
    expect(t.id).toMatch(/.{8,}/);
  });

  it('has no ascent and no times for a file without heights or times', async () => {
    const [t] = await mod.addTracks([flat], 'imported');
    expect(t.ascentM).toBeNull();
    expect(t.startedAt).toBeNull();
    expect(t.endedAt).toBeNull();
  });

  it('lists newest first and keeps them across a restart', async () => {
    let clock = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => (clock += 1000));
    await mod.addTracks([climb], 'imported');
    await mod.addTracks([flat], 'recorded');
    expect(get(mod.savedTracks).map((t) => t.name)).toEqual(['Plan', 'Climb']);
    vi.resetModules();
    const again = await import('./store');
    await again.loadTracks();
    expect(get(again.savedTracks).map((t) => [t.name, t.source])).toEqual([['Plan', 'recorded'], ['Climb', 'imported']]);
    vi.restoreAllMocks();
  });

  it('gives two tracks from one file their own ids, in the file’s order', async () => {
    const saved = await mod.addTracks([climb, flat], 'imported');
    expect(new Set(saved.map((t) => t.id)).size).toBe(2);
    expect(get(mod.savedTracks).map((t) => t.name)).toEqual(['Climb', 'Plan']);
  });

  it('renames, hides and deletes', async () => {
    const [t] = await mod.addTracks([climb], 'imported');
    await mod.renameTrack(t.id, '  Day one ');
    await mod.setTrackVisible(t.id, false);
    expect(get(mod.savedTracks)[0]).toMatchObject({ name: 'Day one', visible: false });
    await mod.renameTrack(t.id, '   '); // a blank name is no name: the old one stays
    expect(get(mod.savedTracks)[0].name).toBe('Day one');
    await mod.deleteTrack(t.id);
    expect(get(mod.savedTracks)).toEqual([]);
    vi.resetModules();
    const again = await import('./store');
    await again.loadTracks();
    expect(get(again.savedTracks)).toEqual([]);
  });

  it('writes a track as GPX that reads back the same', async () => {
    const [t] = await mod.addTracks([{ ...climb, name: 'Up & <over>' }], 'imported');
    const [back] = parseGpx(mod.trackGpx(t), 'x.gpx');
    expect(back.name).toBe('Up & <over>');
    expect(back.segments).toEqual(climb.segments);
    expect(back.marks).toEqual(climb.marks);
    const [plain] = await mod.addTracks([flat], 'imported');
    expect(parseGpx(mod.trackGpx(plain), 'x.gpx')[0].segments).toEqual(flat.segments);
  });

  it('turns a recording into a track: its points, heights, times and marked spots', () => {
    const t = mod.fromRecording(
      [{ lon: 19.3, lat: -33.4, at: 1000, accuracy: 5, alt: 900 }, { lon: 19.3, lat: -33.401, at: 2000, accuracy: 5 }],
      [{ lon: 19.3, lat: -33.4005, note: '' }, { lon: 19.3, lat: -33.4006, note: 'Water' }],
      'Track 17 Dec 2026'
    );
    expect(t).toEqual({
      name: 'Track 17 Dec 2026',
      segments: [[[19.3, -33.4, 900, 1000], [19.3, -33.401, null, 2000]]],
      marks: [{ lon: 19.3, lat: -33.4005, name: 'Marked spot' }, { lon: 19.3, lat: -33.4006, name: 'Water' }]
    });
  });

  it('gives a track without heights the map’s, once, and leaves a track with its own alone', async () => {
    const read = vi.fn(async () => {
      // Every pixel 250 m, but the east half 400 m: a climb for a line running east.
      const size = 2;
      const data = new Uint8ClampedArray(size * size * 4);
      [250, 400, 250, 400].forEach((m, i) => { const v = (m + 10000) * 10; data.set([(v >> 16) & 255, (v >> 8) & 255, v & 255, 255], i * 4); });
      return { size, data };
    });
    const [plain] = await mod.addTracks([{ name: 'Plan', segments: [[[18.37, -33.95, null, null], [18.41, -33.95, null, null]]], marks: [] }], 'imported');
    await mod.giveHeights(plain.id, read);
    const got = get(mod.savedTracks)[0];
    expect(got.heightsFrom).toBe('map');
    expect(got.ascentM).toBeGreaterThan(50);
    expect(got.segments[0].every((p) => p[2] !== null)).toBe(true);
    const calls = read.mock.calls.length;
    await mod.giveHeights(plain.id, read); // already has them
    expect(read.mock.calls.length).toBe(calls);

    const [own] = await mod.addTracks([climb], 'imported');
    await mod.giveHeights(own.id, read);
    expect(get(mod.savedTracks).find((t) => t.id === own.id)!.heightsFrom).toBeUndefined();
    expect(read.mock.calls.length).toBe(calls);
  });

  it("draws a phone's recording on the map's heights, keeping its own GPS heights in the track, once", async () => {
    // A phone's GPS height wanders by tens of metres, and in a gorge drops away: the Skeleton
    // Gorge walk's profile showed holes the path never had. The recorded heights stay what was
    // recorded (the file, the export, the account); the profile and climb read the map's.
    const read = vi.fn(async (_z: number, x: number) => {
      if (x > 2300) return null; // no terrain east of here: the phone's height stands
      const size = 2;
      const data = new Uint8ClampedArray(size * size * 4);
      [250, 400, 250, 400].forEach((m, i) => { const v = (m + 10000) * 10; data.set([(v >> 16) & 255, (v >> 8) & 255, v & 255, 255], i * 4); });
      return { size, data };
    });
    const gps: ParsedTrack = { name: 'Walk', segments: [[[18.37, -33.95, 300, 1_000], [18.39, -33.95, 220, 2_000], [18.41, -33.95, 330, 3_000], [22.6, -33.95, 500, 4_000]]], marks: [] };
    const [rec] = await mod.addTracks([gps], 'recorded');
    expect(mod.wantsMapHeights(rec)).toBe(true);
    await mod.giveHeights(rec.id, read);
    const got = get(mod.savedTracks).find((t) => t.id === rec.id)!;
    expect(got.heightsFrom).toBe('map');
    expect(got.segments).toEqual(gps.segments);
    expect(got.uploaded).toBe(rec.uploaded);
    const z = mod.profileStretches(got).flat().map((p) => p[2]);
    expect(z.slice(0, 3)).not.toContain(220);
    expect(z[3]).toBe(500);
    expect(got.ascentM).toBe(mod.measure({ segments: got.segments, mapHeights: got.mapHeights }).ascentM);
    expect(mod.wantsMapHeights(got)).toBe(false);
    const calls = read.mock.calls.length;
    await mod.giveHeights(rec.id, read);
    expect(read.mock.calls.length).toBe(calls);
    // An imported file's heights (a GPS unit's barometer, a planner's) are left as they are.
    const [own] = await mod.addTracks([gps], 'imported');
    expect(mod.wantsMapHeights(own)).toBe(false);
    expect(mod.profileStretches(own).flat().map((p) => p[2])).toEqual([300, 220, 330, 500]);
  });

  /** Terrain that is one height all over, of the edition named. */
  const flatTerrain = (m: number, edition?: number) => {
    const v = (m + 10000) * 10;
    const read = vi.fn(async () => ({ size: 1, data: new Uint8ClampedArray([(v >> 16) & 255, (v >> 8) & 255, v & 255, 255]) }));
    return Object.assign(read, { edition, published: edition === 2 });
  };
  const drawn: ParsedTrack = { name: 'Plan', segments: [Array.from({ length: 12 }, (_, i): [number, number, null, null] => [29 + i / 9000, -29.1, null, null])], marks: [] };

  it('no figure or profile has a height no ground has, though an older app wrote it into the points', async () => {
    const [t] = await mod.addTracks([drawn], 'imported');
    const spoilt = drawn.segments.map((s) => s.map((p, i): [number, number, number, null] => [p[0], p[1], [3, 5, 7, 9].includes(i) ? 6358 : 3080, null]));
    await mod.applyServerTrack(t.id, (c) => c && { ...c, segments: spoilt, heightsFrom: 'map' });
    const got = get(mod.savedTracks)[0];
    expect(mod.measure(got).ascentM).toBe(0);
    expect(Math.max(...mod.profileStretches(got).flat().map((p) => p[2]!))).toBe(3080);
    // A file's own heights are its own: it may be of another country.
    const [own] = await mod.addTracks([{ ...drawn, segments: spoilt }], 'imported');
    expect(own.segments).toEqual(spoilt);
  });

  it('reads the heights again, once, when the map here has newer terrain than they were read from', async () => {
    for (const [parsed, source] of [[drawn, 'imported'], [{ ...drawn, segments: [drawn.segments[0].map((p, i): [number, number, number, number] => [p[0], p[1], 5, i * 10_000])] }, 'recorded']] as [ParsedTrack, 'imported' | 'recorded'][]) {
      const [t] = await mod.addTracks([parsed], source);
      await mod.giveHeights(t.id, flatTerrain(100, 1));
      await mod.applyServerTrack(t.id, (c) => c && { ...c, pending: false, uploaded: true });
      const now = () => get(mod.savedTracks).find((x) => x.id === t.id)!;
      const z = () => mod.profileStretches(now()).flat().map((p) => p[2]);
      expect(now().terrain).toBe(1);
      const before = now().updatedAt;

      // The phone has the old region still, or one it cannot name: nothing to read.
      for (const same of [flatTerrain(999, 1), flatTerrain(999)]) {
        expect(await mod.rereadHeights(t.id, same)).toBe(false);
        expect(same).not.toHaveBeenCalled();
      }
      const fresh = flatTerrain(160, 2);
      await mod.rereadHeights(t.id, fresh);
      expect(z().every((v) => v === 160)).toBe(true);
      // The file goes up again only where the points themselves changed; the version is the same one.
      expect(now()).toMatchObject({ terrain: 2, updatedAt: before, uploaded: source === 'recorded', pending: source === 'imported' });
      const calls = fresh.mock.calls.length;
      await mod.rereadHeights(t.id, fresh);
      expect(fresh.mock.calls.length).toBe(calls);
    }
  });

  it('takes heights with no record of their terrain for old ones', async () => {
    const [t] = await mod.addTracks([drawn], 'imported');
    await mod.giveHeights(t.id, flatTerrain(100));
    expect(get(mod.savedTracks)[0].terrain).toBeUndefined();
    await mod.giveHeights(t.id, flatTerrain(160, 2));
    expect(get(mod.savedTracks)[0]).toMatchObject({ terrain: 2 });
    expect(get(mod.savedTracks)[0].segments[0][0][2]).toBe(160);
  });

  it('keeps the heights it has when the new terrain cannot be read, and tries again', async () => {
    const [t] = await mod.addTracks([drawn], 'imported');
    await mod.giveHeights(t.id, flatTerrain(100, 1));
    const down = Object.assign(vi.fn(async () => { throw new Error('no signal'); }), { edition: 2, published: true });
    expect(await mod.rereadHeights(t.id, down)).toBe(false);
    expect(get(mod.savedTracks)[0]).toMatchObject({ terrain: 1 });
    expect(get(mod.savedTracks)[0].segments[0][0][2]).toBe(100);
  });

  it('leaves a track as it is when the terrain cannot be read', async () => {
    const [plain] = await mod.addTracks([flat], 'imported');
    await mod.giveHeights(plain.id, async () => { throw new Error('no signal'); });
    expect(get(mod.savedTracks)[0]).toMatchObject({ ascentM: null });
    expect(get(mod.savedTracks)[0].heightsFrom).toBeUndefined();
  });

  it('says what a track is in one line', async () => {
    const [a] = await mod.addTracks([climb], 'imported');
    expect(mod.trackLine(a)).toBe('Imported · 334 m · 110 m up · 3 min');
    const [b] = await mod.addTracks([flat], 'recorded');
    expect(mod.trackLine(b)).toBe('Recorded · 923 m');
  });

  it('says the whole time of a recording, pauses and all, as its hike does', async () => {
    const H = 3_600_000;
    const [t] = await mod.addTracks([{ name: 'Paused', marks: [], segments: [
      [[19.3, -33.4, null, 0], [19.3, -33.41, null, H]], [[19.4, -33.4, null, 4 * H], [19.4, -33.41, null, 4.5 * H]]
    ] }], 'recorded');
    expect(mod.trackFacts(t).time).toBe('4 h 30');
    expect(mod.trackLine(t)).toMatch(/ · 4 h 30$/);
    // A file's own stretches say nothing of pauses.
    expect(mod.trackFacts({ ...t, source: 'imported' }).time).toBe('1 h 30');
    expect(mod.trackFacts({ ...t, segments: [], needsFile: true }).time).toBe('4 h 30');
  });
});

describe('the saved tracks and the account', () => {
  const journal = () => import('$lib/journal/store');

  it('works out the moving time as every other figure is: a stand and a gap with little ground in it are not walking', async () => {
    // climb: 111.2 m a minute in both segments, so every step moves: 120 s + 60 s.
    const [t] = await mod.addTracks([climb], 'imported');
    expect(t.movingS).toBe(180);
    const [none] = await mod.addTracks([flat], 'imported');
    expect(none.movingS).toBeNull();
    // A 10-minute gap and a 10-minute stand (1 m in 600 s) do not count; the one minute walking does.
    const [stops] = await mod.addTracks([{
      name: 'Stops',
      segments: [[[19.3, -33.4, null, 0], [19.3, -33.401, null, 60_000], [19.3, -33.402, null, 660_000], [19.3, -33.40201, null, 1_260_000]]],
      marks: []
    }], 'imported');
    expect(stops.movingS).toBe(60);
    expect(stops.movingS).toBe(mod.walkedOf(stops).movingS);
    // A real walk's is the one its hike says, not a second way of counting.
    const w = syntheticWalk();
    const [t2] = await mod.addTracks([{ name: 'Walk', segments: w.segments, marks: [] }], 'recorded');
    expect(t2.movingS).toBe(Math.round(walkedTrack(w.segments).movingS!));
  });

  it('starts a new track waiting to sync, and a rename waits again; showing it on the map does not', async () => {
    const [t] = await mod.addTracks([climb], 'imported');
    expect(t).toMatchObject({ pending: true, uploaded: false, deleted: false, owner: null });
    expect(Date.parse(t.updatedAt)).toBeGreaterThan(0);
    const writes = vi.fn();
    mod.onTrackWrite(writes);
    await mod.applyServerTrack(t.id, (c) => c && { ...c, pending: false });
    await mod.setTrackVisible(t.id, false);
    expect(get(mod.savedTracks)[0].pending).toBe(false);
    expect(writes).not.toHaveBeenCalled();
    await mod.renameTrack(t.id, 'Day one');
    expect(get(mod.savedTracks)[0]).toMatchObject({ pending: true, name: 'Day one' });
    expect(writes).toHaveBeenCalledTimes(1);
  });

  it('gives a track made while signed in to that account', async () => {
    (await journal()).viewer.set('u1');
    const [t] = await mod.addTracks([climb], 'recorded');
    expect(t.owner).toBe('u1');
  });

  it('deletes a track that never left the phone outright, and keeps an uploaded one as a tombstone until the server says', async () => {
    const [a, b] = await mod.addTracks([climb, flat], 'imported');
    await mod.deleteTrack(a.id);
    expect(get(mod.trackRecords).map((t) => t.id)).toEqual([b.id]);

    await mod.applyServerTrack(b.id, (c) => c && { ...c, uploaded: true, owner: 'u1', pending: false });
    (await journal()).viewer.set('u1');
    await mod.deleteTrack(b.id);
    expect(get(mod.savedTracks)).toEqual([]);
    const [gone] = get(mod.trackRecords);
    expect(gone).toMatchObject({ id: b.id, deleted: true, pending: true, segments: [], marks: [] });
    // It survives a restart until the server confirms.
    vi.resetModules();
    const again = await import('./store');
    await again.loadTracks();
    expect(get(again.trackRecords)).toHaveLength(1);
    expect(get(again.savedTracks)).toEqual([]);
  });

  it('shows only my tracks and the ones not on any account', async () => {
    const [mine, other, loose] = await mod.addTracks([climb, flat, { ...flat, name: 'Loose' }], 'imported');
    await mod.applyServerTrack(mine.id, (c) => c && { ...c, owner: 'u1' });
    await mod.applyServerTrack(other.id, (c) => c && { ...c, owner: 'u2' });
    const { viewer } = await journal();
    viewer.set('u1');
    expect(get(mod.savedTracks).map((t) => t.id).sort()).toEqual([mine.id, loose.id].sort());
    viewer.set('u2');
    expect(get(mod.savedTracks).map((t) => t.id).sort()).toEqual([other.id, loose.id].sort());
  });

  it('signed out, keeps my account’s tracks on show and in use, but read-only', async () => {
    const [t] = await mod.addTracks([climb], 'imported');
    await mod.applyServerTrack(t.id, (c) => c && { ...c, owner: 'u1', uploaded: true, pending: false });
    const { viewer } = await journal();
    viewer.set(null);
    expect(get(mod.savedTracks).map((x) => x.id)).toEqual([t.id]);
    expect(mod.trackLocked(get(mod.savedTracks)[0], null)).toBe(true);
    await expect(mod.renameTrack(t.id, 'Mine now')).rejects.toThrow(mod.LockedTrackError);
    await expect(mod.deleteTrack(t.id)).rejects.toThrow('Sign in to change hikes and routes saved to your account.');
    // Showing it on the map is this phone’s choice, not a change to the track.
    await mod.setTrackVisible(t.id, false);
    expect(get(mod.savedTracks)[0]).toMatchObject({ name: 'Climb', visible: false, deleted: false, pending: false });
    // Its owner may change it again; another account does not see it.
    viewer.set('u1');
    expect(mod.trackLocked(get(mod.savedTracks)[0], 'u1')).toBe(false);
    await mod.renameTrack(t.id, 'Day one');
    expect(get(mod.savedTracks)[0].name).toBe('Day one');
    viewer.set('u2');
    expect(get(mod.savedTracks)).toEqual([]);
  });

  it('a read that failed is not kept: the next one reads the device again', async () => {
    const [t] = await mod.addTracks([climb], 'imported');
    await mod.resetTracksForTests();
    const device = globalThis.indexedDB;
    globalThis.indexedDB = { open: () => { throw new Error('disk'); } } as unknown as IDBFactory;
    await expect(mod.loadTracks()).rejects.toThrow('disk');
    expect(get(mod.tracksLoaded)).toBe(false);
    globalThis.indexedDB = device;
    await mod.loadTracks();
    expect(get(mod.tracksLoaded)).toBe(true);
    expect(get(mod.trackRecords).map((x) => x.id)).toEqual([t.id]);
  });

  it('deletes a track not seen here yet for the account it is on, and one that is here as ever', async () => {
    await mod.deleteTrack('unseen');
    expect(get(mod.trackRecords)).toEqual([]);
    await mod.deleteTrack('unseen', 'u1');
    expect(get(mod.trackRecords)).toMatchObject([{ id: 'unseen', owner: 'u1', deleted: true, pending: true, segments: [], marks: [] }]);
    const [t] = await mod.addTracks([climb], 'imported');
    await mod.deleteTrack(t.id, 'u1');
    expect(get(mod.trackRecords).map((x) => x.id)).toEqual(['unseen']);
  });

  it('upgrades the tracks saved before accounts without losing one, all waiting for a first sync', async () => {
    const old = { ...climb, id: 'old-1', source: 'recorded', addedAt: Date.parse('2026-12-01T08:00:00Z'), seq: 0,
      distanceM: 333.6, ascentM: 110, startedAt: 1_000, endedAt: 260_000, bbox: [19.3, -33.411, 19.31, -33.4], visible: false };
    const plain = { ...flat, id: 'old-2', source: 'imported', addedAt: Date.parse('2026-12-02T08:00:00Z'), seq: 0,
      distanceM: 923, ascentM: null, startedAt: null, endedAt: null, bbox: [18.4, -33.9, 18.41, -33.9], visible: true };
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open('spoorsny-tracks', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('tracks', { keyPath: 'id' });
      req.onsuccess = () => {
        const tx = req.result.transaction('tracks', 'readwrite');
        tx.objectStore('tracks').put(old);
        tx.objectStore('tracks').put(plain);
        tx.oncomplete = () => { req.result.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
      req.onerror = () => reject(req.error);
    });
    await mod.loadTracks();
    const all = get(mod.trackRecords);
    expect(all.map((t) => t.id).sort()).toEqual(['old-1', 'old-2']);
    const a = all.find((t) => t.id === 'old-1')!;
    expect(a).toMatchObject({
      segments: climb.segments, marks: climb.marks, visible: false, name: 'Climb',
      updatedAt: '2026-12-01T08:00:00.000Z', deleted: false, owner: null, pending: true, uploaded: false, movingS: 180
    });
    expect(all.find((t) => t.id === 'old-2')).toMatchObject({ segments: flat.segments, pending: true, movingS: null });
  });
});

