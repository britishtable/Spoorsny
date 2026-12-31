<script lang="ts">
  /**
   * Start hike: an ordinary start unless Hiking mode is ticked, which first asks how the walk
   * comes back and then opens the map on that line alone.
   */
  import { onDestroy, onMount, type Snippet } from 'svelte';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import type { JournalPlan, RouteEntry } from '../data/types';
  import { hikeCandidates, archiveTileFetch } from '../hike/notables';
  import { joinableRoutes, planFor, type StartChoice } from '../hike/plan';
  import { notMoved } from '../hike/not-moved';
  import { beginHike } from '../hike/session.svelte';
  import { inferShape } from '../hike/shape';
  import { emptyRecorder, UnsavedTrackError } from '../hike/unsaved-track';
  import { ActiveHikeError } from '../journal/store';
  import type { Landmark } from '../map/landmarks';
  import type { Point3 } from '../map/profile';
  import { regionAt } from '../map/region';
  import { routeToTarget, trailNet } from '../map/trail-route';
  import type { Graded } from '../map/walking-time';
  import { NATIVE } from '../native/flag';
  import { TrackNotReadError } from '../track/recorder';
  import UnsavedTrack from './UnsavedTrack.svelte';

  type Candidate = { id: string; title: string; coords: Point3[] } & Graded;

  let { route, coords, candidates, ready, journalPlan, lineNote = null, onstart, onclose, onhiking }: {
    route: Pick<RouteEntry, 'id' | 'title' | 'shape' | 'aliases'> & Graded;
    /** The chosen plan's line; empty when nothing is drawn. */
    coords: Point3[];
    /** Other routes' lines, to join one. */
    candidates: Candidate[];
    ready?: Snippet;
    journalPlan?: JournalPlan;
    /** What the line leaves out of the route (`hikeNote`), said once Hiking mode is ticked. */
    lineNote?: string | null;
    /** The ordinary start, with Hiking mode off. */
    onstart: (record: boolean) => void;
    onclose: () => void;
    /** Hiking mode was ticked: time to read the other routes' lines. */
    onhiking?: () => void;
  } = $props();

  let hikingMode = $state(false);
  let dontRecord = $state(false);
  let picked = $state<string | null>(null);
  let problem = $state('');

  let hasLine = $derived(coords.length > 1);
  let shape = $derived(route.shape ?? inferShape(coords));
  // A write-up can say a line that closes is walked out and back; it cannot close one that doesn't.
  let loops = $derived(inferShape(coords) === 'loop' && route.shape !== 'out-and-back');
  // 'back', 'elsewhere', or the id of the route joined.
  let choice = $derived(picked ?? (shape === 'one-way' ? 'elsewhere' : 'back'));
  let joins = $derived(
    hikingMode
      ? joinableRoutes(coords, candidates, route.id).flatMap((j) => {
          const other = candidates.find((c) => c.id === j.id);
          return other ? [{ ...other, atM: j.atM }] : [];
        })
      : []
  );

  // A join no longer on offer is not left chosen.
  $effect(() => {
    if (hikingMode && picked && picked !== 'back' && picked !== 'elsewhere' && !joins.some((j) => j.id === picked)) {
      picked = null;
    }
  });

  let dialog = $state<HTMLDialogElement>();
  let gone = false;
  let busy = $state(false);
  /** A track of the hiker's own is to be saved or cleared before the hike starts. */
  let unsaved = $state(false);
  onMount(() => {
    const d = dialog;
    if (!d) return;
    // A browser without <dialog> modal support still shows it, just not as a modal.
    if (typeof d.showModal === 'function') d.showModal();
    else d.setAttribute('open', '');
    return () => { if (typeof d.close === 'function' && d.open) d.close(); };
  });
  onDestroy(() => (gone = true));

  /** Weak signal must not hold up a start. */
  function within<T>(work: Promise<T>, ms: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout>;
    const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('too slow')), ms)));
    return Promise.race([work, late]).finally(() => clearTimeout(timer));
  }

  async function regionFile<T>(name: string): Promise<T> {
    const res = await fetch(`${base}/data/${name}`);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${name}`);
    return (await res.json()) as T;
  }

  /** The way between two tops over the region's paths; none found, a straight step. */
  async function connector(regionId: string): Promise<(from: Point3, to: Point3) => Point3[]> {
    try {
      const net = trailNet(await within(regionFile(`network-${regionId}.geojson`) as Promise<Parameters<typeof trailNet>[0]>, 4000));
      return (from, to) => {
        const way = routeToTarget(net, { lon: from[0], lat: from[1] }, { lon: to[0], lat: to[1] });
        // Further than this round is not the link between two tops.
        if (way.kind !== 'route' || way.walkM > 2000) return [];
        return way.pieces.flatMap((p) => p.coords)
          .map((c): Point3 => (c[2] === undefined ? [c[0], c[1]] : [c[0], c[1], c[2]]));
      };
    } catch {
      return () => [];
    }
  }

  async function ownLandmarks(regionId: string): Promise<Landmark[]> {
    try {
      return (await within(regionFile<{ landmarks: Landmark[] }>(`landmarks-${regionId}.json`), 4000)).landmarks;
    } catch {
      return []; // the hike goes on without the app's own landmarks
    }
  }

  async function landmarks(line: Point3[], regionId: string, own: Landmark[], names: string[]) {
    try {
      return await within(hikeCandidates(line, archiveTileFetch(regionId), own, names), 5000);
    } catch (e) {
      console.warn('hike: landmarks', e);
      return hikeCandidates(line, async () => null, own, names).catch(() => []);
    }
  }

  async function start(): Promise<void> {
    if (busy) return;
    const record = !dontRecord;
    busy = true;
    problem = '';
    try {
      if (NATIVE && record) await emptyRecorder();
      if (gone) return;
      if (!hikingMode || !hasLine) return onstart(record);
      const regionId = regionAt({ lon: coords[0][0], lat: coords[0][1] }).id;
      const other = joins.find((j) => j.id === choice);
      const how: StartChoice = other ? { joinRouteId: other.id }
        : choice === 'elsewhere' ? 'finish-elsewhere' : 'back-same-way';
      const [connect, own] = await Promise.all([other ? connector(regionId) : undefined, ownLandmarks(regionId)]);
      const plan = planFor(route, coords, how, regionId, other && { ...other, connect });
      if (how === 'back-same-way' && inferShape(coords) === 'loop') plan.shape = loops ? 'loop' : 'out-and-back';
      const names = [route.title, ...(route.aliases ?? []), ...(other ? [other.title] : [])];
      const found = await landmarks(plan.coords, regionId, own, names);
      // Cancelled, or the page left, while the map was being read.
      if (gone) return;
      const id = await beginHike(plan, { routeId: route.id, record, candidates: found, journalPlan });
      await goto(`${base}/?hike=${encodeURIComponent(id)}`);
    } catch (e) {
      if (e instanceof UnsavedTrackError) unsaved = true;
      else problem = notMoved(e) ?? (e instanceof ActiveHikeError ? "You're already on a hike."
        : e instanceof TrackNotReadError ? e.message : "Couldn't start the hike on this device.");
    } finally {
      busy = false;
    }
  }
</script>

<dialog bind:this={dialog} class="start" aria-labelledby="hs-title" oncancel={(e) => { e.preventDefault(); onclose(); }}>
  <div class="asks">
    <h2 id="hs-title">Start hike</h2>
    {@render ready?.()}

    {#if hasLine}
      <label class="row">
        <span>
          <span class="ks-row-title">Hiking mode</span>
          <span class="ks-row-about">Shows only this hike on the map, what's ahead and when to turn back, and warns you if you leave the route.</span>
        </span>
        <input type="checkbox" class="box" bind:checked={hikingMode} onchange={() => { if (hikingMode) onhiking?.(); }} />
      </label>
    {/if}

    {#if hikingMode && hasLine}
      {#if lineNote}<p class="ks-row-about">{lineNote}</p>{/if}
      <fieldset>
        <legend class="sr">How you'll walk it</legend>
        <label class="row">
          <input type="radio" name="hs-choice" checked={choice === 'back'} onchange={() => (picked = 'back')} />
          <span>{loops ? 'Round the loop' : 'Back the same way'}</span>
        </label>
        <label class="row">
          <input type="radio" name="hs-choice" checked={choice === 'elsewhere'} onchange={() => (picked = 'elsewhere')} />
          <span>End somewhere else</span>
        </label>
      </fieldset>
      {#if joins.length}
        <fieldset>
          <legend>Join another route</legend>
          {#each joins as j (j.id)}
            <label class="row">
              <input type="radio" name="hs-choice" checked={choice === j.id} onchange={() => (picked = j.id)} />
              <span>{j.title}</span>
            </label>
          {/each}
        </fieldset>
      {/if}
    {/if}

    {#if NATIVE}
      <label class="row">
        <input type="checkbox" class="box" bind:checked={dontRecord} />
        <span>Don't record</span>
      </label>
    {:else if hasLine}
      <p class="ks-row-about">On the website, hiking mode guides you but doesn't record or alert in your pocket.</p>
    {/if}

    {#if busy && hikingMode}<p class="ks-row-about" role="status">Getting the map ready…</p>{/if}
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}
  </div>
  <div class="acts">
    <button type="button" class="ks-btn ks-btn-quiet" onclick={onclose}>Cancel</button>
    <button type="button" class="ks-btn ks-btn-primary" aria-disabled={busy} onclick={() => void start()}>Start</button>
  </div>
</dialog>
{#if unsaved}<UnsavedTrack onready={() => { unsaved = false; void start(); }} oncancel={() => (unsaved = false)} />{/if}

<style>
  .start {
    width: min(26rem, calc(100vw - 2rem)); max-height: calc(100dvh - 2rem); overflow: hidden; box-sizing: border-box;
    padding: 1.1rem 1rem; border: 0; border-radius: var(--ks-radius-card); background: var(--ks-surface); color: var(--ks-ink);
  }
  .start::backdrop { background: rgb(12 20 16 / 0.5); }
  .start[open] { display: flex; flex-direction: column; gap: 0.9rem; }
  /* What it asks scrolls; Start is always on the screen. Room at the edges for a focus ring. */
  .asks { display: flex; flex-direction: column; gap: 0.9rem; min-height: 0; overflow-y: auto; margin: -4px; padding: 4px; }
  .asks > :global(*) { flex: none; }
  h2 { margin: 0; font-size: var(--ks-text-lg); line-height: 1.25; }
  fieldset { margin: 0; padding: 0; border: 0; display: grid; gap: 0.2rem; }
  legend { padding: 0; margin-bottom: 0.3rem; font-weight: 600; }
  .row { display: flex; align-items: center; gap: 0.6rem; min-height: 44px; }
  .row > span:first-child:not(:last-child) { flex: 1; display: grid; }
  input { width: 1.4rem; height: 1.4rem; flex: none; margin: 0; accent-color: var(--ks-accent-fill); }
  p { margin: 0; }
  .error { color: var(--ks-error); font-size: var(--ks-text-md); }
  .acts { display: flex; gap: 0.6rem; justify-content: flex-end; flex: none; }
  .acts [aria-disabled='true'] { opacity: 0.5; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
</style>
