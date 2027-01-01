import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { get } from 'svelte/store';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseGpx, type ParsedTrack, type TrackPt } from './gpx';
import { syntheticWalk } from '../hike/fixtures/synthetic-walk';
import { walkedTrack } from './walked';
import { min, point, trimmed, twelve } from '../hike/fixtures/twelve';

// Svelte's store runtime and idb hold nothing of a test's: a mocked module is kept across
// resetModules, so each test evaluates only the modules under test, not those again as well.
vi.mock('svelte/store', (original) => original());
vi.mock('idb', (original) => original());

let mod: typeof import('./store');
type SavedTrack = import('./store').SavedTrack;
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

/** Routes to follow for a file's, a hike for each recording: as the line of each. */
async function add(parsed: ParsedTrack[], source: 'imported' | 'recorded' = 'imported'): Promise<SavedTrack[]> {
  const [{ addRoutes }, { logHike }, { newLine }] = [await import('$lib/library/routes'), await import('$lib/journal/store'), await import('./measure')];
  await mod.loadTracks();
  const ids = source === 'imported' ? (await addRoutes(parsed)).map((t) => t.id) : await Promise.all(parsed.map(async (t) => {
    const id = crypto.randomUUID();
    await logHike({ id, routeId: null, title: t.name, date: null, notes: '' }, newLine(id, t, 'recorded'));
    return id;
  }));
  return ids.map((id) => get(mod.trackRecords).find((t) => t.id === id)!);
}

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

  it('works a line’s figures out once, on saving', async () => {
    const [t] = await add([climb], 'imported');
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
    const [t] = await add([flat], 'imported');
    expect(t.ascentM).toBeNull();
    expect(t.startedAt).toBeNull();
    expect(t.endedAt).toBeNull();
  });

  it('lists newest first and keeps them across a restart', async () => {
    let clock = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => (clock += 1000));
    await add([climb], 'imported');
    await add([flat], 'recorded');
    expect(get(mod.savedTracks).map((t) => t.name)).toEqual(['Plan', 'Climb']);
    vi.resetModules();
    const again = await import('./store');
    await (await import('$lib/journal/store')).hydrate();
    await again.loadTracks();
    expect(get(again.savedTracks).map((t) => [t.name, t.source])).toEqual([['Plan', 'recorded'], ['Climb', 'imported']]);
    vi.restoreAllMocks();
  });

  it('gives two tracks from one file their own ids, in the file’s order', async () => {
    const saved = await add([climb, flat], 'imported');
    expect(new Set(saved.map((t) => t.id)).size).toBe(2);
    expect(get(mod.savedTracks).map((t) => t.name)).toEqual(['Climb', 'Plan']);
  });

  it('shows and hides a hike’s line and a route’s alike', async () => {
    const [[hike], [route]] = [await add([climb], 'recorded'), await add([flat])];
    for (const t of [hike, route]) {
      await mod.setTrackVisible(t.id, false);
      expect(get(mod.savedTracks).find((x) => x.id === t.id)).toMatchObject({ name: t.name, visible: false });
    }
  });

  it('writes a track as GPX that reads back the same', async () => {
    const [t] = await add([{ ...climb, name: 'Up & <over>' }], 'imported');
    const [back] = parseGpx(mod.trackGpx(t), 'x.gpx');
    expect(back.name).toBe('Up & <over>');
    expect(back.segments).toEqual(climb.segments);
    expect(back.marks).toEqual(climb.marks);
    const [plain] = await add([flat], 'imported');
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
    const [plain] = await add([{ name: 'Plan', segments: [[[18.37, -33.95, null, null], [18.41, -33.95, null, null]]], marks: [] }], 'imported');
    await mod.giveHeights(plain.id, read);
    const got = get(mod.savedTracks)[0];
    expect(got.heightsFrom).toBe('map');
    expect(got.ascentM).toBeGreaterThan(50);
    expect(got.segments[0].every((p) => p[2] !== null)).toBe(true);
    const calls = read.mock.calls.length;
    await mod.giveHeights(plain.id, read); // already has them
    expect(read.mock.calls.length).toBe(calls);

    const [own] = await add([climb], 'imported');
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
    const [rec] = await add([gps], 'recorded');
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
    const [own] = await add([gps], 'imported');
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
    const [t] = await add([drawn], 'imported');
    const spoilt = drawn.segments.map((s) => s.map((p, i): [number, number, number, null] => [p[0], p[1], [3, 5, 7, 9].includes(i) ? 6358 : 3080, null]));
    await mod.applyLine(t.id, (c) => ({ ...c, segments: spoilt, heightsFrom: 'map' }));
    const got = get(mod.savedTracks)[0];
    expect(mod.measure(got).ascentM).toBe(0);
    expect(Math.max(...mod.profileStretches(got).flat().map((p) => p[2]!))).toBe(3080);
    // A file's own heights are its own: it may be of another country.
    const [own] = await add([{ ...drawn, segments: spoilt }], 'imported');
    expect(own.segments).toEqual(spoilt);
  });

  it('reads the heights again, once, when the map here has newer terrain than they were read from', async () => {
    for (const [parsed, source] of [[drawn, 'imported'], [{ ...drawn, segments: [drawn.segments[0].map((p, i): [number, number, number, number] => [p[0], p[1], 5, i * 10_000])] }, 'recorded']] as [ParsedTrack, 'imported' | 'recorded'][]) {
      const [t] = await add([parsed], source);
      await mod.giveHeights(t.id, flatTerrain(100, 1));
      await mod.applyLine(t.id, (c) => ({ ...c, pending: false, uploaded: true }));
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
    const [t] = await add([drawn], 'imported');
    await mod.giveHeights(t.id, flatTerrain(100));
    expect(get(mod.savedTracks)[0].terrain).toBeUndefined();
    await mod.giveHeights(t.id, flatTerrain(160, 2));
    expect(get(mod.savedTracks)[0]).toMatchObject({ terrain: 2 });
    expect(get(mod.savedTracks)[0].segments[0][0][2]).toBe(160);
  });

  it('keeps the heights it has when the new terrain cannot be read, and tries again', async () => {
    const [t] = await add([drawn], 'imported');
    await mod.giveHeights(t.id, flatTerrain(100, 1));
    const down = Object.assign(vi.fn(async () => { throw new Error('no signal'); }), { edition: 2, published: true });
    expect(await mod.rereadHeights(t.id, down)).toBe(false);
    expect(get(mod.savedTracks)[0]).toMatchObject({ terrain: 1 });
    expect(get(mod.savedTracks)[0].segments[0][0][2]).toBe(100);
  });

  it('leaves a track as it is when the terrain cannot be read', async () => {
    const [plain] = await add([flat], 'imported');
    await mod.giveHeights(plain.id, async () => { throw new Error('no signal'); });
    expect(get(mod.savedTracks)[0]).toMatchObject({ ascentM: null });
    expect(get(mod.savedTracks)[0].heightsFrom).toBeUndefined();
  });

  it('says the whole time of a recording, pauses and all, as its hike does', async () => {
    const H = 3_600_000;
    const [t] = await add([{ name: 'Paused', marks: [], segments: [
      [[19.3, -33.4, null, 0], [19.3, -33.41, null, H]], [[19.4, -33.4, null, 4 * H], [19.4, -33.41, null, 4.5 * H]]
    ] }], 'recorded');
    expect(mod.trackFacts(t).time).toBe('4 h 30');
    // A file's own stretches say nothing of pauses.
    expect(mod.trackFacts({ ...t, source: 'imported' }).time).toBe('1 h 30');
    expect(mod.trackFacts({ ...t, segments: [], needsFile: true }).time).toBe('4 h 30');
  });
});

