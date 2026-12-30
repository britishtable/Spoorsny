import { render, screen, fireEvent } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HikeStrip from './HikeStrip.svelte';
import { layersOpen } from '$lib/map/guidance';
import { largerText } from '$lib/text-scale';
import type { HikeProgress } from '$lib/hike/progress';

const h = vi.hoisted(() => ({
  session: null as unknown as import('svelte/store').Writable<unknown>,
  live: null as unknown as import('svelte/store').Writable<unknown>,
  track: null as unknown as import('svelte/store').Writable<unknown>,
  paused: null as unknown as import('svelte/store').Writable<string | null>,
  turn: vi.fn(),
  finish: vi.fn(),
  pace: null as number | null
}));
vi.mock('$lib/hike/session.svelte', async () => {
  const { writable } = await import('svelte/store');
  h.session = writable(null);
  h.paused = writable(null);
  return { hikeSession: h.session, pausedWords: h.paused };
});
vi.mock('$lib/position/live', async () => {
  const { writable } = await import('svelte/store');
  h.live = writable({ on: true, fix: null, problem: null });
  return { livePosition: h.live };
});
vi.mock('$lib/hike/finish', () => ({ finishEstimator: () => ({ at: h.finish, pace: () => h.pace }) }));
vi.mock('$lib/track/recorder', async () => {
  const { writable } = await import('svelte/store');
  return { trackState: (h.track = writable({ recording: false, points: [], problem: null })) };
});
vi.mock('$lib/hike/turnaround', () => ({ turnaroundLine: h.turn }));

const progress = (over: Partial<HikeProgress> = {}): HikeProgress => ({
  phase: 'out', doneM: 2100, leftM: 1400, leftLabel: 'to the turnaround', alongM: 2100, furthestM: 2100,
  joinedAtM: 0, offM: 5, off: false, toStart: null, toRoute: null, turnedNow: false, status: null,
  fallCount: 0, ...over
});
const item = (id: string, name: string, alongM: number) =>
  ({ id, name, kind: 'viewpoint', own: false, lon: 18.4, lat: -34, alongM, offM: 5, side: 'left' });
const items = [item('b', 'Breakfast Rock', 2420), item('w', 'Waterfall', 3200), item('t', 'Top', 4100), item('x', 'Beyond', 5000)];
const plan = { source: 'route', routeIds: ['r'], label: 'R', shape: 'out-and-back', coords: [[18.4, -34, 0], [18.4, -33.9, 0]], regionId: 'cape' };
const session = (p: HikeProgress | null, over = {}) => ({ hikeId: 'h', plan, progress: p, items, peek: false, ...over });

const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();
const line1 = () => text(screen.getByRole('status'));
const show = (p: HikeProgress | null) => {
  h.session.set(session(p));
  return render(HikeStrip, { onopen: vi.fn() });
};

beforeEach(() => {
  h.turn.mockReset().mockReturnValue(null);
  h.finish.mockReset().mockReturnValue(null);
  h.session.set(null);
  h.live.set({ on: true, fix: null, problem: null });
  largerText.set(false);
  h.paused.set(null);
});
afterEach(() => vi.useRealTimers());

// The strip measures itself; jsdom has no ResizeObserver, and nothing here depends on a size.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

describe('a paused recording', () => {
  it('is said in the strip while it lasts, without being announced over and over', async () => {
    show(progress());
    expect(screen.queryByText('Recording paused')).toBeNull();
    h.paused.set('Recording paused');
    await tick();
    expect(screen.getByText('Recording paused').closest('[aria-live], [role="status"], [role="alert"]')).toBeNull();
    h.paused.set('Recording and pocket alerts paused');
    await tick();
    expect(screen.getByText('Recording and pocket alerts paused')).toBeTruthy();
    h.paused.set(null);
    await tick();
    expect(screen.queryByText('Recording paused')).toBeNull();
  });
});

