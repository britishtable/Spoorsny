import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import { min, twelve } from '$lib/hike/fixtures/twelve';
import { clockTime } from '$lib/hike/summary-view';
import { placesOf, type Place } from '$lib/tracks/part';
import type { TrackPt } from '$lib/tracks/gpx';
import PartGraph from './PartGraph.svelte';

const places = placesOf(twelve().segments);
const heights = twelve().segments[0].map((p) => p[2]);
const slider = (name: 'Start' | 'End') => screen.getByRole('slider', { name });

/** The graph with its handles where they are put, as the form has it: 1,100 px wide, so each point is 100 px from the last. */
function open({ first = 0, last = 11, of = places, z = heights as (number | null)[] } = {}) {
  const onmove = vi.fn((f: number, l: number) => { void page.rerender({ first: f, last: l }); });
  const page = render(PartGraph, { places: of, heights: z, first, last, onmove });
  const graph = screen.getByTestId('part-graph');
  graph.getBoundingClientRect = () => ({ left: 0, width: 1100, top: 0, height: 140, right: 1100, bottom: 140, x: 0, y: 0, toJSON: () => '' });
  // This jsdom has no PointerEvent: one of the mouse is heard by its type.
  const at = (type: string, x: number, pointerId = 1) =>
    fireEvent(graph, Object.assign(new MouseEvent(`pointer${type}`, { clientX: x, bubbles: true, cancelable: true }), { pointerId }));
  return { onmove, at, page };
}
const press = (name: 'Start' | 'End', key: string) => fireEvent.keyDown(slider(name), { key });

/** One point every ten seconds for 40 minutes. */
const close = (): Place[] => placesOf([Array.from({ length: 241 }, (_, i): TrackPt => [18.4, -33.95 + i * 1e-4, null, min(0) + i * 10_000])]);

