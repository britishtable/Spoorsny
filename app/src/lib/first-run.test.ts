import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  start: vi.fn(() => Symbol('live')),
  stop: vi.fn(),
  live: null as unknown as import('svelte/store').Writable<{ on: boolean; fix: unknown; problem: string | null }>
}));
vi.mock('$lib/position/live', async () => {
  const { writable } = await import('svelte/store');
  h.live = writable({ on: false, fix: null, problem: null });
  return { startLive: h.start, stopLive: h.stop, livePosition: h.live };
});

import { FIRST_RUN_KEY, askForLocation, finishFirstRun, shouldShowFirstRun } from './first-run';

beforeEach(() => {
  localStorage.clear();
  h.start.mockClear();
  h.stop.mockClear();
  h.live.set({ on: false, fix: null, problem: null });
});

describe('shouldShowFirstRun', () => {
  it('shows on the home page when it has not been done', () => {
    expect(shouldShowFirstRun('/', null)).toBe(true);
  });
  it('waits on any other page: a shared link lands where it points', () => {
    expect(shouldShowFirstRun('/route/x', null)).toBe(false);
    expect(shouldShowFirstRun('/f', null)).toBe(false);
    expect(shouldShowFirstRun('/settings', null)).toBe(false);
  });
  it('waits on a shared home-page link: an area or a purpose lands where it points', () => {
    expect(shouldShowFirstRun('/', null, new URLSearchParams('area=cederberg'))).toBe(false);
    expect(shouldShowFirstRun('/', null, new URLSearchParams('for=scrambles'))).toBe(false);
    expect(shouldShowFirstRun('/', null, new URLSearchParams(''))).toBe(true);
  });
  it('shows once only', () => {
    expect(shouldShowFirstRun('/', '1')).toBe(false);
  });
});

describe('finishFirstRun', () => {
  it('stores the done flag under its key', () => {
    finishFirstRun();
    expect(localStorage.getItem(FIRST_RUN_KEY)).toBe('1');
    expect(FIRST_RUN_KEY).toBe('ks-first-run-done');
    expect(shouldShowFirstRun('/', localStorage.getItem(FIRST_RUN_KEY))).toBe(false);
  });
});

describe('askForLocation', () => {
  it('starts the position watch, which brings up the system prompt', () => {
    askForLocation();
    expect(h.start).toHaveBeenCalledTimes(1);
  });
  it('stops its watch once the prompt is answered with a position', () => {
    askForLocation();
    const token = h.start.mock.results[0].value;
    h.live.set({ on: true, fix: { lat: -34, lon: 18.4, accuracy: 5 }, problem: null });
    expect(h.stop).toHaveBeenCalledWith(token);
  });
  it('stops its watch when the prompt is refused', () => {
    askForLocation();
    h.live.set({ on: true, fix: null, problem: 'denied' });
    expect(h.stop).toHaveBeenCalledTimes(1);
  });
  it('keeps waiting while there is no fix yet', () => {
    askForLocation();
    h.live.set({ on: true, fix: null, problem: 'unavailable' });
    expect(h.stop).not.toHaveBeenCalled();
  });
});