describe('how high and how long', () => {
  it("says the line's height where the hiker is and the time since the start, unannounced, and no height off the line", async () => {
    const line = { ...plan, coords: [[18.4, -34, 100], [18.4, -33.999, 200]] };
    const over = { plan: line, startedAt: Date.now() - 65 * 60_000, lastFixAt: Date.now() };
    h.session.set(session(progress({ alongM: 55.6 }), over));
    render(HikeStrip, { onopen: vi.fn() });
    expect(screen.getByText('Elevation 150 m').closest('[aria-live], [role="status"]')).toBeNull();
    expect(screen.getByText('1 h 05')).toBeTruthy();
    h.session.set(session(progress({ alongM: 55.6, off: true, offM: 60 }), over));
    await tick();
    expect(screen.queryByText(/^Elevation/)).toBeNull();
  });
  it('says no height once the last fix is minutes old, unless the hiker is being recorded, at rest', async () => {
    const line = { ...plan, coords: [[18.4, -34, 100], [18.4, -33.999, 200]] };
    h.session.set(session(progress({ alongM: 55.6 }), { plan: line, startedAt: Date.now() - 65 * 60_000, lastFixAt: Date.now() - 180_000 }));
    render(HikeStrip, { onopen: vi.fn() });
    expect(screen.queryByText(/^Elevation/)).toBeNull();
    h.track.set({ recording: true, points: [], problem: null });
    await tick();
    expect(screen.getByText('Elevation 150 m')).toBeTruthy();
    h.track.set({ recording: false, points: [], problem: null });
  });
  it('with the Layers list open over the whole map, keeps to its first line', async () => {
    h.session.set(session(progress(), { peek: true }));
    render(HikeStrip, { onopen: vi.fn() });
    expect(screen.getByTestId('hike-strip').classList.contains('folded')).toBe(false);
    layersOpen.set(true);
    await tick();
    expect(screen.getByTestId('hike-strip').classList.contains('folded')).toBe(true);
    layersOpen.set(false);
    await tick();
    expect(screen.getByTestId('hike-strip').classList.contains('folded')).toBe(false);
  });
});

describe('HikeStrip line 1', () => {
  it('says done and left to the turnaround', () => {
    show(progress());
    expect(line1()).toBe('2.1 km done · 1.4 km to the turnaround');
    expect(screen.getByRole('status').getAttribute('aria-live')).toBe('polite');
    expect(screen.getAllByRole('status')).toHaveLength(1);
  });
  it('heads to the start', () => {
    show(progress({ phase: 'to-start', alongM: null, leftM: null, leftLabel: null, toStart: { metres: 400, bearing: 'NE', deg: 45 } }));
    expect(line1()).toBe('Head to the start · 400 m NE');
  });
  it('warns when off route, with the side the route is on', () => {
    show(progress({ off: true, offM: 60, toRoute: { point: [18.4, -34], side: 'right' } }));
    expect(line1()).toBe('Off route by 60 m · the route is to your right');
    expect(screen.getByRole('status').getAttribute('data-tone')).toBe('warn');
  });
  it('says what is done and for how long on a free walk', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.parse('2026-12-23T10:00:00Z'));
    h.session.set(session(progress({ phase: 'free', alongM: null, leftM: null, leftLabel: null }), {
      plan: { ...plan, source: 'free', shape: null, coords: [] },
      startedAt: Date.parse('2026-12-23T08:55:00Z')
    }));
    render(HikeStrip, { onopen: vi.fn() });
    expect(line1()).toBe('2.1 km done · 1 h 05');
  });

  it('on a free walk, names the landmarks nearest the hiker, and the turn back from when it began', () => {
    const startedAt = Date.parse('2026-12-23T08:55:00Z');
    h.live.set({ on: true, fix: { lon: 18.4, lat: -34, accuracy: 5, at: 0 }, problem: null });
    const near = { ...item('n', 'Bench', 0), lat: -34 + 300 / 111_195 };
    const far = { ...item('f', 'Far Peak', 0), lat: -34 + 9000 / 111_195 };
    h.session.set(session(progress({ phase: 'free', alongM: null, leftM: null, leftLabel: null }), {
      plan: { ...plan, source: 'free', shape: null, coords: [] },
      items: [far, near],
      startedAt
    }));
    render(HikeStrip, { onopen: vi.fn() });
    expect(screen.getByRole('button', { name: 'Bench 300 m N' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Far Peak/ })).toBeNull();
    expect(h.turn).toHaveBeenCalledWith(expect.objectContaining({ startedAt }));
  });
  it('waits before there is any progress', () => {
    show(null);
    expect(line1()).toBe('Waiting for your position…');
  });
  it('says Heading back once on turning, for half a minute, then the distances', async () => {
    vi.useFakeTimers();
    const back = { phase: 'back' as const, leftLabel: 'to the start' as const };
    show(progress({ ...back, turnedNow: true }));
    await tick();
    expect(line1()).toBe('Heading back');
    h.session.set(session(progress({ ...back })));
    await tick();
    expect(line1()).toBe('Heading back');
    vi.advanceTimersByTime(30_000);
    await tick();
    expect(line1()).toBe('2.1 km done · 1.4 km to the start');
  });
});

