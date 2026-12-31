import { render, screen, fireEvent, waitFor, within } from '@testing-library/svelte';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { Point3 } from '../map/profile';
import 'fake-indexeddb/auto';

const h = vi.hoisted(() => ({
  native: true,
  unsaved: false,
  asked: 0,
  begin: vi.fn(async (_plan: unknown, _opts: unknown) => 'hike-1'),
  candidates: vi.fn(async (..._a: unknown[]): Promise<unknown[]> => []),
  goto: vi.fn(async (_url: string) => {}),
  session: null as unknown,
  summarise: vi.fn(async (_id: string, _done: unknown) => {})
}));
vi.mock('$lib/native/flag', () => ({ get NATIVE() { return h.native; } }));
vi.mock('$lib/hike/session.svelte', () => ({
  beginHike: (p: unknown, o: unknown) => h.begin(p, o),
  hikeSession: { subscribe: (run: (s: unknown) => void) => (run(h.session), () => {}) }
}));
vi.mock('$lib/hike/summary-view', () => ({ summariseFinished: (id: string, done: unknown) => h.summarise(id, done) }));
vi.mock('$lib/hike/notables', () => ({
  hikeCandidates: (...a: unknown[]) => h.candidates(...a),
  archiveTileFetch: () => async () => null
}));
vi.mock('$app/navigation', () => ({ goto: (url: string) => h.goto(url) }));
vi.mock('$lib/hike/unsaved-track', async () => {
  const { readable } = await import('svelte/store');
  class UnsavedTrackError extends Error {}
  return {
    UnsavedTrackError,
    unsavedTrack: readable({ figures: '6.2 km · 3 h 10', running: false }),
    emptyRecorder: async () => { h.asked++; if (h.unsaved) throw new UnsavedTrackError(); },
    saveUnsavedTrack: async () => { h.unsaved = false; },
    clearUnsavedTrack: async () => { h.unsaved = false; }
  };
});

import StartHikeSheet from './StartHikeSheet.svelte';
import { ActiveHikeError, replaceAll, startHike } from '../journal/store';
import { NotMovedError } from '../library/move-stores';

// Skeleton Gorge goes up; Nursery Ravine starts beside it and tops out 300 m from its top.
const skeleton: Point3[] = [[18.432, -33.987, 100], [18.425, -33.982, 500], [18.418, -33.978, 700]];
const nursery: Point3[] = [[18.4322, -33.9871, 100], [18.424, -33.987, 500], [18.418, -33.9807, 700]];
const route = { id: 'skeleton-gorge', title: 'Skeleton Gorge' };
const candidates = [{ id: 'nursery-ravine', title: 'Nursery Ravine', coords: nursery }];

let network: unknown;
beforeEach(async () => {
  await replaceAll({ hikes: [], routeNotes: [] });
  h.session = null;
  h.summarise.mockClear();
  h.native = true;
  h.unsaved = false;
  h.asked = 0;
  network = null;
  h.begin.mockReset().mockResolvedValue('hike-1');
  h.candidates.mockReset().mockResolvedValue([]);
  h.goto.mockClear();
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    String(url).includes('network-') && network
      ? { ok: true, json: async () => network }
      : { ok: false, json: async () => ({}) }));
});
afterEach(() => vi.unstubAllGlobals());

const text = (el: Element) => el.textContent!.replace(/\s+/g, ' ').trim();
const WEB_LINE = "On the website, hiking mode guides you but doesn't record or alert in your pocket.";

function show(over: Record<string, unknown> = {}) {
  const onstart = vi.fn(async (_record: boolean) => {});
  const onclose = vi.fn();
  const r = render(StartHikeSheet, { route, coords: skeleton, candidates, onstart, onclose, ...over });
  return { ...r, onstart, onclose };
}
const hikingMode = () => screen.getByRole('checkbox', { name: /^Hiking mode/ }) as HTMLInputElement;
const start = () => screen.getByRole('button', { name: 'Start' }) as HTMLButtonElement;
const plan = () => h.begin.mock.calls[0][0] as { shape: string; source: string; coords: Point3[]; routeIds: string[] };
const opts = () => h.begin.mock.calls[0][1] as Record<string, unknown>;

