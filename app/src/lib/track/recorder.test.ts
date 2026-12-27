import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { get } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TrackPoint } from './track';

type Emit = (f: TrackPoint) => void;
function fakeSource() {
  const s = {
    emit: null as Emit | null,
    stops: 0,
    starts: 0,
    async start(onFix: Emit) {
      s.starts++;
      s.emit = onFix;
      return async () => { s.stops++; s.emit = null; };
    }
  };
  return s;
}
const p = (lat: number, at: number): TrackPoint => ({ lon: 19.32, lat, at, accuracy: 5 });

let mod: typeof import('./recorder');
beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  vi.resetModules();
  mod = await import('./recorder');
});

describe('track recorder', () => {
  it('records accepted fixes and drops the rest', async () => {
    const src = fakeSource();
    await mod.initTrack(src);
    await mod.startTrack();
    src.emit!(p(-33.48, 1));
    src.emit!(p(-33.48005, 2)); // 5 m on: dropped
    src.emit!(p(-33.4802, 3));
    await mod.flushTrack();
    expect(get(mod.trackState).points).toHaveLength(2);
    expect(get(mod.trackState).recording).toBe(true);
  });

  it('keeps the track and resumes recording after the app restarts', async () => {
    const src = fakeSource();
    await mod.initTrack(src);
    await mod.startTrack();
    src.emit!(p(-33.48, 1));
    await mod.flushTrack();
    vi.resetModules();
    const again = await import('./recorder');
    const src2 = fakeSource();
    await again.initTrack(src2);
    expect(get(again.trackState).points).toHaveLength(1);
    expect(get(again.trackState).recording).toBe(true);
    expect(src2.starts).toBe(1);
  });

  it('stops the GPS and stays stopped across a restart', async () => {
    const src = fakeSource();
    await mod.initTrack(src);
    await mod.startTrack();
    await mod.stopTrack();
    expect(src.stops).toBe(1);
    vi.resetModules();
    const again = await import('./recorder');
    const src2 = fakeSource();
    await again.initTrack(src2);
    expect(get(again.trackState).recording).toBe(false);
    expect(src2.starts).toBe(0);
  });

  it('clears the track', async () => {
    const src = fakeSource();
    await mod.initTrack(src);
    await mod.startTrack();
    src.emit!(p(-33.48, 1));
    await mod.flushTrack();
    await mod.clearTrack();
    expect(get(mod.trackState).points).toEqual([]);
  });
});

describe('a pause', () => {
  const resumedAt = () => get(mod.trackState).points.filter((q) => q.resumed).map((q) => q.at);
  it('begins a new stretch at the first point after it, once, and keeps that through a restart', async () => {
    const src = fakeSource();
    await mod.initTrack(src);
    await mod.startTrack();
    src.emit!(p(-33.48, 1));
    src.emit!(p(-33.481, 2));
    await mod.stopTrack();
    await mod.startTrack();
    src.emit!(p(-33.49, 3));
    src.emit!(p(-33.491, 4));
    await mod.flushTrack();
    expect(resumedAt()).toEqual([3]);
    vi.resetModules();
    const again = await import('./recorder');
    const src2 = fakeSource();
    await again.initTrack(src2);
    src2.emit!(p(-33.492, 5)); // recording still: a restart is not a pause
    expect(get(again.trackState).points.map((q) => !!q.resumed)).toEqual([false, false, true, false, false]);
  });

  it('is remembered when the app is closed before the first point after it', async () => {
    const src = fakeSource();
    await mod.initTrack(src);
    await mod.startTrack();
    src.emit!(p(-33.48, 1));
    await mod.stopTrack();
    await mod.startTrack();
    vi.resetModules();
    mod = await import('./recorder');
    const src2 = fakeSource();
    await mod.initTrack(src2);
    src2.emit!(p(-33.49, 3));
    expect(resumedAt()).toEqual([3]);
  });

  it('is none for a recording started afresh, tapped twice, or cleared', async () => {
    const src = fakeSource();
    await mod.initTrack(src);
    await mod.startTrack();
    src.emit!(p(-33.48, 1));
    await mod.startTrack(); // already recording: a hike started over the hiker's own recording
    src.emit!(p(-33.481, 2));
    await mod.stopTrack();
    await mod.startTrack();
    await mod.clearTrack();
    src.emit!(p(-33.49, 3));
    src.emit!(p(-33.491, 4));
    await mod.flushTrack();
    expect(resumedAt()).toEqual([]);
  });

  it('tapped while the GPS is still starting stops it all the same', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let stops = 0;
    await mod.initTrack({ async start() { await gate; return async () => { stops++; }; } });
    const started = mod.startTrack();
    await vi.waitFor(() => expect(get(mod.trackState).recording).toBe(true));
    const paused = mod.stopTrack();
    release();
    await Promise.all([started, paused]);
    expect(stops).toBe(1);
    expect(get(mod.trackState).recording).toBe(false);
  });
});

