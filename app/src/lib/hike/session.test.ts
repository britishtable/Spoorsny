import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { get } from 'svelte/store';
import type { HikePlan } from './plan';
import type { Candidate } from './ahead';

const f = vi.hoisted(() => ({
  native: true,
  recording: false,
  saver: false,
  token: Symbol('live'),
  journal: new Map<string, { id: string; finishedAt: string | null; deleted: boolean; visibility?: string; locked?: boolean }>(),
  startHike: vi.fn(),
  hydrate: vi.fn(),
  finishHike: vi.fn(),
  deleteHike: vi.fn(async (_id: string) => {}),
  updateHike: vi.fn(),
  clearTrack: vi.fn(async () => {}),
  startLive: vi.fn(),
  stopLive: vi.fn(),
  startTrack: vi.fn(),
  stopTrack: vi.fn(),
  points: [] as unknown[],
  saveRecording: vi.fn(),
  markOnce: vi.fn(),
  setAlerts: vi.fn(),
  clearAlerts: vi.fn()
}));

// Svelte's runtime is the same for every test, and evaluating it afresh after each resetModules
// costs most of a test's time: a mocked module is kept across resets.
vi.mock('svelte/store', (original) => original());
vi.mock('svelte/internal/client', (original) => original());
vi.mock('../native/flag', () => ({
  get NATIVE() { return f.native; }
}));
vi.mock('../journal/store', () => ({
  hikes: { subscribe(run: (v: unknown) => void) { run(f.journal); return () => {}; } },
  activeHike: {
    subscribe(run: (v: unknown) => void) {
      run([...f.journal.values()].reverse().find((h) => h.finishedAt === null) ?? null);
      return () => {};
    }
  },
  visibleHikes: { subscribe(run: (v: unknown) => void) { run([...f.journal.values()]); return () => {}; } },
  journalLoaded: { subscribe(run: (v: boolean) => void) { run(true); return () => {}; } },
  HIKE_TITLE_MAX: 120,
  newHikeVisibility: { subscribe(run: (v: unknown) => void) { run('FRIENDS'); return () => {}; } },
  hydrate: f.hydrate,
  startHike: f.startHike,
  finishHike: f.finishHike,
  deleteHike: f.deleteHike,
  updateHike: f.updateHike,
  viewer: { subscribe(run: (v: unknown) => void) { run('u1'); return () => {}; } },
  isLocked: (h: { locked?: boolean }) => h.locked === true,
  visibilityOf: (h: { visibility?: string }) => h.visibility ?? 'FRIENDS'
}));
vi.mock('../position/live', () => ({ startLive: f.startLive, stopLive: f.stopLive }));
vi.mock('../track/recorder', () => ({
  trackState: { subscribe(run: (v: unknown) => void) { run({ recording: f.recording, points: f.points }); return () => {}; } },
  startTrack: f.startTrack,
  stopTrack: f.stopTrack,
  clearTrack: f.clearTrack,
  trackReady: async () => {},
  flushTrack: async () => {}
}));
vi.mock('../native/track-recorder-plugin', () => ({
  TrackRecorder: { setAlerts: f.setAlerts, clearAlerts: f.clearAlerts }
}));
vi.mock('../perf/marks', () => ({ markOnce: f.markOnce }));
vi.mock('../tracks/save-recording', () => ({ saveRecording: f.saveRecording }));
vi.mock('../map/power', () => ({
  batterySaver: { subscribe(run: (v: boolean) => void) { run(f.saver); return () => {}; } },
  liveIntervalMs: (saver: boolean) => (saver ? 30_000 : 10_000)
}));

const T0 = Date.parse('2026-12-22T08:00:00Z');
const LAT = -34;
const north = (m: number) => LAT + m / 111_195;
const east = (m: number) => 18.4 + m / (111_195 * Math.cos((LAT * Math.PI) / 180));

const plan: HikePlan = {
  source: 'route',
  routeIds: ['r1'],
  label: 'Test route',
  shape: 'one-way',
  coords: Array.from({ length: 21 }, (_, i) => [18.4, north(i * 100), 0] as [number, number, number]),
  regionId: 'cape'
};
const free: HikePlan = { source: 'free', routeIds: [], label: 'Free walk', shape: null, coords: [], regionId: 'cape' };

const mark = (id: string, name: string, kind: string, m: number): Candidate =>
  ({ id, name, kind, own: false, lon: 18.4, lat: north(m) });
const candidates = [mark('w', 'Waterfall', 'waterfall', 400), mark('c', 'Echo Cave', 'cave', 1200)];

type Session = typeof import('./session.svelte');
const load = async (): Promise<Session> => {
  vi.resetModules();
  return import('./session.svelte');
};
// Pays the one-off transform and import cost of the session module (and guidance, which one test
// imports) before the first test runs, so a loaded machine cannot time out that test.
beforeAll(async () => {
  await load();
  await import('../map/guidance');
}, 30_000);