describe('StartHikeSheet', () => {
  it('says what the line leaves out once Hiking mode is ticked', async () => {
    show({ lineNote: 'Hiking mode follows the main line.' });
    expect(screen.queryByText('Hiking mode follows the main line.')).toBeNull();
    await fireEvent.click(hikingMode());
    expect(screen.getByText('Hiking mode follows the main line.')).toBeTruthy();
  });
  it('has Hiking mode unchecked, explained, and no route choices until it is ticked', async () => {
    show();
    expect(hikingMode().checked).toBe(false);
    expect(text(screen.getByRole('dialog'))).toContain("Shows only this hike on the map, what's ahead and when to turn back, and warns you if you leave the route.");
    expect(screen.queryByRole('radio')).toBeNull();
    await fireEvent.click(hikingMode());
    expect(screen.getByRole('radio', { name: 'Back the same way' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'End somewhere else' })).toBeTruthy();
  });

  it('with Hiking mode off, Start is the plain start: no session, no navigation', async () => {
    const { onstart } = show();
    await fireEvent.click(start());
    await waitFor(() => expect(onstart).toHaveBeenCalledWith(true));
    expect(h.begin).not.toHaveBeenCalled();
    expect(h.goto).not.toHaveBeenCalled();
  });

  for (const mode of ['off', 'on']) {
    it(`with Hiking mode ${mode} and a track not saved, asks first; Save saves it and the hike starts`, async () => {
      h.unsaved = true;
      const { onstart } = show();
      const started = mode === 'on' ? h.begin : onstart;
      if (mode === 'on') await fireEvent.click(hikingMode());
      await fireEvent.click(start());
      await screen.findByRole('dialog', { name: 'You have an unsaved recording' });
      expect(started).not.toHaveBeenCalled();
      await fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(started).toHaveBeenCalledTimes(1));
      expect(screen.queryByRole('dialog', { name: 'You have an unsaved recording' })).toBeNull();
    });
  }
  it('Cancel at the question goes back to the sheet, with nothing started', async () => {
    h.unsaved = true;
    const { onstart, onclose } = show();
    await fireEvent.click(start());
    const ask = await screen.findByRole('dialog', { name: 'You have an unsaved recording' });
    await fireEvent.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'You have an unsaved recording' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Start hike' })).toBeTruthy();
    expect(onstart).not.toHaveBeenCalled();
    expect(onclose).not.toHaveBeenCalled();
  });
  it('asks nothing of a hike that does not record', async () => {
    h.unsaved = true;
    const { onstart } = show();
    await fireEvent.click(screen.getByRole('checkbox', { name: "Don't record" }));
    await fireEvent.click(start());
    await waitFor(() => expect(onstart).toHaveBeenCalledWith(false));
    expect(h.asked).toBe(0);
  });

  it("with Hiking mode off, Don't record is passed on", async () => {
    const { onstart } = show();
    await fireEvent.click(screen.getByRole('checkbox', { name: "Don't record" }));
    await fireEvent.click(start());
    expect(onstart).toHaveBeenCalledWith(false);
  });

  it('offers Nursery Ravine under Join another route; Start walks up one, down the other', async () => {
    const { onstart } = show({ journalPlan: { main: 'm', reversed: false } });
    await fireEvent.click(hikingMode());
    const group = screen.getByRole('group', { name: 'Join another route' });
    expect(text(group)).toContain('Nursery Ravine');
    await fireEvent.click(screen.getByRole('radio', { name: 'Nursery Ravine' }));
    await fireEvent.click(start());
    await waitFor(() => expect(h.goto).toHaveBeenCalled());
    expect(plan()).toMatchObject({ source: 'joined', shape: 'loop', routeIds: ['skeleton-gorge', 'nursery-ravine'] });
    expect(opts()).toMatchObject({ routeId: 'skeleton-gorge', record: true, journalPlan: { main: 'm', reversed: false } });
    expect(h.candidates.mock.calls[0][3]).toEqual(['Skeleton Gorge', 'Nursery Ravine']);
    expect(h.goto).toHaveBeenCalledWith('/?hike=hike-1');
    expect(onstart).not.toHaveBeenCalled();
  });

  it("links the two tops along the region's trail network when it is there", async () => {
    network = { features: [{ properties: { basis: 'osm' }, geometry: { type: 'LineString', coordinates: [[18.418, -33.978], [18.416, -33.9793], [18.418, -33.9807]] } }] };
    show();
    await fireEvent.click(hikingMode());
    await fireEvent.click(screen.getByRole('radio', { name: 'Nursery Ravine' }));
    await fireEvent.click(start());
    await waitFor(() => expect(h.begin).toHaveBeenCalled());
    expect(plan().coords.some((c) => c[0] === 18.416)).toBe(true);
  });

  it("Don't record passes record: false", async () => {
    show();
    await fireEvent.click(hikingMode());
    await fireEvent.click(screen.getByRole('checkbox', { name: "Don't record" }));
    await fireEvent.click(start());
    await waitFor(() => expect(h.begin).toHaveBeenCalled());
    expect(opts().record).toBe(false);
  });

  it('starts with own landmarks only when the archive cannot be read', async () => {
    h.candidates.mockRejectedValueOnce(new Error('no tiles')).mockResolvedValue([{ id: 'own' }]);
    show();
    await fireEvent.click(hikingMode());
    await fireEvent.click(start());
    await waitFor(() => expect(h.begin).toHaveBeenCalled());
    expect(opts().candidates).toEqual([{ id: 'own' }]);
  });

  it('says it is getting the map ready, ignores more taps, and gives up on a silent archive', async () => {
    h.candidates.mockReturnValueOnce(new Promise(() => {})).mockResolvedValue([{ id: 'own' }]);
    vi.spyOn(console, 'warn').mockImplementationOnce(() => {});
    show();
    await fireEvent.click(hikingMode());
    vi.useFakeTimers();
    try {
      await fireEvent.click(start());
      await vi.advanceTimersByTimeAsync(100);
      expect(text(screen.getByRole('status'))).toBe('Getting the map ready…');
      expect(start().getAttribute('aria-disabled')).toBe('true');
      await fireEvent.click(start());
      await vi.advanceTimersByTimeAsync(5000);
      expect(h.begin).toHaveBeenCalledTimes(1);
      expect(opts().candidates).toEqual([{ id: 'own' }]);
      expect(screen.queryByRole('status')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks for the other lines only when Hiking mode is ticked', async () => {
    const onhiking = vi.fn();
    show({ onhiking });
    expect(onhiking).not.toHaveBeenCalled();
    await fireEvent.click(hikingMode());
    expect(onhiking).toHaveBeenCalledTimes(1);
  });

  it('a curated loop does not make a loop of a line that ends elsewhere', async () => {
    show({ route: { ...route, shape: 'loop' } });
    await fireEvent.click(hikingMode());
    expect((screen.getByRole('radio', { name: 'Back the same way' }) as HTMLInputElement).checked).toBe(true);
    await fireEvent.click(start());
    await waitFor(() => expect(h.begin).toHaveBeenCalled());
    expect(plan().shape).toBe('out-and-back');
  });

  it('a walk there and back turns round at the far end of the line, and offers no other way by default', async () => {
    show({ route: { ...route, shape: 'out-and-back' } });
    await fireEvent.click(hikingMode());
    expect((screen.getByRole('radio', { name: 'Back the same way' }) as HTMLInputElement).checked).toBe(true);
    await fireEvent.click(start());
    await waitFor(() => expect(h.begin).toHaveBeenCalled());
    // The line is the way out, once: progress and "Turn back by" count to its end and back.
    expect(plan()).toMatchObject({ shape: 'out-and-back', coords: skeleton });
  });

  it('forgets a chosen join that is no longer on offer', async () => {
    const { rerender } = show();
    await fireEvent.click(hikingMode());
    await fireEvent.click(screen.getByRole('radio', { name: 'Nursery Ravine' }));
    await rerender({ candidates: [] });
    await rerender({ candidates });
    expect((screen.getByRole('radio', { name: 'Back the same way' }) as HTMLInputElement).checked).toBe(true);
  });

  it('a one-way route defaults to End somewhere else', async () => {
    show({ route: { ...route, shape: 'one-way' } });
    await fireEvent.click(hikingMode());
    expect((screen.getByRole('radio', { name: 'End somewhere else' }) as HTMLInputElement).checked).toBe(true);
    await fireEvent.click(start());
    await waitFor(() => expect(h.begin).toHaveBeenCalled());
    expect(plan().shape).toBe('one-way');
  });

  it('says where to finish the update when that is why it cannot start', async () => {
    h.begin.mockRejectedValue(new NotMovedError());
    show();
    await fireEvent.click(hikingMode());
    await fireEvent.click(start());
    expect(text(await screen.findByRole('alert'))).toBe('The update could not be finished, so this cannot be saved yet. Open Hikes and choose Try again.');
  });

  it('says so, and does not navigate, when a hike is already open', async () => {
    h.begin.mockRejectedValue(new ActiveHikeError());
    show();
    await fireEvent.click(hikingMode());
    await fireEvent.click(start());
    expect(text(await screen.findByRole('alert'))).toBe("You're already on a hike.");
    expect(h.goto).not.toHaveBeenCalled();
    expect(start().disabled).toBe(false);
  });

  it('on the website there is no record choice, and the web line shows', () => {
    h.native = false;
    show();
    expect(screen.queryByRole('checkbox', { name: "Don't record" })).toBeNull();
    expect(text(screen.getByRole('dialog'))).toContain(WEB_LINE);
  });

  it('in the app the web line is not shown', () => {
    show();
    expect(text(screen.getByRole('dialog'))).not.toContain(WEB_LINE);
  });

  it('a route with no line offers no hiking mode, and still starts', async () => {
    h.native = false;
    const { onstart } = show({ coords: [] });
    expect(screen.queryByRole('checkbox', { name: /^Hiking mode/ })).toBeNull();
    expect(text(screen.getByRole('dialog'))).not.toContain(WEB_LINE);
    await fireEvent.click(start());
    expect(onstart).toHaveBeenCalled();
  });
});