describe('a line of which the hike is a part', () => {
  const EIGHT = { from: null, to: min(7), movedAt: 1 };
  const terrain = (m: number, edition: number) => {
    const v = (m + 10000) * 10;
    return Object.assign(async () => ({ size: 1, data: new Uint8ClampedArray([(v >> 16) & 255, (v >> 8) & 255, v & 255, 255]) }), { edition, published: true });
  };
  /** A hike with the first eight points of twelve; `over` is of its line. */
  async function hikeOf8(parsed: ParsedTrack, source: 'imported' | 'recorded'): Promise<{ stored: () => Promise<ParsedTrack['segments']>; shown: () => SavedTrack }> {
    const [journal, { newLine }, db] = [await import('$lib/journal/store'), await import('./measure'), await import('$lib/journal/db')];
    await mod.loadTracks();
    await journal.logHike({ id: 'h1', routeId: null, title: 'Walk', date: null, notes: '' }, newLine('h1', parsed, source));
    await journal.applyServerHike(trimmed(get(journal.hikes).get('h1')!, EIGHT));
    return { stored: async () => (await db.getAllPoints())[0].segments, shown: () => get(mod.savedTracks).find((t) => t.id === 'h1')! };
  }
  const bare = (): ParsedTrack => ({ ...twelve(), segments: twelve().segments.map((s) => s.map((p): typeof p => [p[0], p[1], null, p[3]])) });
  const figures = ({ distanceM, ascentM, movingS, startedAt, endedAt, bbox }: SavedTrack) => ({ distanceM, ascentM, movingS, startedAt, endedAt, bbox });

  it('with no part, the line shown has the very points kept', async () => {
    const [t] = await add([twelve()], 'recorded');
    const kept = get((await import('$lib/library/points')).pointsHere).get(t.id)!;
    expect(t.segments).toBe(kept.segments);
    expect(t.marks).toBe(kept.marks);
    expect(mod.wholeLine(t.id)).toMatchObject({ whole: true, segments: kept.segments });
    expect(t).not.toHaveProperty('whole');
  });

  it('a line shown is made once for what it is made from', async () => {
    const { shown } = await hikeOf8(twelve(), 'recorded');
    const before = shown();
    (await import('$lib/journal/store')).viewer.set('u1');
    (await import('$lib/journal/store')).viewer.set(null);
    expect(shown()).toBe(before);
    expect(mod.wholeLine('h1')!.segments[0]).toHaveLength(12);
  });

  it.each([
    ['giveHeights, beside a recording', 'recorded', twelve(), 1],
    ['giveHeights, into an import', 'imported', bare(), 1],
    ['giveHeights, into a recording with none', 'recorded', bare(), 1],
    ['rereadHeights, beside a recording', 'recorded', twelve(), 2],
    ['rereadHeights, into an import', 'imported', bare(), 2]
  ] as const)('heights read again after a trim keep every point outside it: %s', async (_, source, parsed, edition) => {
    const { stored, shown } = await hikeOf8(parsed as ParsedTrack, source);
    await mod.giveHeights('h1', terrain(100, 1));
    if (edition === 2) await mod.rereadHeights('h1', terrain(160, 2));
    const all = await stored();
    expect(all.flat().map((p) => p[3])).toEqual(twelve().segments[0].map((p) => p[3]));
    expect(shown()).toMatchObject({ heightsFrom: 'map', terrain: edition, measuredOn: edition * 100 + 3 });
    expect(shown().segments[0]).toHaveLength(8);
    expect(mod.profileStretches(shown()).flat().map((p) => p[2])).toEqual(Array(8).fill(edition === 2 ? 160 : 100));
    const eight = { segments: [shown().segments[0].slice()], mapHeights: shown().mapHeights };
    expect(figures(shown())).toEqual(mod.measure(eight));
    expect(shown().distanceM).toBeCloseTo(700, 0);
    // The map's heights are kept for every point as well.
    if (shown().mapHeights) expect(mod.wholeLine('h1')!.mapHeights![0]).toHaveLength(12);
  });

  it.each([
    ['beside a recording', 'recorded', (p: TrackPt) => p],
    ['in an import', 'imported', (p: TrackPt): TrackPt => [p[0], p[1], null, p[3]]]
  ] as const)('heights read again never put nothing in the place of one that is kept: %s', async (_, source, as) => {
    // The last four, past the part, are on ground that the region read the second time does not have.
    const across = { ...twelve(), segments: [twelve().segments[0].map((p, i) => as([p[0] + (i < 8 ? 0 : 0.2), p[1], p[2], p[3]]))] };
    const { shown } = await hikeOf8(across, source);
    await mod.giveHeights('h1', terrain(100, 1));
    const all = terrain(160, 2);
    const near = Math.floor(((18.4 + 180) / 360) * 2 ** 12);
    await mod.rereadHeights('h1', Object.assign(async (_z: number, x: number) => (x === near ? all() : null), { edition: 2, published: true }));
    const line = mod.wholeLine('h1')!;
    expect(line.mapHeights?.[0] ?? line.segments[0].map((p) => p[2])).toEqual([...Array(8).fill(160), ...Array(4).fill(100)]);
    expect(shown().terrain).toBe(2);
  });

  it('a recording whose part has no heights of its own takes the map’s beside it', async () => {
    const late = { ...twelve(), segments: [twelve().segments[0].map((p, i): typeof p => [p[0], p[1], i < 8 ? null : p[2], p[3]])] };
    const { shown, stored } = await hikeOf8(late, 'recorded');
    const { applyServerHike, hikes } = await import('$lib/journal/store');
    await applyServerHike({ ...get(hikes).get('h1')!, ascentM: null });
    await mod.giveHeights('h1', terrain(100, 1));
    expect(shown().mapHeights).toEqual([Array(8).fill(100)]);
    expect(await stored()).toEqual(late.segments);
  });

  it('its summary is measured again on the part', async () => {
    const { shown } = await hikeOf8(twelve(), 'recorded');
    const journal = await import('$lib/journal/store');
    const { buildSummary } = await import('$lib/hike/summary');
    await journal.setSummary('h1', { ...buildSummary({ plan: null, track: { segments: shown().segments }, passes: [], startedAt: min(0), finishedAt: min(7), hideEnds: false }), part: { from: null, to: min(7) } });
    await mod.giveHeights('h1', terrain(100, 1));
    expect(get(journal.hikes).get('h1')!.summary!.profile!.at(-1)).toEqual({ distanceM: 700, elevationM: 100 });
  });

  it('only the spots marked on the part are shown with it', async () => {
    const spot = (n: number, name: string, off = 0) => ({ lon: point(n)[0] + off, lat: point(n)[1], name });
    const { shown } = await hikeOf8({ ...twelve(), marks: [spot(3, 'Spring', 0.0001), spot(7, 'Gate'), spot(8, 'Road'), spot(11, 'Home', 0.01)] }, 'recorded');
    expect(shown().marks.map((m) => m.name)).toEqual(['Spring', 'Gate']);
    expect(mod.wholeLine('h1')!.marks).toHaveLength(4);
  });

  it('a part with no points in it is no line, and what was said of it stays', async () => {
    const { shown } = await hikeOf8({ ...twelve(), marks: [{ lon: 18.4, lat: -33.95, name: 'Gate' }] }, 'recorded');
    const journal = await import('$lib/journal/store');
    const h = get(journal.hikes).get('h1')!;
    await journal.applyServerHike({ ...h, line: { ...h.line!, part: { from: min(50), to: null, movedAt: 2 } } });
    expect(shown()).toMatchObject({ segments: [], marks: [] });
    expect(mod.measureLine(mod.wholeLine('h1')!)).toEqual(figures(shown()));
  });
});