/** A fix `m` metres up the line, `s` seconds after the start. */
const fixAt = (m: number, s: number, over: { accuracy?: number; offM?: number } = {}) => ({
  lon: east(over.offM ?? 0), lat: north(m), accuracy: over.accuracy ?? 8, at: T0 + s * 1000
});
const walk = (s: Session, m: number, sec: number) => {
  vi.setSystemTime(T0 + sec * 1000);
  s.onFix(fixAt(m, sec), Date.now());
};
const opts = { routeId: 'r1', record: true, candidates };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  localStorage.clear();
  f.native = true;
  f.recording = false;
  f.saver = false;
  f.journal = new Map();
  f.points = [];
  for (const fn of [f.startHike, f.hydrate, f.finishHike, f.updateHike, f.startLive, f.stopLive, f.startTrack, f.stopTrack, f.saveRecording, f.markOnce]) fn.mockReset();
  f.setAlerts.mockReset().mockResolvedValue(undefined);
  f.clearAlerts.mockReset().mockResolvedValue(undefined);
  // As the real Save does: the track is filed, the recorder emptied, the open hike finished.
  f.saveRecording.mockImplementation(async (input: { activeHikeId: string | null }) => {
    f.points = [];
    const h = input.activeHikeId ? f.journal.get(input.activeHikeId) : undefined;
    if (h) h.finishedAt = '2026-12-22T10:00:00Z';
    return { trackId: 'track-1', hikeId: h?.id ?? null };
  });
  let n = 0;
  f.startHike.mockImplementation(async () => {
    const h = { id: `hike-${++n}`, finishedAt: null, deleted: false, line: null };
    f.journal.set(h.id, h);
    return h;
  });
  f.finishHike.mockResolvedValue(undefined);
  f.startLive.mockImplementation(() => f.token);
  f.startTrack.mockResolvedValue(undefined);
  f.stopTrack.mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

describe('beginHike', () => {
  it('starts the journal hike, live position and recording once', async () => {
    const s = await load();
    const id = await s.beginHike(plan, opts);
    expect(id).toBe('hike-1');
    expect(f.startHike).toHaveBeenCalledTimes(1);
    expect(f.startHike).toHaveBeenCalledWith('r1', undefined, { title: undefined });
    expect(f.startLive).toHaveBeenCalledTimes(1);
    expect(f.startTrack).toHaveBeenCalledTimes(1);
    expect(f.markOnce).toHaveBeenCalledWith('hiking-mode-ready');
    const h = get(s.hikeSession)!;
    expect(h).toMatchObject({ hikeId: id, record: true, startedAt: T0, progress: null, notice: null, crumbs: [], peek: false });
    expect(h.items.map((i) => i.id)).toEqual(['w', 'c']);
    expect(localStorage.getItem(s.HIKE_SESSION_KEY)).toContain('hike-1');
  });

  it("takes down Navigate here's guidance, so its strip and line do not sit over the hike's", async () => {
    localStorage.setItem('kaapspoor.guidance', JSON.stringify({ kind: 'point', name: 'Hut', lon: 18.4, lat: -34 }));
    const s = await load();
    const { guidance } = await import('../map/guidance');
    expect(get(guidance)).not.toBeNull();
    await s.beginHike(plan, opts);
    expect(get(guidance)).toBeNull();
    expect(localStorage.getItem('kaapspoor.guidance')).toBeNull();
  });

  it("never records with record false, or on the web", async () => {
    const s = await load();
    await s.beginHike(plan, { ...opts, record: false });
    await s.endHike({ visibility: 'FRIENDS' });
    f.native = false;
    await s.beginHike(plan, opts);
    await s.endHike({ visibility: 'FRIENDS' });
    expect(f.startTrack).not.toHaveBeenCalled();
    expect(f.stopTrack).not.toHaveBeenCalled();
    expect(f.markOnce).not.toHaveBeenCalled();
  });

  it('gives a hike with no route the plan label as its title', async () => {
    const s = await load();
    await s.beginHike({ ...free, label: 'x'.repeat(200) }, { routeId: null, record: false, candidates: [] });
    expect(f.startHike).toHaveBeenCalledWith(null, undefined, { title: 'x'.repeat(120) });
  });

  it('keeps every landmark on a free walk, for what is near', async () => {
    const s = await load();
    await s.beginHike(free, { routeId: null, record: true, candidates });
    expect(get(s.hikeSession)!.items.map((i) => i.id)).toEqual(['w', 'c']);
  });

  it("calls a route-less hike 'Hike' when the label is blank", async () => {
    const s = await load();
    await s.beginHike({ ...free, label: '   ' }, { routeId: null, record: false, candidates: [] });
    expect(f.startHike).toHaveBeenCalledWith(null, undefined, { title: 'Hike' });
  });

  it('leaves everything alone when the journal refuses', async () => {
    const s = await load();
    f.startHike.mockRejectedValue(new Error('open'));
    await expect(s.beginHike(plan, opts)).rejects.toThrow('open');
    expect(get(s.hikeSession)).toBeNull();
    expect(f.startLive).not.toHaveBeenCalled();
    expect(f.startTrack).not.toHaveBeenCalled();
  });
});