describe('before the saved track has been read', () => {
  it('the recorder says it is not ready, so nothing is called paused', async () => {
    expect(get(mod.trackState).ready).toBe(false);
    await mod.initTrack(fakeSource());
    expect(get(mod.trackState).ready).toBe(true);
  });
});

describe('track recorder start-up', () => {
  it('starts one watch even when start is tapped while the GPS is still starting', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const src = { starts: 0, async start() { src.starts++; await gate; return async () => {}; } };
    await mod.initTrack(src);
    const a = mod.startTrack();
    const b = mod.startTrack();
    await new Promise((r) => setTimeout(r, 50)); // both starts are now waiting on the GPS
    release();
    await Promise.all([a, b]);
    expect(src.starts).toBe(1);
  });
});

describe('waypoints', () => {
  it('adds, notes, keeps across a restart and deletes a waypoint', async () => {
    await mod.initTrack(fakeSource());
    const id = await mod.addWaypoint({ lon: 19.38, lat: -33.49, at: 5 });
    await mod.noteWaypoint(id, 'water here');
    expect(get(mod.waypoints)).toEqual([{ id, lon: 19.38, lat: -33.49, at: 5, note: 'water here' }]);
    vi.resetModules();
    const again = await import('./recorder');
    await again.initTrack(fakeSource());
    expect(get(again.waypoints)).toEqual([{ id, lon: 19.38, lat: -33.49, at: 5, note: 'water here' }]);
    await again.deleteWaypoint(id);
    expect(get(again.waypoints)).toEqual([]);
  });

  it('keeps the track when the database moves from version 1 to 2', async () => {
    const { openDB } = await import('idb');
    const v1 = await openDB('kaapspoor-track', 1, { upgrade(d) { d.createObjectStore('points', { autoIncrement: true }); d.createObjectStore('meta'); } });
    await v1.add('points', p(-33.48, 1));
    v1.close();
    await mod.initTrack(fakeSource());
    expect(get(mod.trackState).points).toHaveLength(1);
    expect(get(mod.waypoints)).toEqual([]);
  });
});

describe('battery saver while recording', () => {
  it('restarts the GPS with the new step, and judges fixes by it', async () => {
    const steps: number[] = [];
    let emit: ((f: TrackPoint) => void) | null = null;
    const src = { async start(onFix: (f: TrackPoint) => void, _e: unknown, step?: number) { steps.push(step ?? -1); emit = onFix; return async () => {}; } };
    await mod.initTrack(src as never);
    await mod.startTrack();
    await mod.setTrackStep(40);
    expect(steps).toEqual([15, 40]);
    emit!(p(-33.48, 1));
    emit!(p(-33.4802, 2)); // 22 m on: under the 40 m step
    await mod.flushTrack();
    expect(get(mod.trackState).points).toHaveLength(1);
  });
  it('keeps the step it was given while the GPS was still starting', async () => {
    let release: (() => void) | null = null;
    const steps: number[] = [];
    const src = {
      async start(_f: unknown, _e: unknown, step: number) {
        steps.push(step);
        if (steps.length === 1) await new Promise<void>((r) => (release = r));
        return async () => {};
      }
    };
    await mod.initTrack(src as never);
    const started = mod.startTrack();
    // Until the GPS has really been asked: one turn of the timer queue was not always
    // enough for startTrack to get that far, and then there was nothing to release.
    await vi.waitFor(() => expect(release).not.toBeNull());
    const changed = mod.setTrackStep(40);
    release!();
    await started;
    await changed;
    expect(steps).toEqual([15, 40]);
  });

  it('does not restart the GPS when recording stopped during a step change', async () => {
    const src = fakeSource();
    await mod.initTrack(src);
    await mod.startTrack();
    const changed = mod.setTrackStep(40);
    await mod.stopTrack();
    await changed;
    expect(src.emit).toBeNull();
    expect(get(mod.trackState).recording).toBe(false);
  });

  it('keeps recording when stopping the old watch fails', async () => {
    const src = fakeSource();
    let first = true;
    const start = src.start.bind(src);
    src.start = async (f: Emit) => {
      const stop = await start(f);
      if (first) { first = false; return async () => { throw new Error('plugin'); }; }
      return stop;
    };
    await mod.initTrack(src);
    await mod.startTrack();
    await mod.setTrackStep(40);
    expect(src.starts).toBe(2);
    expect(get(mod.trackState).recording).toBe(true);
  });
});

