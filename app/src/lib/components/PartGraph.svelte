<script module lang="ts">
  import type { Place } from '$lib/tracks/part';

  export type Handle = 'start' | 'end';
  /** Where the two handles are once `which` is taken to the place `to`: never at or past the other, which stays. */
  export function moved(which: Handle, to: number, first: number, last: number): [first: number, last: number] {
    // Where both are at one place, as where nothing is between the marks, neither goes back to make room.
    if (which === 'start') return [to <= first ? to : Math.max(first, Math.min(to, last - 1)), last];
    return [first, to >= last ? to : Math.min(last, Math.max(to, first + 1))];
  }

  /**
   * The place for a handle brought to `to`, where others are as far along: no distance is walked over a pause, so the last
   * place before it and the first after are. A handle on one of them stays; any other takes the side that leaves the rest out.
   */
  export function besideRest(places: Place[], which: Handle, to: number, now: number, near: (p: Place) => boolean = () => true): number {
    const tied = (i: number) => places[i]?.alongM === places[to].alongM && near(places[i]);
    let [lo, hi] = [to, to];
    while (tied(lo - 1)) lo--;
    while (tied(hi + 1)) hi++;
    return now >= lo && now <= hi ? now : which === 'end' ? lo : hi;
  }
</script>

<script lang="ts">
  /**
   * The height along a recording with two handles on it: where the hike starts and where it ends. What is outside them
   * is faded. With no heights it is a plain bar. Drawn as RouteProfile draws a profile; the handles are page elements
   * over it, so that they are as big to a finger on a narrow phone.
   */
  import { clockTime } from '$lib/hike/summary-view';
  import { formatDistance } from '$lib/map/profile';

  let { places, heights, first, last, onmove }: {
    places: Place[];
    /** The height at each place; null where it is not known. */
    heights: (number | null)[];
    /** The places the handles are at. */
    first: number;
    last: number;
    onmove: (first: number, last: number) => void;
  } = $props();

  const WIDTH = 640;
  const HEIGHT = 140;
  const PAD = { top: 8, bottom: 6 };
  const plotH = HEIGHT - PAD.top - PAD.bottom;

  let totalM = $derived(places.at(-1)?.alongM ?? 0);
  /** How far along the graph a place is, from 0 to 1. */
  const along = (i: number) => (totalM ? (places[i]?.alongM ?? 0) / totalM : i > 0 ? 1 : 0);

  let drawn = $derived.by(() => {
    const points = places.flatMap((p, i) => (heights[i] == null ? [] : [{ x: totalM ? (p.alongM / totalM) * WIDTH : 0, z: heights[i]! }]));
    if (points.length < 2) return null;
    let [lowest, highest] = [Infinity, -Infinity];
    for (const { z } of points) {
      lowest = Math.min(lowest, z);
      highest = Math.max(highest, z);
    }
    const y = (z: number) => PAD.top + plotH - ((z - lowest) / (highest - lowest || 1)) * plotH;
    const line = points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${y(p.z).toFixed(1)}`).join(' ');
    const floor = PAD.top + plotH;
    return { lowest, highest, y, line, fill: `${line} L${points.at(-1)!.x.toFixed(1)} ${floor} L${points[0].x.toFixed(1)} ${floor} Z` };
  });

  let handles = $derived([
    { which: 'start' as const, name: 'Start', at: first },
    { which: 'end' as const, name: 'End', at: last }
  ]);
  const says = (i: number) => (places[i] ? `${clockTime(places[i].time)}, ${formatDistance(places[i].alongM)} along` : '');
  /** Seconds from the recording's first point. */
  const seconds = (i: number) => (places[i] ? Math.round((places[i].time - places[0].time) / 1000) : 0);

  function take(which: Handle, to: number): void {
    const [f, l] = moved(which, to, first, last);
    if (f !== first || l !== last) onmove(f, l);
  }

  /** The first place at least this much later, or the last at least this much earlier: a handle is never stuck before a long rest. */
  function later(i: number, ms: number): number {
    const to = places[i].time + ms;
    const at = ms > 0 ? places.findIndex((p) => p.time >= to) : places.findLastIndex((p) => p.time <= to);
    return at >= 0 ? at : ms > 0 ? places.length - 1 : 0;
  }
  const MINUTE = 60_000;
  function key(event: KeyboardEvent, which: Handle): void {
    const at = which === 'start' ? first : last;
    if (event.altKey || event.ctrlKey || event.metaKey || !places[at]) return;
    let to: number;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') to = later(at, MINUTE);
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') to = later(at, -MINUTE);
    else if (event.key === 'PageUp') to = later(at, 10 * MINUTE);
    else if (event.key === 'PageDown') to = later(at, -10 * MINUTE);
    else if (event.key === 'Home') to = 0;
    else if (event.key === 'End') to = places.length - 1;
    else return;
    event.preventDefault();
    take(which, to);
  }

  let graph: HTMLDivElement;
  /** Half of what a handle is to a finger, px. */
  const REACH = 22;
  /** A finger that lands is never quite still: it drags once it has gone this far, px. */
  const SLOP = 4;
  /** The handle a finger has: whose finger, where it landed and whether on the handle, how far from its middle, and where the two handles were. */
  let held: { which: Handle; by: number; x: number; on: boolean; off: number; was: [first: number, last: number]; dragged: boolean } | null = null;

  /**
   * The place nearest to this far along. At the graph's own edge, or past it, the end is at the last place and the start
   * at the first, though others are as far along (a recording that ends or begins with a rest): else the hike could
   * not be made the whole of its recording again here.
   */
  function placeAt(x: number, width: number, which: Handle): number {
    if (which === 'end' && x >= width) return places.length - 1;
    if (which === 'start' && x <= 0) return 0;
    const m = Math.min(Math.max(x / width, 0), 1) * totalM;
    let best = 0;
    places.forEach((p, i) => {
      if (Math.abs(p.alongM - m) < Math.abs(places[best].alongM - m)) best = i;
    });
    return besideRest(places, which, best, which === 'start' ? first : last);
  }
  function down(event: PointerEvent): void {
    if (held || event.button > 0 || !places.length) return;
    const box = graph.getBoundingClientRect();
    const x = event.clientX - box.left;
    const [from, to] = [along(first) * box.width, along(last) * box.width];
    const which = x < (from + to) / 2 ? 'start' : 'end';
    const away = (which === 'start' ? from : to) - x;
    const on = Math.abs(away) <= REACH;
    held = { which, by: event.pointerId, x: event.clientX, on, off: on ? away : 0, was: [first, last], dragged: false };
    try { graph.setPointerCapture?.(event.pointerId); } catch { /* the finger is gone already */ }
  }
  function drag(event: PointerEvent): void {
    if (!held || event.pointerId !== held.by || (!held.dragged && Math.abs(event.clientX - held.x) < SLOP)) return;
    held.dragged = true;
    follow(event, held);
  }
  function follow(event: PointerEvent, held: { which: Handle; off: number }): void {
    const box = graph.getBoundingClientRect();
    take(held.which, placeAt(event.clientX - box.left + held.off, box.width, held.which));
  }
  function up(event: PointerEvent): void {
    if (!held || event.pointerId !== held.by) return;
    // A tap on the graph brings the handle there; one on the handle itself asks for nothing.
    if (!held.dragged && !held.on) follow(event, held);
    held = null;
  }
  /** The phone took the finger for its own, to scroll the page: what it moved on the way is put back. */
  function cancel(event: PointerEvent): void {
    if (!held || event.pointerId !== held.by) return;
    // As they were, both: taken back one at a time, a handle that was at the other's place would stop short of it.
    const [f, l] = held.was;
    if (held.dragged && (f !== first || l !== last)) onmove(f, l);
    held = null;
  }
</script>

<div class="part" class:plain={!drawn}>
  <div class="plot">
    {#if drawn}
      <!-- Page text, as RouteProfile's is, for the same reason. -->
      <div class="axis" aria-hidden="true">
        <span style:top="{(drawn.y(drawn.highest) / HEIGHT) * 100}%">{Math.round(drawn.highest)} m</span>
        {#if Math.round(drawn.highest) !== Math.round(drawn.lowest)}<span style:top="{(drawn.y(drawn.lowest) / HEIGHT) * 100}%">{Math.round(drawn.lowest)} m</span>{/if}
      </div>
    {/if}
    <div
      class="graph" data-testid="part-graph" role="group" aria-label="Where the hike starts and ends" bind:this={graph}
      onpointerdown={down} onpointermove={drag} onpointerup={up} onpointercancel={cancel}
    >
      {#if drawn}
        <svg viewBox="0 0 {WIDTH} {HEIGHT}" preserveAspectRatio="none" aria-hidden="true">
          <path class="fill" d={drawn.fill} />
          <path class="line" data-testid="part-line" d={drawn.line} />
        </svg>
      {:else}
        <div class="bar"></div>
      {/if}
      <div class="outside" style:left="0%" style:width="{along(first) * 100}%"></div>
      <div class="outside" style:left="{along(last) * 100}%" style:width="{(1 - along(last)) * 100}%"></div>
      {#each handles as h (h.which)}
        <button
          type="button" class="handle {h.which}" role="slider" aria-label={h.name} style:left="{along(h.at) * 100}%"
          aria-orientation="horizontal" aria-valuemin={0} aria-valuemax={seconds(places.length - 1)} aria-valuenow={seconds(h.at)} aria-valuetext={says(h.at)}
          onkeydown={(e) => key(e, h.which)}
        ><span class="knob {h.which}"></span></button>
      {/each}
    </div>
  </div>
  <!-- What the sliders say, for the eye. -->
  <div class="says" aria-hidden="true">
    {#each handles as h (h.which)}<span><i class="knob {h.which}"></i>{h.name} {says(h.at)}</span>{/each}
  </div>
</div>

<style>
  .part { --handle: 44px; }
  /* Half a handle of room past the end, and before the start where no heights stand there. */
  .plot { display: grid; grid-template-columns: auto minmax(0, 1fr); column-gap: 0.4rem; padding-right: calc(var(--handle) / 2); }
  .plain .plot { grid-template-columns: minmax(0, 1fr); padding-left: calc(var(--handle) / 2); }
  .axis {
    position: relative; min-width: 3.4em; height: 7.5rem;
    font-size: var(--ks-text-xs); line-height: 1; color: var(--ks-page-muted); font-variant-numeric: tabular-nums;
  }
  .axis span { position: absolute; right: 0; transform: translateY(-50%); white-space: nowrap; }
  /* The page still scrolls under a finger that goes up or down. The knobs hang under the line. */
  .graph { position: relative; height: 7.5rem; margin-bottom: 1.9rem; touch-action: pan-y; user-select: none; -webkit-user-select: none; cursor: ew-resize; }
  .plain .graph { height: 1.5rem; }
  svg { display: block; width: 100%; height: 100%; }
  .fill { fill: color-mix(in srgb, var(--ks-accent-text) 10%, transparent); stroke: none; }
  .line { fill: none; stroke: var(--ks-accent-text); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
  .bar { height: 0.5rem; border-radius: 999px; background: var(--ks-accent-text); transform: translateY(0.5rem); }
  .outside { position: absolute; top: 0; bottom: 0; background: color-mix(in srgb, var(--ks-page) 72%, transparent); pointer-events: none; }
  .handle {
    position: absolute; top: 0; bottom: -1.9rem; width: var(--handle); min-height: 44px; padding: 0; border: 0;
    transform: translateX(-50%); background: none; touch-action: pan-y; cursor: ew-resize;
  }
  .handle::before { content: ''; position: absolute; top: 0; bottom: 1.5rem; left: calc(50% - 1px); width: 2px; background: var(--ks-page-ink); }
  .handle:focus-visible { border-radius: var(--ks-radius-row); }
  .handle:focus-visible, .handle:active { z-index: 1; }
  .handle .knob { position: absolute; bottom: 0; left: calc(50% - 0.8rem); width: 1.6rem; height: 1.6rem; }
  /* The start is waymark yellow ringed in ink, the end ink with a yellow core: the same two as on the map. */
  .knob {
    display: inline-block; box-sizing: border-box; border-radius: 50%; background: var(--ks-mark);
    border: 2px solid var(--ks-ink); box-shadow: 0 0 0 1.5px var(--ks-surface);
  }
  .knob.end { background: radial-gradient(circle, var(--ks-mark) 32%, var(--ks-ink) 36%); }
  .says { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0.25rem 1rem; padding-top: 0.6rem; font-size: var(--ks-text-sm); font-variant-numeric: tabular-nums; }
  .says .knob { width: 0.85rem; height: 0.85rem; margin-right: 0.4rem; vertical-align: -0.1rem; border-width: 1.5px; }
</style>