describe('onFix', () => {
  it('advances progress, keeps crumbs 15 m apart and gives a close notice', async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    walk(s, 0, 0);
    walk(s, 8, 5);
    walk(s, 20, 10);
    expect(get(s.hikeSession)!.crumbs).toHaveLength(2);
    walk(s, 300, 20);
    const h = get(s.hikeSession)!;
    expect(h.progress!.furthestM).toBeCloseTo(300, -1);
    expect(h.notice).toMatchObject({ kind: 'close', item: { id: 'w' } });
    expect(h.notices.shownIds).toEqual(['w']);
  });

  it('changes nothing for a rough fix, or one no newer than the last', async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    walk(s, 100, 10);
    const before = get(s.hikeSession);
    s.onFix(fixAt(600, 20, { accuracy: 250 }), T0 + 20_000);
    s.onFix(fixAt(600, 10), T0 + 20_000);
    expect(get(s.hikeSession)).toBe(before);
  });

  it('keeps a passed notice until it expires, then lets the next one in', async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    walk(s, 300, 10);
    walk(s, 410, 25);
    expect(get(s.hikeSession)!.notice).toMatchObject({ kind: 'passed', item: { id: 'w' } });
    walk(s, 430, 40);
    expect(get(s.hikeSession)!.notice?.kind).toBe('passed');
    walk(s, 440, 56);
    expect(get(s.hikeSession)!.notice).toBeNull();
    let sec = 56;
    for (let m = 500; m <= 1100; m += 100) walk(s, m, (sec += 15));
    expect(get(s.hikeSession)!.notice).toMatchObject({ kind: 'close', item: { id: 'c' } });
  });

  it('after a gap, names what was passed with the screen off, once', async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    walk(s, 100, 10);
    walk(s, 1500, 610);
    const h = get(s.hikeSession)!;
    expect(h.notice).toMatchObject({ kind: 'passed-while-off', text: 'Passed while your screen was off: Waterfall, Echo Cave' });
    expect(h.notices.passed.map((p) => p.id)).toEqual(['w', 'c']);
  });

  it('still announces what is ahead on the fix that ends a gap', async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    walk(s, 100, 10);
    walk(s, 300, 300);
    expect(get(s.hikeSession)!.notice).toMatchObject({ kind: 'close', item: { id: 'w' } });
  });

  it('does not take the battery saver interval for a screen that was off', async () => {
    f.saver = true;
    const s = await load();
    await s.beginHike(plan, opts);
    walk(s, 300, 10);
    walk(s, 410, 40);
    expect(get(s.hikeSession)!.notice?.kind).toBe('passed');
  });

  it('counts a free walk along its crumbs', async () => {
    const s = await load();
    await s.beginHike(free, { routeId: null, record: false, candidates: [] });
    walk(s, 0, 0);
    walk(s, 100, 10);
    walk(s, 200, 20);
    const p = get(s.hikeSession)!.progress!;
    expect(p.phase).toBe('free');
    expect(p.doneM).toBeCloseTo(200, -1);
  });

  it('counts the zigzags of a free walk whole, and not the wander of a stop', async () => {
    const s = await load();
    await s.beginHike(free, { routeId: null, record: false, candidates: [] });
    // Legs of 24 m across and 6 m up, a fix every 6 m: cut at 15 m, a tenth of it went.
    let sec = 0;
    const fix = (n: number, e: number) => {
      sec += 6;
      vi.setSystemTime(T0 + sec * 1000);
      s.onFix(fixAt(n, sec, { offM: e }), Date.now());
    };
    for (let leg = 0; leg < 40; leg++) for (let k = 0; k < 4; k++) fix(leg * 6 + k * 1.5, leg % 2 ? 24 - k * 6 : k * 6);
    const walked = 40 * Math.hypot(24, 6);
    const zigzags = get(s.hikeSession)!.progress!.doneM;
    expect(Math.abs(zigzags - walked) / walked).toBeLessThan(0.04);
    // Half an hour's stop, the fixes wandering 9 m either way.
    for (let k = 0; k < 300; k++) fix(240 + 9 * Math.sin(k / 9), 9 * Math.cos(k / 7));
    expect(get(s.hikeSession)!.progress!.doneM - zigzags).toBeLessThan(60);
  });
});

describe('the points kept of a hike', () => {
  it('have their place along the route, and none off it', async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    walk(s, 0, 0);
    walk(s, 100, 100);
    vi.setSystemTime(T0 + 200_000);
    s.onFix(fixAt(150, 200, { offM: 120 }), Date.now());
    walk(s, 200, 300);
    expect(get(s.hikeSession)!.crumbs.map((c) => (c.alongM === undefined ? null : Math.round(c.alongM)))).toEqual([0, 100, null, 200]);
  });
});

describe('a loop walked against its drawing', () => {
  // 1 km north, 500 m east, back south and west to the start: 3 km round, drawn north first.
  const corner = (n: number, e: number) => [east(e), north(n), 0] as [number, number, number];
  const square: HikePlan = {
    ...plan,
    shape: 'loop',
    coords: [corner(0, 0), corner(1000, 0), corner(1000, 500), corner(0, 500), corner(0, 0)]
  };
  // On the south side, 200 m east of the start: 2.8 km round the drawing, 200 m going east first.
  const bench: Candidate = { id: 'b', name: 'Bench', kind: 'viewpoint', own: false, lon: east(200), lat: north(0) };

  it('turns the plan and its landmarks round, so done, left and what is ahead go the way walked', async () => {
    const s = await load();
    await s.beginHike(square, { ...opts, candidates: [bench] });
    const fixEast = (m: number, sec: number) => {
      vi.setSystemTime(T0 + sec * 1000);
      s.onFix({ lon: east(m), lat: north(0), accuracy: 8, at: T0 + sec * 1000 }, Date.now());
    };
    fixEast(0, 0);
    fixEast(60, 30);
    const h = get(s.hikeSession)!;
    expect(h.plan.coords[1]).toEqual(corner(0, 500));
    expect(h.items[0].alongM).toBeCloseTo(200, -1);
    expect(h.progress!.doneM).toBeCloseTo(60, -1);
    expect(h.progress!.leftM).toBeCloseTo(2940, -1);
    expect(h.notice).toMatchObject({ kind: 'close', item: { id: 'b' } });
    // Its points have their places the way walked, once that is known.
    expect(h.crumbs.map((c) => c.alongM === undefined ? null : Math.round(c.alongM / 10) * 10)).toEqual([null, 60]);
    // Saved turned round, for a reload.
    expect(JSON.parse(localStorage.getItem(s.HIKE_SESSION_KEY)!).plan.coords[1]).toEqual(corner(0, 500));
  });

  it('turns the plan round once only, whatever fixes follow', async () => {
    const s = await load();
    await s.beginHike(square, { ...opts, candidates: [bench] });
    const at = (m: number, sec: number, accuracy = 8) => {
      vi.setSystemTime(T0 + sec * 1000);
      s.onFix({ lon: east(m), lat: north(0), accuracy, at: T0 + sec * 1000 }, Date.now());
    };
    at(0, 0);
    at(60, 30);
    at(70, 40, 300);
    at(80, 50);
    const h = get(s.hikeSession)!;
    expect(h.plan.coords[1]).toEqual(corner(0, 500));
    expect(h.progress!.reversedNow).toBe(false);
    expect(h.progress!.doneM).toBeCloseTo(80, -1);
  });
});