describe('the saved tracks and the account', () => {
  const journal = () => import('$lib/journal/store');

  it('works out the moving time as every other figure is: a stand and a gap with little ground in it are not walking', async () => {
    // climb: 111.2 m a minute in both segments, so every step moves: 120 s + 60 s.
    const [t] = await add([climb], 'recorded');
    expect(t.movingS).toBe(180);
    const [none] = await add([flat], 'recorded');
    expect(none.movingS).toBeNull();
    // A route's times are of nobody's walking until it is a hike.
    expect((await add([climb]))[0]).toMatchObject({ movingS: null, startedAt: 1_000, endedAt: 260_000 });
    // A 10-minute gap and a 10-minute stand (1 m in 600 s) do not count; the one minute walking does.
    const [stops] = await add([{
      name: 'Stops',
      segments: [[[19.3, -33.4, null, 0], [19.3, -33.401, null, 60_000], [19.3, -33.402, null, 660_000], [19.3, -33.40201, null, 1_260_000]]],
      marks: []
    }], 'recorded');
    expect(stops.movingS).toBe(60);
    expect(stops.movingS).toBe(mod.walkedOf(stops).movingS);
    // A real walk's is the one its hike says, not a second way of counting.
    const w = syntheticWalk();
    const [t2] = await add([{ name: 'Walk', segments: w.segments, marks: [] }], 'recorded');
    expect(t2.movingS).toBe(Math.round(walkedTrack(w.segments).movingS!));
  });

  it('better figures of a hike’s line go up without passing for a change of the hike’s own words', async () => {
    const { hikes, onLocalWrite, applyServerHike } = await journal();
    const [t] = await add([climb], 'recorded');
    await applyServerHike({ ...get(hikes).get(t.id)!, pending: false, owner: 'u1' });
    const before = get(hikes).get(t.id)!;
    const wrote = vi.fn();
    onLocalWrite(wrote);
    (await journal()).viewer.set('u1');
    await mod.giveHeights(t.id, Object.assign(async () => ({ size: 1, data: new Uint8ClampedArray([1, 135, 164, 255]) }), { edition: 2, published: true }));
    expect(get(hikes).get(t.id)).toMatchObject({ pending: true, updatedAt: before.updatedAt, line: { heightsFrom: 'map', terrain: 2 } });
    expect(get(hikes).get(t.id)!.measuredOn).toBeGreaterThan(200);
    expect(wrote).toHaveBeenCalledTimes(1);
  });

  it('a hike’s summary is measured again with its line: its pace and profile are of the same figures', async () => {
    const { hikes, setSummary } = await journal();
    const { buildSummary } = await import('$lib/hike/summary');
    const { measuredSummary } = await import('$lib/library/figures');
    const [t] = await add([climb], 'recorded');
    await setSummary(t.id, buildSummary({ plan: null, track: t, passes: [], startedAt: 1_000, finishedAt: 260_000, hideEnds: false }));
    const old = measuredSummary(get(hikes).get(t.id)!)!;
    await mod.giveHeights(t.id, Object.assign(async () => ({ size: 1, data: new Uint8ClampedArray([1, 135, 164, 255]) }), { edition: 2, published: true }));
    const now = measuredSummary(get(hikes).get(t.id)!)!;
    expect(now.actual).toMatchObject({ distanceM: expect.closeTo(old.actual.distanceM!, 0), elapsedS: old.actual.elapsedS, ascentM: 0 });
    expect(now.profile).not.toEqual(old.profile);
  });

  it('shows only my tracks and the ones not on any account', async () => {
    const [mine, other, loose] = await add([climb, flat, { ...flat, name: 'Loose' }], 'imported');
    await mod.applyLine(mine.id, (c) => ({ ...c, owner: 'u1' }));
    await mod.applyLine(other.id, (c) => ({ ...c, owner: 'u2' }));
    const { viewer } = await journal();
    viewer.set('u1');
    expect(get(mod.savedTracks).map((t) => t.id).sort()).toEqual([mine.id, loose.id].sort());
    viewer.set('u2');
    expect(get(mod.savedTracks).map((t) => t.id).sort()).toEqual([other.id, loose.id].sort());
  });

  it('signed out, keeps my account’s tracks on show and in use, but read-only', async () => {
    const [t] = await add([climb], 'imported');
    await mod.applyLine(t.id, (c) => ({ ...c, owner: 'u1', uploaded: true, pending: false }));
    const { viewer, isLocked } = await journal();
    const { deleteRoute, renameRoute } = await import('$lib/library/routes');
    viewer.set(null);
    expect(get(mod.savedTracks).map((x) => x.id)).toEqual([t.id]);
    expect(isLocked(get(mod.savedTracks)[0], null)).toBe(true);
    await expect(renameRoute(t.id, 'Mine now')).rejects.toThrow(mod.LockedLineError);
    await expect(deleteRoute(t.id)).rejects.toThrow('Sign in to change hikes and routes saved to your account.');
    // Showing it on the map is this phone’s choice, not a change to the track.
    await mod.setTrackVisible(t.id, false);
    expect(get(mod.savedTracks)[0]).toMatchObject({ name: 'Climb', visible: false, deleted: false, pending: false });
    // Its owner may change it again; another account does not see it.
    viewer.set('u1');
    expect(isLocked(get(mod.savedTracks)[0], 'u1')).toBe(false);
    await renameRoute(t.id, 'Day one');
    expect(get(mod.savedTracks)[0].name).toBe('Day one');
    viewer.set('u2');
    expect(get(mod.savedTracks)).toEqual([]);
  });

  it('a read that failed is not kept: the next one reads the device again', async () => {
    const [t] = await add([climb], 'imported');
    await (await journal()).hydrate();
    await mod.resetTracksForTests();
    const device = globalThis.indexedDB;
    globalThis.indexedDB = { open: () => { throw new Error('disk'); } } as unknown as IDBFactory;
    await (await import('$lib/journal/db')).resetDbForTests();
    await expect(mod.loadTracks()).rejects.toThrow('disk');
    expect(get(mod.tracksLoaded)).toBe(false);
    globalThis.indexedDB = device;
    await mod.loadTracks();
    expect(get(mod.tracksLoaded)).toBe(true);
    expect(get(mod.trackRecords).map((x) => x.id)).toEqual([t.id]);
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
    const all = await (await import('./old-tracks')).readTracks();
    expect(all.map((t) => t.id).sort()).toEqual(['old-1', 'old-2']);
    const a = all.find((t) => t.id === 'old-1')!;
    expect(a).toMatchObject({
      segments: climb.segments, marks: climb.marks, visible: false, name: 'Climb',
      updatedAt: '2026-12-01T08:00:00.000Z', deleted: false, owner: null, pending: true, uploaded: false, movingS: 180
    });
    expect(all.find((t) => t.id === 'old-2')).toMatchObject({ segments: flat.segments, pending: true, movingS: null });
  });
});

