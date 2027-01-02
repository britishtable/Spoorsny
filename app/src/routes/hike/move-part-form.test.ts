import { render, screen, fireEvent, waitFor, within } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';
import 'fake-indexeddb/auto';

type MapProps = {
  lines: { track: [number, number][][]; route: [number, number][][] | null };
  handles?: { id: 'start' | 'end'; at: [number, number] }[];
  onhandle?: (id: 'start' | 'end', at: [number, number]) => void;
};
const h = vi.hoisted(() => ({ maps: [] as unknown[] }));
vi.mock('$lib/native/flag', () => ({ NATIVE: false }));
vi.mock('$app/navigation', () => ({ goto: vi.fn(async () => {}) }));
// A map that draws nothing: what it is given is read from its props, which are live.
vi.mock('$lib/components/LocatorMap.svelte', () => ({ default: (_: unknown, props: unknown) => { h.maps.push(props); } }));
vi.mock('$lib/tracks/terrain-reader', () => ({ terrainReader: () => async () => null }));

import Page from './+page.svelte';
import MovePart from './MovePart.svelte';
import type { Hike, LinePart } from '$lib/data/types';
import { iso, min, point, twelve } from '$lib/hike/fixtures/twelve';
import { buildSummary } from '$lib/hike/summary';
import { clockTime } from '$lib/hike/summary-view';
import { applyServerHike, hikes, journalLoaded, logHike, setSummary, viewer } from '$lib/journal/store';
import { pointsHere } from '$lib/library/points';
import { clearLibrary } from '$lib/library/seed-fixtures';
import type { ParsedTrack, TrackPt } from '$lib/tracks/gpx';
import { newLine } from '$lib/tracks/measure';
import { loadTracks, savedTracks, wholeLine } from '$lib/tracks/store';

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const press = (name: string) => fireEvent.click(button(name));
const form = () => screen.getByRole('form', { name: 'Move start or end' });
const slider = (name: 'Start' | 'End') => within(form()).getByRole('slider', { name });
const key = (name: 'Start' | 'End', key: string, times = 1) => Array.from({ length: times }).reduce<Promise<unknown>>((p) => p.then(() => fireEvent.keyDown(slider(name), { key })), Promise.resolve());
const says = (name: 'Start' | 'End') => slider(name).getAttribute('aria-valuetext');
const hikeNow = (id = 'h1') => get(hikes).get(id)!;
const shownLine = () => get(savedTracks).find((t) => t.id === 'h1')!;
/** The form's own map. */
const map = () => (h.maps as MapProps[]).filter((m) => m.onhandle).at(-1)!;
/** Distance, Climb and Time as the chips in `root` have them. */
const figures = (root: ParentNode) => Object.fromEntries([...root.querySelectorAll('.chips li')]
  .map((li) => [li.querySelector('.label')!.textContent, li.querySelector('.value')!.textContent]).filter(([k]) => ['Distance', 'Climb', 'Time'].includes(k!)));

/** All that is read there, by eye or by a screen reader. */
const saidIn = (root: Element) => [root, ...root.querySelectorAll('*')]
  .flatMap((e) => ['aria-label', 'title', 'aria-valuetext'].map((a) => e.getAttribute(a) ?? '')).concat(root.textContent ?? '').join('\n');

const WORDS = 'Drag the two handles to where your hike started and ended. What is outside them is kept, and only you can see it.';
const FAILED = "Couldn't move the start or end. Try again.";

/** The page of a recorded hike, with the form open. */
async function open(over: Partial<Hike> = {}, { of = twelve(), part }: { of?: ParsedTrack; part?: LinePart } = {}) {
  await logHike({
    id: 'h1', routeId: null, title: 'Walk', date: '2026-12-28', notes: '', startedAt: iso(min(0)), finishedAt: iso(min(11))
  }, newLine('h1', of, 'recorded'));
  await setSummary('h1', buildSummary({ plan: null, track: of, startedAt: min(0), finishedAt: min(11), hideEnds: false, passes: [] }));
  await applyServerHike({ ...hikeNow(), pending: false, ...over, ...(part && { line: { ...hikeNow().line!, part } }) });
  history.replaceState(null, '', '/hike?id=h1');
  const page = render(Page);
  await waitFor(() => button('Move start or end'));
  await press('Move start or end');
  return page;
}
const closed = () => waitFor(() => expect(screen.queryByRole('form', { name: 'Move start or end' })).toBeNull());

beforeEach(async () => {
  h.maps.length = 0;
  vi.stubGlobal('fetch', vi.fn(async () => new Response('[]')));
  await loadTracks();
  viewer.set(null);
  journalLoaded.set(true);
  await clearLibrary();
});
afterEach(() => vi.restoreAllMocks());