describe('onFixes', () => {
  it('steps the whole batch and gives one notice, keeping the turn', async () => {
    const s = await load();
    await s.beginHike({ ...plan, shape: 'out-and-back' }, opts);
    walk(s, 100, 10);
    const batch = [500, 900, 1100, 900, 800, 700, 600].map((m, i) => fixAt(m, 100 + i * 10));
    s.onFixes(batch, T0 + 200_000);
    const h = get(s.hikeSession)!;
    expect(h.progress!.phase).toBe('back');
    expect(h.progress!.turnedNow).toBe(true);
    expect(h.progress!.furthestM).toBeCloseTo(1100, -1);
    expect(h.notice?.kind).toBe('passed-while-off');
    expect(h.notices.passed.map((p) => p.id)).toEqual(['w']);
  });
});

describe('pass times', () => {
  it('a burst gives each landmark the time of the fix that went past it, not the time it arrived', async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    walk(s, 100, 10);
    // Ten minutes with the screen off, handed over at once when it comes on.
    const batch = [300, 500, 700, 900, 1100, 1300].map((m, i) => fixAt(m, 300 + i * 60));
    vi.setSystemTime(T0 + 700_000);
    s.onFixes(batch, Date.now());
    const passed = get(s.hikeSession)!.notices.passed;
    expect(passed.map((p) => [p.id, p.at])).toEqual([['w', T0 + 360_000], ['c', T0 + 600_000]]);
  });
});

describe('dismissNotice', () => {
  it('stays dismissed after a reload', async () => {
    const first = await load();
    await first.beginHike(plan, opts);
    walk(first, 100, 10);
    walk(first, 1500, 610);
    expect(get(first.hikeSession)!.notice?.kind).toBe('passed-while-off');
    first.dismissNotice();
    expect(get(first.hikeSession)!.notice).toBeNull();

    const s = await load();
    expect(s.restoreHike('hike-1')).toBe(true);
    expect(get(s.hikeSession)!.notice).toBeNull();
  });
});

describe('a reload', () => {
  it('comes back with the same furthest point and notices, restarting position only', async () => {
    const first = await load();
    await first.beginHike(plan, opts);
    walk(first, 300, 10);
    first.setPeek(true);
    const before = get(first.hikeSession)!;

    const s = await load();
    expect(get(s.hikeSession)).toBeNull();
    f.startLive.mockClear();
    f.startTrack.mockClear();
    expect(s.restoreHike('hike-1')).toBe(true);
    const h = get(s.hikeSession)!;
    expect(h.progress!.furthestM).toBe(before.progress!.furthestM);
    expect(h.notices.shownIds).toEqual(['w']);
    expect(h.plan).toEqual(plan);
    expect(h.peek).toBe(true);
    expect(f.startLive).toHaveBeenCalledTimes(1);
    expect(f.startTrack).not.toHaveBeenCalled();

    walk(s, 320, 20);
    expect(get(s.hikeSession)!.notices.shownIds).toEqual(['w']);
    await s.endHike({ visibility: 'FRIENDS' });
    expect(f.stopTrack).toHaveBeenCalledTimes(1);
  });

  it('discards a stored session with a malformed list', async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    const good = JSON.parse(localStorage.getItem(s.HIKE_SESSION_KEY)!);
    for (const bad of [
      { ...good, crumbs: null },
      { ...good, notices: { ...good.notices, shownIds: undefined } },
      { ...good, notices: { ...good.notices, passed: {} } }
    ]) {
      const again = await load();
      localStorage.setItem(again.HIKE_SESSION_KEY, JSON.stringify(bad));
      expect(again.restoreHike('hike-1')).toBe(false);
    }
  });

  it('refuses another hike id, nothing stored, and rubbish', async () => {
    const s = await load();
    expect(s.restoreHike('hike-1')).toBe(false);
    await s.beginHike(plan, opts);
    const again = await load();
    expect(again.restoreHike('other')).toBe(false);
    localStorage.setItem(again.HIKE_SESSION_KEY, '{nonsense');
    expect(again.restoreHike('hike-1')).toBe(false);
    localStorage.setItem(again.HIKE_SESSION_KEY, 'null');
    expect(again.restoreHike('hike-1')).toBe(false);
    expect(get(again.hikeSession)).toBeNull();
  });
});

describe('recording ownership', () => {
  it('is the hike’s when the recorder could not start, so Resume records the hike', async () => {
    f.startTrack.mockRejectedValue(new Error('denied'));
    vi.spyOn(console, 'warn').mockImplementationOnce(() => {});
    const s = await load();
    await s.beginHike(plan, opts);
    expect(localStorage.getItem('ks-hike-recording')).toBe('hike-1');
    expect(get(s.pausedWords)).toContain('Recording');
  });
});

describe('what a pause has switched off', () => {
  const paused = async (alerts: boolean, p = plan) => {
    localStorage.setItem('ks-pocket-alerts', alerts ? '1' : '0');
    const s = await load();
    await s.beginHike(p, opts);
    f.recording = true;
    expect(get(s.pausedWords)).toBeNull();
    f.recording = false;
    return s;
  };
  it('is the recording, or the recording and the pocket alerts', async () => {
    expect(get((await paused(false)).pausedWords)).toBe('Recording paused');
    f.journal.clear();
    expect(get((await paused(true)).pausedWords)).toBe('Recording and pocket alerts paused');
    // The session is only on the phone after a reload.
    const s = await load();
    expect(get(s.hikeSession)).toBeNull();
    expect(get(s.pausedWords)).toBe('Recording and pocket alerts paused');
  });
  it('is the recording alone on a free walk, which has no alerts', async () => {
    expect(get((await paused(true, { ...plan, source: 'free', coords: [] })).pausedWords)).toBe('Recording paused');
  });
});