describe('the two handles on the height graph', () => {
  it('two sliders say where they are', () => {
    open({ first: 2, last: 7 });
    expect(screen.getAllByRole('slider')).toHaveLength(2);
    expect(slider('Start').getAttribute('aria-valuetext')).toBe(`${clockTime(min(2))}, 200 m along`);
    expect(slider('End').getAttribute('aria-valuetext')).toBe(`${clockTime(min(7))}, 700 m along`);
    for (const name of ['Start', 'End'] as const) {
      const [lo, now, hi] = ['min', 'now', 'max'].map((k) => Number(slider(name).getAttribute(`aria-value${k}`)));
      expect(lo <= now && now <= hi).toBe(true);
    }
  });

  it('the arrows move a minute, Page Down ten back and Page Up ten on, End to the end', async () => {
    const { onmove } = open({ of: close(), z: [], first: 0, last: 240 });
    const told = () => onmove.mock.lastCall;
    await press('Start', 'ArrowRight');
    expect(told()).toEqual([6, 240]);
    await press('Start', 'PageUp');
    expect(told()).toEqual([66, 240]);
    await press('Start', 'PageDown');
    expect(told()).toEqual([6, 240]);
    await press('Start', 'ArrowLeft');
    expect(told()).toEqual([0, 240]);
    await press('End', 'ArrowLeft');
    expect(told()).toEqual([0, 234]);
    await press('End', 'PageDown');
    expect(told()).toEqual([0, 174]);
    await press('End', 'End');
    expect(told()).toEqual([0, 240]);
    await press('Start', 'End');
    expect(told()).toEqual([239, 240]);
    await press('Start', 'Home');
    expect(told()).toEqual([0, 240]);
  });

  it('an arrow crosses a rest longer than a minute, and a key that is not a handle\'s is left alone', async () => {
    const rest = [0, 1, 20, 21].map((m, i): Place => ({ at: [18.4, -33.95], time: min(m), alongM: i * 100 }));
    const { onmove } = open({ of: rest, z: [], first: 1, last: 3 });
    await press('Start', 'ArrowRight');
    expect(onmove.mock.lastCall).toEqual([2, 3]);
    await press('Start', 'ArrowLeft');
    expect(onmove.mock.lastCall).toEqual([1, 3]);
    onmove.mockClear();
    // Let through, as fireEvent says: Tab is to leave the handle.
    expect(await press('Start', 'Tab')).toBe(true);
    expect(await press('Start', 'ArrowRight')).toBe(false);
    expect(onmove).toHaveBeenCalledOnce();
  });

  it('the handles never cross', async () => {
    const { onmove, at } = open({ first: 4, last: 6 });
    await press('Start', 'End');
    expect(onmove.mock.lastCall).toEqual([5, 6]);
    onmove.mockClear();
    await press('Start', 'ArrowRight');
    await press('End', 'ArrowLeft');
    await press('End', 'Home');
    expect(onmove).not.toHaveBeenCalled();
    await at('down', 500);
    await at('move', 1000);
    await at('up', 1000);
    expect(onmove).not.toHaveBeenCalled();
  });

  it('two at one place, as where nothing is between the marks, are moved apart and not past each other', async () => {
    const { onmove } = open({ first: 3, last: 3 });
    await press('Start', 'ArrowRight');
    expect(onmove).not.toHaveBeenCalled();
    await press('End', 'ArrowRight');
    expect(onmove.mock.lastCall).toEqual([3, 4]);
  });

  it('a drag moves the nearer handle and no other', async () => {
    const { onmove, at } = open();
    await at('down', 250);
    await at('move', 310);
    expect(onmove.mock.lastCall).toEqual([3, 11]);
    // Past the other's half of the graph it is still the one that was taken hold of.
    await at('move', 890);
    expect(onmove.mock.lastCall).toEqual([9, 11]);
    await at('up', 890);
    onmove.mockClear();
    await at('move', 400);
    expect(onmove).not.toHaveBeenCalled();
    await at('down', 1090);
    await at('move', 1000);
    await at('up', 1000);
    expect(onmove.mock.lastCall![0]).toBe(9);
  });

  it('a tap brings the nearer handle there, and a scroll of the page that began here moves none', async () => {
    const { onmove, at } = open();
    await at('down', 700);
    expect(onmove).not.toHaveBeenCalled();
    await at('up', 700);
    expect(onmove.mock.lastCall).toEqual([0, 7]);
    await at('down', 300);
    await at('move', 330);
    await at('cancel', 330);
    expect(onmove.mock.lastCall).toEqual([0, 7]);
  });

  it('a handle taken hold of beside its middle does not jump to the finger', async () => {
    const { onmove, at } = open({ of: close(), z: [], first: 120, last: 240 });
    // Its middle is at 550, and a place every 4.6 px.
    await at('down', 565);
    await at('move', 566);
    await at('up', 566);
    expect(onmove).not.toHaveBeenCalled();
    await at('down', 565);
    await at('up', 565);
    expect(onmove).not.toHaveBeenCalled();
  });

  describe('beside a pause, where the last place before it and the first after are as far along', () => {
    // Four minutes of walking, an hour's rest, and four more: 100 m a minute, so a place every 137.5 px.
    const paused = [0, 1, 2, 3, 4, 64, 65, 66, 67, 68].map((m, i): Place => ({ at: [18.4, -33.95 + (i > 4 ? i - 1 : i) / 1000], time: min(m), alongM: (i > 4 ? i - 1 : i) * 100 }));
    const px = 4 * 137.5;

    it.each([['End', 0, 4], ['End', 0, 5], ['Start', 5, 9], ['Start', 4, 9]])('a tap on the %s handle, at %i to %i, does nothing', async (_which, first, last) => {
      const { onmove, at } = open({ of: paused, z: [], first, last });
      for (const x of [px, px + 15, px - 15]) {
        await at('down', x);
        // A finger is never quite still.
        await at('move', x + 2);
        await at('up', x + 2);
      }
      expect(onmove).not.toHaveBeenCalled();
    });

    it('a handle brought there takes the inner side, so the rest is left out', async () => {
      const { onmove, at } = open({ of: paused, z: [], last: 9 });
      await at('down', 1100);
      await at('move', px + 10);
      expect(onmove.mock.lastCall).toEqual([0, 4]);
      await at('up', px);
      await at('down', 1);
      await at('move', 300);
      await at('up', 300);
      expect(onmove.mock.lastCall).toEqual([2, 4]);
    });

    it('so does the start, and one that is there already stays on its side', async () => {
      const { onmove, at } = open({ of: paused, z: [], last: 9 });
      await at('down', 0);
      await at('move', px - 10);
      expect(onmove.mock.lastCall).toEqual([5, 9]);
      await at('up', px - 10);
      const { onmove: other, at: there } = (document.body.innerHTML = '', open({ of: paused, z: [], first: 0, last: 5 }));
      await there('down', px);
      await there('move', px + 20);
      await there('up', px + 20);
      expect(other).not.toHaveBeenCalled();
    });
  });

  describe('a recording that begins or ends with a rest, so that its first or last places are as far along', () => {
    // An hour's rest, four minutes of walking, and an hour's rest: a place every 275 px, two at each edge.
    const rests = [0, 60, 61, 62, 63, 64, 124].map((m, i): Place => ({ at: [18.4, -33.95 + Math.min(Math.max(i - 1, 0), 4) / 1000], time: min(m), alongM: Math.min(Math.max(i - 1, 0), 4) * 100 }));

    it('the end brought to the right edge, or past it, is at the last place: the hike can be the whole again', async () => {
      const { onmove, at } = open({ of: rests, z: [], first: 2, last: 4 });
      await at('down', 825);
      await at('move', 1090);
      // Short of the edge it takes the inner side, as beside any rest.
      expect(onmove.mock.lastCall).toEqual([2, 5]);
      await at('move', 1100);
      expect(onmove.mock.lastCall).toEqual([2, 6]);
      await at('move', 1400);
      expect(onmove.mock.lastCall).toEqual([2, 6]);
      await at('up', 1400);
    });

    it('and the start brought to the left edge is at the first', async () => {
      const { onmove, at } = open({ of: rests, z: [], first: 3, last: 5 });
      await at('down', 550);
      await at('move', 10);
      expect(onmove.mock.lastCall).toEqual([1, 5]);
      await at('move', 0);
      expect(onmove.mock.lastCall).toEqual([0, 5]);
      await at('move', -200);
      expect(onmove.mock.lastCall).toEqual([0, 5]);
      await at('up', -200);
    });

    it('a tap at the edge brings the handle to the outermost place too', async () => {
      const { onmove, at } = open({ of: rests, z: [], first: 2, last: 4 });
      await at('down', 1100);
      await at('up', 1100);
      expect(onmove.mock.lastCall).toEqual([2, 6]);
    });
  });

  it('a drag that the phone takes for a scroll puts both handles back where they were, though they were at one place', async () => {
    const { onmove, at } = open({ first: 5, last: 5 });
    await at('down', 480);
    await at('move', 300);
    expect(onmove.mock.lastCall).toEqual([3, 5]);
    await at('cancel', 300);
    expect(onmove.mock.lastCall).toEqual([5, 5]);
    // And nothing is asked for where nothing moved.
    onmove.mockClear();
    await at('down', 480);
    await at('cancel', 480);
    expect(onmove).not.toHaveBeenCalled();
  });

  it('a second finger neither moves nor lets go of the handle the first one has', async () => {
    const { onmove, at } = open();
    await at('down', 0, 1);
    await at('move', 200, 1);
    onmove.mockClear();
    await at('down', 900, 2);
    await at('move', 700, 2);
    await at('up', 700, 2);
    await at('cancel', 700, 2);
    expect(onmove).not.toHaveBeenCalled();
    await at('move', 300, 1);
    expect(onmove.mock.lastCall).toEqual([3, 11]);
  });

  it('a tap on a handle by a finger that is not quite still moves nothing, however close the places are', async () => {
    const { onmove, at } = open({ of: placesOf([Array.from({ length: 2201 }, (_, i): TrackPt => [18.4, -33.95 + i * 1e-5, null, min(0) + i * 1000])]), z: [], first: 1100, last: 2200 });
    await at('down', 555);
    await at('move', 558);
    await at('up', 558);
    await at('down', 555);
    await at('up', 558);
    expect(onmove).not.toHaveBeenCalled();
  });

  it('what is outside the handles is faded', () => {
    const { page } = open({ first: 2, last: 7 });
    expect(page.container.querySelector('[data-testid="part-line"]')!.getAttribute('d')).toMatch(/^M0\.0 /);
    const [before, after] = [...page.container.querySelectorAll<HTMLElement>('.outside')].map((e) => [parseFloat(e.style.left), parseFloat(e.style.width)]);
    expect(before[0]).toBe(0);
    expect(before[1]).toBeCloseTo((2 / 11) * 100);
    expect(after[0]).toBeCloseTo((7 / 11) * 100);
    expect(after[0] + after[1]).toBeCloseTo(100);
  });

  it('with no heights it is a bar with the same handles', async () => {
    const { onmove, page } = open({ z: places.map(() => null) });
    expect(page.container.querySelector('svg')).toBeNull();
    expect(page.container.querySelector('.bar')).toBeTruthy();
    await press('End', 'ArrowLeft');
    expect(onmove.mock.lastCall).toEqual([0, 10]);
    expect(slider('End').getAttribute('aria-valuetext')).toBe(`${clockTime(min(10))}, 1.0 km along`);
  });
});