describe('the form that moves where a hike starts and ends', () => {
  it('says what to do and what becomes of the rest, and is read from there', async () => {
    await open();
    expect(screen.getByText(WORDS)).toBe(document.activeElement);
    expect(saidIn(form())).not.toMatch(/track/i);
  });

  it('the figures follow the handle, and are those saved', async () => {
    const { container } = await open();
    const before = figures(form());
    expect(before).toEqual({ Distance: '1.1 km', Climb: '110 m', Time: '11 min' });
    await key('End', 'ArrowLeft', 4);
    await waitFor(() => expect(figures(form())).toEqual({ Distance: '700 m', Climb: '70 m', Time: '7 min' }));
    const shown = figures(form());
    await press('Save');
    await closed();
    await waitFor(() => expect(figures(container)).toEqual(shown));
    expect(hikeNow()).toMatchObject({ startedAt: iso(min(0)), finishedAt: iso(min(7)), line: { part: { from: null, to: min(7) } } });
    await waitFor(() => expect(document.activeElement).toBe(button('Move start or end')));
  });

  it('are measured no more than every 150 ms while a handle moves, and once when it stops', async () => {
    await open();
    await waitFor(() => expect(figures(form()).Distance).toBe('1.1 km'));
    const move = await import('$lib/hike/move-part');
    await new Promise((r) => setTimeout(r, 200));
    const measured = vi.spyOn(move, 'partFields');
    const from = performance.now();
    for (let i = 0; i < 8; i++) {
      await key('End', 'ArrowLeft');
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(says('End')).toBe(`${clockTime(min(3))}, 300 m along`);
    const most = 1 + Math.floor((performance.now() - from) / 150);
    expect(measured.mock.calls.length).toBeLessThanOrEqual(most);
    await waitFor(() => expect(figures(form()).Distance).toBe('300 m'));
    const calls = measured.mock.calls.length;
    await new Promise((r) => setTimeout(r, 200));
    expect(measured).toHaveBeenCalledTimes(calls);
  });

  it("once saved, the page's own map is drawn again, with the part", async () => {
    await open();
    const pages = () => (h.maps as MapProps[]).filter((m) => !m.onhandle);
    expect(pages()).toHaveLength(1);
    await key('End', 'ArrowLeft', 4);
    await press('Save');
    await closed();
    await waitFor(() => expect(pages()).toHaveLength(2));
    expect(pages()[1].lines.track.flat().at(-1)![1]).toBeCloseTo(point(7)[1], 4);
  });

  it('Cancel leaves the hike as it was', async () => {
    await open();
    const before = hikeNow();
    await key('End', 'ArrowLeft', 4);
    await press('Cancel');
    await closed();
    expect(hikeNow()).toBe(before);
    await waitFor(() => expect(document.activeElement).toBe(button('Move start or end')));
  });

  it('Save is off until a handle has moved', async () => {
    await open();
    expect(button('Save').disabled).toBe(true);
    await key('Start', 'ArrowRight');
    expect(button('Save').disabled).toBe(false);
    await key('Start', 'ArrowLeft');
    expect(button('Save').disabled).toBe(true);
  });

  it('one that could not be saved says so and stays open', async () => {
    await open();
    const move = await import('$lib/hike/move-part');
    const boom = vi.spyOn(move, 'movePart').mockRejectedValueOnce(new Error('disk full'));
    await key('End', 'ArrowLeft', 4);
    await press('Save');
    expect((await screen.findByText(FAILED)).getAttribute('role')).toBe('alert');
    expect(says('End')).toBe(`${clockTime(min(7))}, 700 m along`);
    boom.mockRestore();
    await press('Save');
    await closed();
    expect(hikeNow().line!.part).toMatchObject({ from: null, to: min(7) });
  });

  it('opened again, the handles are at the marks and the rest of the recording is there', async () => {
    await open();
    await key('Start', 'ArrowRight', 2);
    await key('End', 'ArrowLeft', 4);
    await press('Save');
    await closed();
    expect(shownLine().segments[0]).toHaveLength(6);
    await press('Move start or end');
    expect([says('Start'), says('End')]).toEqual([`${clockTime(min(2))}, 200 m along`, `${clockTime(min(7))}, 700 m along`]);
    expect(map().lines.route![0]).toHaveLength(12);
    expect(map().lines.track[0]).toHaveLength(6);
    await key('Start', 'Home');
    await key('End', 'End');
    await press('Save');
    await closed();
    expect(shownLine().segments).toEqual(twelve().segments);
    expect(get(pointsHere).get('h1')!.segments).toEqual(twelve().segments);
  });

  it('the map has the whole recording under the part, and its handles where the graph has them', async () => {
    const gap = [[0, 1, 2, 3].map(point), [6, 7, 8, 9].map(point)] as TrackPt[][];
    await open({}, { of: { name: 'Walk', marks: [], segments: gap } });
    // Two stretches, and no line over the gap between them, which nobody walked.
    expect(map().lines.route!.map((r) => r.length)).toEqual([4, 4]);
    expect(map().handles).toEqual([{ id: 'start', at: point(0).slice(0, 2) }, { id: 'end', at: point(9).slice(0, 2) }]);
    await key('End', 'ArrowLeft');
    expect(map().handles![1].at).toEqual(point(8).slice(0, 2));
    await waitFor(() => expect(map().lines.track.map((r) => r.length)).toEqual([4, 3]));
  });

  it('a handle dropped on the map goes to the nearest place on its own leg, and never past the other', async () => {
    // Up for five minutes and down again by the same path.
    const out = [0, 1, 2, 3, 4, 5, 4, 3, 2, 1, 0].map((n, i): TrackPt => [point(n)[0], point(n)[1], 100 + n * 10, min(i)]);
    await open({ finishedAt: iso(min(10)) }, { of: { name: 'Walk', marks: [], segments: [out] } });
    map().onhandle!('end', [18.4001, point(1)[1]]);
    await waitFor(() => expect(says('End')).toBe(`${clockTime(min(9))}, 900 m along`));
    map().onhandle!('start', [18.4001, point(1)[1]]);
    await waitFor(() => expect(says('Start')).toBe(`${clockTime(min(1))}, 100 m along`));
  });

  it('only the side that moved is another: a finish between two points stays as the hiker gave it', async () => {
    const end = min(7) + 30_000;
    await open({ finishedAt: iso(end) }, { part: { from: null, to: end, movedAt: 1 } });
    await key('Start', 'ArrowRight', 2);
    // There and back, the end is the very one it was.
    await key('End', 'ArrowLeft');
    await key('End', 'ArrowRight');
    await press('Save');
    await closed();
    expect(hikeNow()).toMatchObject({ startedAt: iso(min(2)), finishedAt: iso(end), line: { part: { from: min(2), to: end } } });
  });

  it('a handle put among places of one instant goes to the outermost, as the line is cut', async () => {
    const at = [0, 1, 2, 2, 2, 3, 4, 5];
    const same = at.map((m, i): TrackPt => [18.4, point(i)[1], 100, min(m)]);
    await open({ finishedAt: iso(min(5)) }, { of: { name: 'Walk', marks: [], segments: [same] } });
    await key('End', 'ArrowLeft', 3);
    expect(says('End')).toBe(`${clockTime(min(2))}, 400 m along`);
    await waitFor(() => expect(map().lines.track[0]).toHaveLength(5));
  });

  it('where nothing would be left there is nothing to save', async () => {
    // Between the handles is only the gap: a point alone on either side of it is no line.
    await open({}, { of: { name: 'Walk', marks: [], segments: [[0, 1, 2].map(point), [6, 7, 8].map(point)] } });
    await key('Start', 'ArrowRight', 2);
    expect(button('Save').disabled).toBe(false);
    await key('End', 'ArrowLeft', 2);
    expect(button('Save').disabled).toBe(true);
    await waitFor(() => expect(map().lines.track).toEqual([]));
    await waitFor(() => expect(figures(form())).toEqual({ Distance: '—', Time: '—' }));
    const before = hikeNow();
    await fireEvent.submit(form());
    expect(hikeNow()).toBe(before);
    expect(screen.queryByText(FAILED)).toBeNull();
    await key('End', 'ArrowRight');
    expect(button('Save').disabled).toBe(false);
  });

  describe('marks that another phone moved while it is open', () => {
    const arrive = (from: number | null, to: number | null) => {
      const now = hikeNow();
      return applyServerHike({
        ...now, startedAt: iso(from ?? min(0)), finishedAt: iso(to ?? min(11)), line: { ...now.line!, part: { from, to, movedAt: Date.now() } }
      });
    };

    it('stand on the side the hiker has not moved: the start', async () => {
      await open();
      await key('End', 'ArrowLeft');
      await arrive(min(4), null);
      await waitFor(() => expect(says('Start')).toBe(`${clockTime(min(4))}, 400 m along`));
      expect(says('End')).toBe(`${clockTime(min(10))}, 1.0 km along`);
      await press('Save');
      await closed();
      expect(hikeNow()).toMatchObject({ startedAt: iso(min(4)), finishedAt: iso(min(10)), line: { part: { from: min(4), to: min(10) } } });
    });

    it('stand on the side the hiker has not moved: the end', async () => {
      await open();
      await key('Start', 'ArrowRight');
      await arrive(null, min(6));
      await waitFor(() => expect(says('End')).toBe(`${clockTime(min(6))}, 600 m along`));
      await press('Save');
      await closed();
      expect(hikeNow()).toMatchObject({ startedAt: iso(min(1)), finishedAt: iso(min(6)), line: { part: { from: min(1), to: min(6) } } });
    });

    it('stand also where they come between the press on Save and the write', async () => {
      await open();
      await key('End', 'ArrowLeft');
      const pressed = press('Save');
      hikes.update((m) => new Map(m).set('h1', { ...hikeNow(), startedAt: iso(min(4)), line: { ...hikeNow().line!, part: { from: min(4), to: null, movedAt: 1 } } }));
      await pressed;
      await closed();
      expect(hikeNow()).toMatchObject({ startedAt: iso(min(4)), line: { part: { from: min(4), to: min(10) } } });
    });
  });

  it('a hike with nothing between its marks can be given any end again', async () => {
    await open({}, { part: { from: min(8), to: min(3), movedAt: 1 } });
    expect(button('Save').disabled).toBe(true);
    await key('Start', 'ArrowLeft', 2);
    await key('End', 'ArrowRight', 4);
    expect([says('Start'), says('End')]).toEqual([`${clockTime(min(6))}, 600 m along`, `${clockTime(min(10))}, 1.0 km along`]);
    await press('Save');
    await closed();
    expect(hikeNow().line!.part).toMatchObject({ from: min(6), to: min(10) });
  });

  describe('a shared hike made longer', () => {
    const FRIENDS = 'Friends will see the longer line.';
    const EVERYONE = 'Everyone who can see this hike will see the longer line.';
    const part = { from: min(2), to: min(8), movedAt: 1 };

    it.each([['FRIENDS', FRIENDS], ['PUBLIC', EVERYONE]] as const)('says who sees that, only while it is: %s', async (visibility, LONGER) => {
      await open({ visibility, shareConfirmed: true }, { part });
      const said = within(form()).getByRole('status');
      expect(said.textContent).toBe('');
      await key('End', 'ArrowRight');
      expect(said.textContent).toBe(LONGER);
      await key('End', 'ArrowLeft');
      expect(said.textContent).toBe('');
      await key('Start', 'ArrowLeft');
      expect(said.textContent).toBe(LONGER);
      await key('Start', 'ArrowRight', 2);
      expect(said.textContent).toBe('');
    });

    it('is not said of a private one', async () => {
      await open({ visibility: 'PRIVATE' }, { part });
      await key('End', 'End');
      for (const words of [FRIENDS, EVERYONE]) expect(screen.queryByText(words)).toBeNull();
    });

    it('nor of one logged by hand that nobody has been shown', async () => {
      await open({ visibility: 'FRIENDS', startedAt: null, finishedAt: null }, { part });
      await key('End', 'End');
      expect(button('Save').disabled).toBe(false);
      for (const words of [FRIENDS, EVERYONE]) expect(screen.queryByText(words)).toBeNull();
    });
  });

  it('the phone\'s Back closes it, and changes nothing', async () => {
    await open();
    await key('End', 'ArrowLeft');
    const back = new Event('kaapspoor:back', { cancelable: true });
    window.dispatchEvent(back);
    await closed();
    expect(back.defaultPrevented).toBe(true);
    expect(hikeNow().line).not.toHaveProperty('part');
    // Closed, it hears Back no more.
    const again = new Event('kaapspoor:back', { cancelable: true });
    window.dispatchEvent(again);
    expect(again.defaultPrevented).toBe(false);
  });

  it('a start dropped on the map beside a pause takes the side after it, and an end the side before', async () => {
    const rest: ParsedTrack = { name: 'Walk', marks: [], segments: [
      [0, 1, 2, 3, 4].map(point), [4, 5, 6, 7, 8].map((n): TrackPt => [point(n)[0], point(n)[1], 100, min(n + 60)])
    ] };
    await open({ finishedAt: iso(min(68)) }, { of: rest });
    const there: [number, number] = [18.4001, point(4)[1]];
    map().onhandle!('end', there);
    await waitFor(() => expect(says('End')).toBe(`${clockTime(min(4))}, 400 m along`));
    await key('End', 'End');
    map().onhandle!('start', there);
    await waitFor(() => expect(says('Start')).toBe(`${clockTime(min(64))}, 400 m along`));
  });

  it('a line whose times go back has no handles to move, whoever opens the form', async () => {
    const back = { ...twelve(), segments: [twelve().segments[0].map((p, i): TrackPt => (i === 6 ? [p[0], p[1], p[2], min(1)] : p))] };
    await logHike({ id: 'h1', routeId: null, title: 'Walk', date: '2026-12-28', notes: '', startedAt: iso(min(0)), finishedAt: iso(min(11)) }, newLine('h1', back, 'recorded'));
    render(MovePart, { hike: hikeNow(), line: wholeLine('h1')!, onclose: () => {} });
    expect(screen.queryAllByRole('slider')).toEqual([]);
    expect(button('Save').disabled).toBe(true);
  });
});