describe('resuming a paused recording', () => {
  it("carries the recording on and gives the recorder the hike's alerts again: pausing took them", async () => {
    localStorage.setItem('ks-pocket-alerts', '1');
    const s = await load();
    await s.beginHike(plan, opts);
    await vi.waitFor(() => expect(f.setAlerts).toHaveBeenCalled());
    f.setAlerts.mockClear();
    f.startTrack.mockClear();
    await s.resumeRecording();
    expect(f.startTrack).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(f.setAlerts).toHaveBeenCalledWith(expect.objectContaining({ hikeId: 'hike-1' })));
  });
  it('gives them again after a reload too, before hiking mode has been opened', async () => {
    localStorage.setItem('ks-pocket-alerts', '1');
    const s = await load();
    await s.beginHike(plan, opts);
    const again = await load();
    f.setAlerts.mockClear();
    await again.resumeRecording();
    await vi.waitFor(() => expect(f.setAlerts).toHaveBeenCalledWith(expect.objectContaining({ hikeId: 'hike-1' })));
  });
  it('only records on a hike without hiking mode', async () => {
    const s = await load();
    await s.resumeRecording();
    expect(f.startTrack).toHaveBeenCalledTimes(1);
    expect(f.setAlerts).not.toHaveBeenCalled();
    expect(f.clearAlerts).not.toHaveBeenCalled();
  });
});

describe('the recording at Finish', () => {
  it("files the hike's own recording as its track, which finishes the hike and empties the recorder", async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    f.points = [{ at: 1 }, { at: 2 }];
    await s.endHike({ visibility: 'FRIENDS' });
    expect(f.saveRecording).toHaveBeenCalledWith(expect.objectContaining({ activeHikeId: 'hike-1', routeId: null }));
    expect(f.journal.get('hike-1')!.finishedAt).not.toBeNull();
    expect(f.finishHike).not.toHaveBeenCalled();
    expect(f.points).toEqual([]);
    expect(localStorage.getItem('ks-hike-recording')).toBeNull();
    expect(get(s.hikeSession)).toBeNull();
  });

  it('keeps the points, the hike and the session when the track cannot be filed', async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    f.points = [{ at: 1 }, { at: 2 }];
    f.recording = true;
    f.saveRecording.mockRejectedValueOnce(new Error('disk full'));
    await expect(s.endHike({ visibility: 'FRIENDS' })).rejects.toThrow('disk full');
    expect(f.points).toHaveLength(2);
    expect(f.finishHike).not.toHaveBeenCalled();
    expect(f.journal.get('hike-1')!.finishedAt).toBeNull();
    expect(get(s.hikeSession)).not.toBeNull();
    expect(localStorage.getItem('ks-hike-recording')).toBe('hike-1');
    // Recording again, as it was; Finish again files it.
    expect(f.startTrack).toHaveBeenCalledTimes(2);
    await s.endHike({ visibility: 'FRIENDS' });
    expect(f.saveRecording).toHaveBeenCalledTimes(2);
    expect(get(s.hikeSession)).toBeNull();
  });

  it('one that ended earlier and cannot be filed is still going, and keeps its recording', async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    f.points = [1, 2, 3].map((min) => ({ at: T0 + min * 60_000 }));
    f.recording = true;
    f.saveRecording.mockRejectedValueOnce(new Error('disk full'));
    const at = new Date(T0 + 150_000).toISOString();
    await expect(s.endHike({ visibility: 'FRIENDS', at })).rejects.toThrow('disk full');
    expect(f.finishHike).not.toHaveBeenCalled();
    expect(f.journal.get('hike-1')!.finishedAt).toBeNull();
    expect(f.points).toHaveLength(3);
    expect(get(s.hikeSession)).not.toBeNull();
    expect(localStorage.getItem('ks-hike-recording')).toBe('hike-1');
    // Recording again, as it was; ended again, it is filed as its line.
    expect(f.startTrack).toHaveBeenCalledTimes(2);
    await s.endHike({ visibility: 'FRIENDS', at });
    expect(f.saveRecording).toHaveBeenLastCalledWith(expect.objectContaining({ activeHikeId: 'hike-1', visibility: 'FRIENDS', endAt: T0 + 150_000 }));
  });

  it("the hike's summary is of the part", async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    for (const [m, sec] of [[300, 10], [410, 25], [1100, 300], [1210, 330]]) walk(s, m, sec);
    expect(get(s.hikeSession)!.notices.passed.map((p) => p.id)).toEqual(['w', 'c']);
    // Passed after the hike ended, the cave is no part of it, recorded or not.
    const { passed } = await s.endHike({ visibility: 'FRIENDS', at: new Date(T0 + 60_000).toISOString() });
    expect(passed.map((p) => p.id)).toEqual(['w']);
  });

  it("does not file a recording the hiker started themselves", async () => {
    f.recording = true;
    const s = await load();
    await s.beginHike(plan, { ...opts, record: false });
    f.points = [{ at: 1 }, { at: 2 }];
    await s.endHike({ visibility: 'FRIENDS' });
    expect(f.saveRecording).not.toHaveBeenCalled();
    expect(f.finishHike).toHaveBeenCalledWith('hike-1', { visibility: 'FRIENDS' });
  });
});