describe('HikeStrip ahead and turnaround', () => {
  it('shows the next three as buttons that open the item', async () => {
    const onopen = vi.fn();
    h.session.set(session(progress()));
    render(HikeStrip, { onopen });
    const names = screen.getAllByRole('button').map(text);
    expect(names).toEqual(['Breakfast Rock 320 m', 'Waterfall 1.1 km', 'Top 2.0 km']);
    await fireEvent.click(screen.getByRole('button', { name: /Waterfall/ }));
    expect(onopen).toHaveBeenCalledWith(expect.objectContaining({ id: 'w' }));
  });
  it('shows the turnaround line with its tone, worked out from the latest fix', () => {
    h.turn.mockReturnValue({ text: 'Turn back now to be down before dark', tone: 'warn' });
    h.live.set({ on: true, fix: { lon: 18.5, lat: -33.9, accuracy: 5, at: 0 }, problem: null });
    show(progress());
    const line = screen.getByText('Turn back now to be down before dark');
    expect(line.getAttribute('data-tone')).toBe('warn');
    expect(h.turn).toHaveBeenLastCalledWith(expect.objectContaining({ at: [18.5, -33.9], pace: 1 }));
  });
  it('says when the walk will finish once there is an estimate, and nothing in its place before', async () => {
    show(progress());
    expect(screen.queryByText(/^Finish/)).toBeNull();
    h.finish.mockReturnValue({ text: 'Finish about 11:40', at: 123 });
    h.session.set(session(progress({ doneM: 2200 })));
    await tick();
    expect(screen.getByText('Finish about 11:40')).toBeTruthy();
    // Whether that is in the dark is the warning's to say.
    expect(h.turn).toHaveBeenLastCalledWith(expect.objectContaining({ finishAt: 123 }));
  });

  it('has the warning in full, and in short for where that has no room', () => {
    const [text, short] = ["Turn back by 14:25. Going on to the end, you'd finish after dark · sunset 17:44", 'Turn back before the end, by 14:25 · sunset 17:44'];
    h.turn.mockReturnValueOnce({ text, short, tone: 'warn' });
    show(progress());
    expect(screen.getByText(text).className).toContain('full');
    expect(screen.getByText(short).className).toContain('short');
  });
  it('uses the start of the line when there is no fix, and shows a normal tone', () => {
    h.turn.mockReturnValue({ text: 'Turn back by 15:10', tone: 'normal' });
    show(progress());
    expect(screen.getByText('Turn back by 15:10').getAttribute('data-tone')).toBe('normal');
    expect(h.turn).toHaveBeenLastCalledWith(expect.objectContaining({ at: [18.4, -34] }));
  });
});

describe('HikeStrip larger type', () => {
  const boost = () => document.documentElement.style.getPropertyValue('--ks-strip-boost');
  it('boosts the strip with larger text, follows the switch and clears on destroy', async () => {
    const view = show(progress());
    expect(boost()).toBe('1');
    largerText.set(true);
    expect(boost()).toBe('1.2');
    largerText.set(false);
    expect(boost()).toBe('1');
    view.unmount();
    expect(boost()).toBe('');
  });
  it('starts boosted when larger text is already on', () => {
    largerText.set(true);
    show(progress());
    expect(boost()).toBe('1.2');
  });
  it('has 44 px ahead buttons', () => {
    const src = readFileSync('src/lib/components/HikeStrip.svelte', 'utf8');
    expect(src).toMatch(/\.ahead button\s*\{[^}]*min-height:\s*44px/);
  });
});