describe('a source that records by itself (the Android recorder)', () => {
  function ownSource(nativeRecording: boolean | null = null) {
    const s = {
      emit: null as Emit | null,
      stopped: null as (() => void) | null,
      starts: 0, stops: 0, clears: 0, steps: [] as number[],
      async start(onFix: Emit, _e: unknown, _step?: number, onStopped?: () => void) {
        s.starts++; s.emit = onFix; s.stopped = onStopped ?? null;
        return async () => { s.stops++; };
      },
      async clear() { s.clears++; },
      async setStep(m: number) { s.steps.push(m); },
      ...(nativeRecording === null ? {} : { recording: async () => nativeRecording })
    };
    return s;
  }

  it('clears the source’s own store with the track, or old points would come back', async () => {
    const src = ownSource();
    await mod.initTrack(src);
    await mod.startTrack();
    src.emit!(p(-33.48, 1));
    await mod.clearTrack();
    expect(src.clears).toBe(1);
    expect(get(mod.trackState).points).toEqual([]);
  });

  it('changes the step without stopping the recording', async () => {
    const src = ownSource();
    await mod.initTrack(src);
    await mod.startTrack();
    await mod.setTrackStep(40);
    expect(src.steps).toEqual([40]);
    expect(src.starts).toBe(1);
    expect(src.stops).toBe(0);
  });

  it('shows the recording as off when it was stopped outside the page', async () => {
    const src = ownSource();
    await mod.initTrack(src);
    await mod.startTrack();
    src.stopped!();
    await mod.flushTrack();
    expect(get(mod.trackState).recording).toBe(false);
    // and it stays off after a restart
    vi.resetModules();
    const again = await import('./recorder');
    const src2 = ownSource();
    await again.initTrack(src2);
    expect(get(again.trackState).recording).toBe(false);
    // tapping Record again starts a fresh watch
    await again.startTrack();
    expect(src2.starts).toBe(1);
  });

  it('takes what the source stored before the pause as walked before it', async () => {
    const waiting: TrackPoint[] = [];
    const src = { ...ownSource(false), async catchUp(onFix: Emit) { for (const q of waiting.splice(0)) onFix(q); } };
    // Paused from its notification while the page was gone: read as the app opens.
    waiting.push(p(-33.48, 1), p(-33.481, 2));
    await mod.initTrack(src);
    await vi.waitFor(() => expect(get(mod.trackState).points).toHaveLength(2));
    expect(get(mod.trackState).recording).toBe(false);
    waiting.push(p(-33.482, 3));
    await mod.startTrack();
    waiting.push(p(-33.49, 4), p(-33.491, 5));
    await mod.stopTrack();
    expect(get(mod.trackState).points.map((q) => [q.at, !!q.resumed])).toEqual([[1, false], [2, false], [3, false], [4, true], [5, false]]);
  });

  it('that failed and then stopped goes on saying why, until it is started again or paused by the hiker', async () => {
    let fail: (m: string) => void = () => {};
    const src = { ...ownSource(), async start(_f: Emit, onError: (m: string, ended?: boolean) => void, _s?: number, onStopped?: () => void) {
      fail = (m) => { onError(m, true); onStopped?.(); };
      return async () => {};
    } };
    await mod.initTrack(src);
    await mod.startTrack();
    fail('Location is off for Spoorsny.');
    expect(get(mod.trackState)).toMatchObject({ recording: false, problem: 'Location is off for Spoorsny.' });
    await mod.startTrack();
    expect(get(mod.trackState)).toMatchObject({ recording: true, problem: null });
    fail('Location is off for Spoorsny.');
    await mod.stopTrack();
    expect(get(mod.trackState).problem).toBeNull();
  });

  it('stopped while it waits for a fix no longer says that it waits', async () => {
    let [say, stopped]: [(m: string, ended?: boolean) => void, () => void] = [() => {}, () => {}];
    const src = { ...ownSource(), async start(_f: Emit, onError: (m: string, ended?: boolean) => void, _s?: number, onStopped?: () => void) {
      [say, stopped] = [onError, onStopped!];
      return async () => {};
    } };
    await mod.initTrack(src);
    await mod.startTrack();
    say('The phone has no GPS fix just now. The track carries on when it gets one.');
    expect(get(mod.trackState).problem).toContain('carries on');
    stopped();
    expect(get(mod.trackState)).toMatchObject({ recording: false, problem: null });
    // A reason, then waiting: what it waited for is not why it stopped.
    await mod.startTrack();
    say('Location is off for Spoorsny.', true);
    say('The phone has no GPS fix just now. The track carries on when it gets one.');
    stopped();
    expect(get(mod.trackState).problem).toBe('Location is off for Spoorsny.');
  });

  it('is not started before the saved track has been read: it carries that on, in a new stretch', async () => {
    await mod.initTrack(ownSource());
    await mod.startTrack();
    const src = ownSource();
    await mod.stopTrack();
    vi.resetModules();
    const again = await import('./recorder');
    const starting = again.startTrack();
    await new Promise((r) => setTimeout(r, 50));
    expect(get(again.trackState).recording).toBe(false);
    await again.initTrack(src);
    await starting;
    expect(get(again.trackState).recording).toBe(true);
    expect(src.starts).toBe(1);
  });

  it('says so when nothing has connected it after a while', async () => {
    vi.resetModules();
    const alone = await import('./recorder');
    vi.useFakeTimers();
    try {
      const starting = alone.startTrack();
      const said = expect(starting).rejects.toBeInstanceOf(alone.TrackNotReadError);
      await vi.advanceTimersByTimeAsync(alone.CONNECT_MS);
      await said;
    } finally {
      vi.useRealTimers();
    }
  });

  it('can be started again after the phone refused the first time', async () => {
    let refuse = true;
    const src = { ...ownSource(), starts: 0, async start(_f: Emit, onError: (m: string) => void, _s?: number, onStopped?: () => void) {
      src.starts++;
      if (refuse) { onStopped?.(); onError('Location is off.'); }
      return async () => {};
    } };
    await mod.initTrack(src);
    await mod.startTrack();
    expect(get(mod.trackState)).toMatchObject({ recording: false, problem: 'Location is off.' });
    refuse = false;
    await mod.startTrack();
    expect(src.starts).toBe(2);
    expect(get(mod.trackState)).toMatchObject({ recording: true, problem: null });
  });

  /** The phone can't write down that it is recording. */
  function fullPhone() {
    const put = IDBObjectStore.prototype.put;
    return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, ...args: Parameters<typeof put>) {
      if (args[1] === 'recording') throw new DOMException('full', 'QuotaExceededError');
      return put.apply(this, args);
    });
  }

  it('that cannot start says so to whoever started it and on the map, until one does', async () => {
    const src = ownSource();
    await mod.initTrack(src);
    const full = fullPhone();
    await expect(mod.startTrack()).rejects.toThrow('full');
    expect(get(mod.trackState)).toMatchObject({ recording: false, problem: "The track couldn't start recording. Try again." });
    full.mockRestore();
    await mod.startTrack();
    expect(get(mod.trackState)).toMatchObject({ recording: true, problem: null });
    await mod.stopTrack();
    expect(get(mod.trackState).problem).toBeNull();
  });

  it('that cannot be paused goes on, says so, and can be paused after all', async () => {
    let stuck = true;
    let stops = 0;
    const src = { ...ownSource(), start: async () => async () => { stops++; if (stuck) throw new Error('bridge gone'); } };
    await mod.initTrack(src);
    await mod.startTrack();
    await expect(mod.stopTrack()).rejects.toThrow('bridge gone');
    expect(get(mod.trackState)).toMatchObject({ recording: true, problem: "The track couldn't pause, so it is still recording. Try again." });
    stuck = false;
    await mod.stopTrack();
    expect(stops).toBe(2);
    expect(get(mod.trackState)).toMatchObject({ recording: false, problem: null });
  });

  it('whose source fails is not called recording', async () => {
    const src = { ...ownSource(), start: async () => { throw new Error('no plugin'); } };
    await mod.initTrack(src);
    await expect(mod.startTrack()).rejects.toThrow('no plugin');
    expect(get(mod.trackState)).toMatchObject({ recording: false, problem: "The track couldn't start recording. Try again." });
  });

  it('believes the source, not its own note, about whether a recording is on at start-up', async () => {
    const src = ownSource();
    await mod.initTrack(src);
    await mod.startTrack(); // the page's note now says recording
    vi.resetModules();
    const again = await import('./recorder');
    const off = ownSource(false); // but it was stopped from the notification while the page slept
    await again.initTrack(off);
    expect(get(again.trackState).recording).toBe(false);
    expect(off.starts).toBe(0);
    vi.resetModules();
    const third = await import('./recorder');
    const on = ownSource(true);
    await third.initTrack(on);
    expect(get(third.trackState).recording).toBe(true);
    expect(on.starts).toBe(1);
  });
});