describe('an answer given to a hike that is already finished', () => {
  const at = '2026-12-22T09:00:00.000Z';
  /** The journal as it is: finishing writes the answer, and so does changing it. */
  const real = () => {
    f.finishHike.mockImplementation(async (id: string, a: { visibility: string; at?: string }) => {
      Object.assign(f.journal.get(id)!, { finishedAt: a.at ?? 'now', visibility: a.visibility });
    });
    f.updateHike.mockImplementation(async (id: string, patch: object) => { Object.assign(f.journal.get(id)!, patch); });
  };

  it('the last answer is the one kept, when the recording could not be filed the first time', async () => {
    real();
    const s = await load();
    await s.beginHike(plan, opts);
    // Recorded after the time it ended, so none of it is the hike's line.
    f.points = [1, 2].map((min) => ({ at: Date.parse(at) + min * 60_000 }));
    f.saveRecording.mockRejectedValueOnce(new Error('disk full'));
    const failed = await s.finishAnyHike('hike-1', { visibility: 'FRIENDS', at }).catch((e: unknown) => e);
    // Not "still going": it is finished, and only its recording is not saved.
    expect(failed).toBeInstanceOf(s.HikeFinishedError);
    expect((failed as InstanceType<typeof s.HikeFinishedError>).unsaved).toBe('recording');
    expect(f.points).toHaveLength(2);
    await s.finishAnyHike('hike-1', { visibility: 'PRIVATE', at });
    expect(f.journal.get('hike-1')).toMatchObject({ finishedAt: at, visibility: 'PRIVATE' });
    expect(f.finishHike).toHaveBeenCalledTimes(1);
    expect(f.points).toEqual([]);
  });

  it('is kept when another phone finished it while it was being asked, and nothing is written when nothing changes', async () => {
    real();
    const s = await load();
    f.journal.set('h', { id: 'h', finishedAt: at, deleted: false, visibility: 'FRIENDS' });
    await s.finishAnyHike('h', { visibility: 'FRIENDS' });
    expect(f.updateHike).not.toHaveBeenCalled();
    await s.finishAnyHike('h', { visibility: 'PRIVATE' });
    expect(f.journal.get('h')).toMatchObject({ finishedAt: at, visibility: 'PRIVATE' });
  });

  it('one that cannot be written says that, not that the hike is still going', async () => {
    const s = await load();
    f.journal.set('h', { id: 'h', finishedAt: at, deleted: false, visibility: 'FRIENDS' });
    f.updateHike.mockRejectedValueOnce(new Error('full'));
    const failed = await s.finishAnyHike('h', { visibility: 'PRIVATE' }).catch((e: unknown) => e);
    expect((failed as InstanceType<typeof s.HikeFinishedError>).unsaved).toBe('answer');
  });

  it("changes nothing on a deleted hike, or an account's while signed out of it", async () => {
    const s = await load();
    f.journal.set('d', { id: 'd', finishedAt: null, deleted: true, visibility: 'FRIENDS' });
    f.journal.set('l', { id: 'l', finishedAt: at, deleted: false, visibility: 'FRIENDS', locked: true });
    await s.finishAnyHike('d', { visibility: 'PRIVATE' });
    await s.finishAnyHike('l', { visibility: 'PRIVATE' });
    expect(f.updateHike).not.toHaveBeenCalled();
  });
});

describe('discardHike', () => {
  it('throws the hike away, with its session and its own line, and files nothing', async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    f.deleteHike.mockClear(); f.clearTrack.mockClear();
    f.points = [{ at: T0 }, { at: T0 + 1000 }];
    Object.assign(f.journal.get('hike-1')!, { startedAt: new Date(T0).toISOString() });
    await s.discardHike('hike-1');
    expect(f.deleteHike).toHaveBeenCalledWith('hike-1');
    expect(f.finishHike).not.toHaveBeenCalled();
    expect(f.saveRecording).not.toHaveBeenCalled();
    expect(f.stopTrack).toHaveBeenCalled();
    expect(f.clearTrack).toHaveBeenCalled();
    expect(get(s.hikeSession)).toBeNull();
    expect(localStorage.getItem(s.HIKE_SESSION_KEY)).toBeNull();
    expect(localStorage.getItem('ks-hike-recording')).toBeNull();
  });

  it('one that could not be saved as discarded is still going, recording and all', async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    f.clearTrack.mockClear();
    f.deleteHike.mockRejectedValueOnce(new Error('full'));
    await expect(s.discardHike('hike-1')).rejects.toThrow('full');
    expect(get(s.hikeSession)).not.toBeNull();
    expect(f.clearTrack).not.toHaveBeenCalled();
  });

  it('one finished meanwhile on another phone is kept, says so, and hiking mode ends', async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    f.deleteHike.mockClear();
    f.journal.get('hike-1')!.finishedAt = '2026-12-22T09:00:00Z';
    f.points = [{ at: 1 }, { at: 2 }];
    f.clearTrack.mockClear();
    expect(await s.discardHike('hike-1')).toBe('kept');
    expect(f.deleteHike).not.toHaveBeenCalled();
    expect(get(s.hikeSession)).toBeNull();
    // Stopped, with what it recorded left on it to be saved.
    expect(f.stopTrack).toHaveBeenCalled();
    expect(f.clearTrack).not.toHaveBeenCalled();
  });
});

describe('finishAnyHike', () => {
  it('ends a session that is only saved on the phone, without touching live position', async () => {
    const first = await load();
    await first.beginHike(plan, opts);
    walk(first, 300, 10);
    walk(first, 410, 25);
    f.startLive.mockClear();
    const s = await load();
    const done = await s.finishAnyHike('hike-1', { visibility: 'FRIENDS' });
    expect(done.passed.map((p) => p.id)).toEqual(['w']);
    // The session is forgotten: its plan is handed on for the summary.
    expect(done.plan).toEqual(plan);
    expect(f.finishHike).toHaveBeenCalledWith('hike-1', { visibility: 'FRIENDS' });
    expect(f.stopTrack).toHaveBeenCalledTimes(1);
    expect(f.startLive).not.toHaveBeenCalled();
    expect(f.stopLive).not.toHaveBeenCalled();
    expect(localStorage.getItem(s.HIKE_SESSION_KEY)).toBeNull();
  });

  it("leaves another hike's session and recording alone", async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    f.journal.set('other', { id: 'other', finishedAt: null, deleted: false });
    expect((await s.finishAnyHike('other', { visibility: 'FRIENDS' })).plan).toBeNull();
    expect(f.finishHike).toHaveBeenCalledWith('other', { visibility: 'FRIENDS' });
    expect(get(s.hikeSession)!.hikeId).toBe('hike-1');
    expect(localStorage.getItem(s.HIKE_SESSION_KEY)).not.toBeNull();
    expect(f.stopTrack).not.toHaveBeenCalled();
    expect(f.stopLive).not.toHaveBeenCalled();
  });

  it('restoreHike refuses a hike the journal says is finished, and clears it', async () => {
    const first = await load();
    await first.beginHike(plan, opts);
    f.journal.get('hike-1')!.finishedAt = '2026-12-22T09:00:00Z';
    f.startLive.mockClear();
    const s = await load();
    expect(s.restoreHike('hike-1')).toBe(false);
    expect(localStorage.getItem(s.HIKE_SESSION_KEY)).toBeNull();
    expect(f.startLive).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(f.stopTrack).toHaveBeenCalledTimes(1));
  });
});

describe('endHike', () => {
  it('stops what it started, finishes the hike, clears the key and returns the passes', async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    walk(s, 300, 10);
    walk(s, 410, 25);
    const [a, b] = await Promise.all([s.endHike({ visibility: 'FRIENDS' }), s.endHike({ visibility: 'FRIENDS' })]);
    expect(a).toEqual(b);
    expect(a.hikeId).toBe('hike-1');
    expect(a.passed.map((p) => p.id)).toEqual(['w']);
    expect(f.stopTrack).toHaveBeenCalledTimes(1);
    expect(f.stopLive).toHaveBeenCalledWith(f.token);
    expect(f.finishHike).toHaveBeenCalledTimes(1);
    expect(f.finishHike).toHaveBeenCalledWith('hike-1', { visibility: 'FRIENDS' });
    expect(localStorage.getItem(s.HIKE_SESSION_KEY)).toBeNull();
    expect(get(s.hikeSession)).toBeNull();
  });

  it("leaves the hiker's own recording running, when the hike did not record", async () => {
    f.recording = true;
    const s = await load();
    await s.beginHike(plan, { ...opts, record: false });
    await s.endHike({ visibility: 'FRIENDS' });
    expect(f.stopTrack).not.toHaveBeenCalled();
  });

  it('does not move the finish of a hike finished elsewhere', async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    f.journal.get('hike-1')!.finishedAt = '2026-12-22T09:00:00Z';
    await s.endHike({ visibility: 'FRIENDS' });
    expect(f.finishHike).not.toHaveBeenCalled();
    expect(f.stopTrack).toHaveBeenCalledTimes(1);
  });

  it('reads the journal and finishes a hike it had not loaded yet', async () => {
    const first = await load();
    await first.beginHike(plan, opts);
    const onPhone = f.journal;
    f.journal = new Map();
    f.hydrate.mockImplementation(async () => { f.journal = onPhone; });
    const s = await load();
    s.restoreHike('hike-1');
    await s.endHike({ visibility: 'FRIENDS' });
    expect(f.hydrate).toHaveBeenCalledTimes(1);
    expect(f.finishHike).toHaveBeenCalledWith('hike-1', { visibility: 'FRIENDS' });
    expect(get(s.hikeSession)).toBeNull();
  });

  it('ends a hike the journal no longer has, without finishing it', async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    walk(s, 300, 10);
    walk(s, 410, 25);
    f.journal = new Map();
    const result = await s.endHike({ visibility: 'FRIENDS' });
    expect(f.hydrate).toHaveBeenCalledTimes(1);
    expect(f.finishHike).not.toHaveBeenCalled();
    expect(result.passed.map((p) => p.id)).toEqual(['w']);
    expect(f.stopTrack).toHaveBeenCalledTimes(1);
    expect(f.stopLive).toHaveBeenCalledWith(f.token);
    expect(localStorage.getItem(s.HIKE_SESSION_KEY)).toBeNull();
    expect(get(s.hikeSession)).toBeNull();
  });

  it('keeps the session when the finish cannot be saved, and can be tried again', async () => {
    const s = await load();
    await s.beginHike(plan, opts);
    f.finishHike.mockRejectedValueOnce(new Error('full'));
    await expect(s.endHike({ visibility: 'FRIENDS' })).rejects.toThrow('full');
    expect(get(s.hikeSession)).not.toBeNull();
    expect(f.stopTrack).not.toHaveBeenCalled();
    await s.endHike({ visibility: 'FRIENDS' });
    expect(get(s.hikeSession)).toBeNull();
  });

});

describe('alerts in your pocket', () => {
  const on = () => localStorage.setItem('ks-pocket-alerts', '1');
  /** The recorder plugin is imported when first used, so its calls land a moment later. */
  const sent = () => vi.dynamicImportSettled();

  it('are handed to the recorder once the hike is recording, with this hike and its landmarks', async () => {
    on();
    const s = await load();
    f.startTrack.mockImplementation(async () => expect(f.setAlerts).not.toHaveBeenCalled());
    await s.beginHike(plan, opts);
    await sent();
    expect(f.setAlerts).toHaveBeenCalledOnce();
    const payload = f.setAlerts.mock.calls[0][0];
    expect(payload.hikeId).toBe('hike-1');
    expect(payload.items.map((i: { id: string }) => i.id)).toEqual(['w', 'c']);
    expect(payload.outAndBack).toBe(false);
  });

  it('are not set when the switch is off, the hike does not record, or on the web', async () => {
    let s = await load();
    await s.beginHike(plan, opts);
    await sent();
    await s.endHike({ visibility: 'FRIENDS' });
    await sent();
    on();
    s = await load();
    await s.beginHike(plan, { ...opts, record: false });
    await sent();
    await s.endHike({ visibility: 'FRIENDS' });
    await sent();
    f.native = false;
    s = await load();
    await s.beginHike(plan, opts);
    await sent();
    await s.endHike({ visibility: 'FRIENDS' });
    await sent();
    expect(f.setAlerts).not.toHaveBeenCalled();
  });

  it('follow the switch while the hike is on, and not after it ends', async () => {
    const s = await load();
    const { pocketAlerts } = await import('./pocket');
    await s.beginHike(plan, opts);
    await sent();
    expect(f.setAlerts).not.toHaveBeenCalled();
    pocketAlerts.set(true);
    await sent();
    expect(f.setAlerts).toHaveBeenCalledOnce();
    f.clearAlerts.mockClear();
    pocketAlerts.set(false);
    await sent();
    expect(f.clearAlerts).toHaveBeenCalledOnce();
    await s.endHike({ visibility: 'FRIENDS' });
    await sent();
    f.setAlerts.mockClear();
    f.clearAlerts.mockClear();
    pocketAlerts.set(true);
    await sent();
    expect(f.setAlerts).not.toHaveBeenCalled();
    expect(f.clearAlerts).not.toHaveBeenCalled();
  });

  it('are sent again after a reload', async () => {
    on();
    const first = await load();
    await first.beginHike(plan, opts);
    await sent();
    f.setAlerts.mockClear();
    const s = await load();
    expect(s.restoreHike('hike-1')).toBe(true);
    await sent();
    expect(f.setAlerts).toHaveBeenCalledOnce();
    expect(f.setAlerts.mock.calls[0][0].hikeId).toBe('hike-1');
  });

  it('are cleared when the hike ends, recorded or not, even with the switch off', async () => {
    let s = await load();
    await s.beginHike(plan, { ...opts, record: false });
    await sent();
    f.clearAlerts.mockClear();
    await s.endHike({ visibility: 'FRIENDS' });
    await sent();
    expect(f.clearAlerts).toHaveBeenCalled();
    on();
    s = await load();
    await s.beginHike(plan, opts);
    await sent();
    f.clearAlerts.mockClear();
    await s.endHike({ visibility: 'FRIENDS' });
    await sent();
    expect(f.clearAlerts).toHaveBeenCalled();
  });

  it('are cleared for a saved hike that turns out to be finished, but not for another hike', async () => {
    on();
    const first = await load();
    await first.beginHike(plan, opts);
    await sent();
    f.journal.set('other', { id: 'other', finishedAt: null, deleted: false });
    f.clearAlerts.mockClear();
    await first.finishAnyHike('other', { visibility: 'FRIENDS' });
    await sent();
    expect(f.clearAlerts).not.toHaveBeenCalled();

    f.journal.get('hike-1')!.finishedAt = '2026-12-22T09:00:00Z';
    const s = await load();
    expect(s.restoreHike('hike-1')).toBe(false);
    await sent();
    expect(f.clearAlerts).toHaveBeenCalled();
  });

  it("are left armed when a different hike finishes with only the armed one's session saved", async () => {
    on();
    const first = await load();
    await first.beginHike(plan, opts);
    await sent();
    f.journal.set('other', { id: 'other', finishedAt: null, deleted: false });
    // A reload: nothing on screen, hike-1 only saved on the phone.
    const s = await load();
    f.clearAlerts.mockClear();
    await s.finishAnyHike('other', { visibility: 'FRIENDS' });
    await sent();
    expect(f.clearAlerts).not.toHaveBeenCalled();
    expect(s.savedHikeId()).toBe('hike-1');
    expect(s.savedPlan('hike-1')?.coords).toEqual(plan.coords);
    expect(s.savedPlan('hike-2')).toBeNull();
    // With nothing saved at all, finishing a hike still clears whatever the recorder holds.
    localStorage.removeItem(s.HIKE_SESSION_KEY);
    f.journal.set('third', { id: 'third', finishedAt: null, deleted: false });
    await s.finishAnyHike('third', { visibility: 'FRIENDS' });
    await sent();
    expect(f.clearAlerts).toHaveBeenCalledOnce();
  });

  it('turned on mid-hike, carry where hiking mode is', async () => {
    const s = await load();
    const { pocketAlerts } = await import('./pocket');
    await s.beginHike(plan, opts);
    await sent();
    walk(s, 300, 10);
    walk(s, 410, 25);
    pocketAlerts.set(true);
    await sent();
    expect(f.setAlerts).toHaveBeenCalledOnce();
    const payload = f.setAlerts.mock.calls[0][0];
    expect(payload.seed).toMatchObject({ phase: 'out', joinedAtM: expect.any(Number), off: false });
    expect(payload.seed.alongM).toBeCloseTo(410, 0);
    expect(payload.seed.shownIds).toEqual(get(s.hikeSession)!.notices.shownIds);
  });

  it('never stop a hike when the recorder refuses them', async () => {
    on();
    f.setAlerts.mockRejectedValue({ code: 'BAD_ALERTS' });
    f.clearAlerts.mockRejectedValue(new Error('gone'));
    const s = await load();
    await expect(s.beginHike(plan, opts)).resolves.toBe('hike-1');
    await expect(s.endHike({ visibility: 'FRIENDS' })).resolves.toMatchObject({ hikeId: 'hike-1' });
  });
});
