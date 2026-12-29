<script lang="ts">
  /**
   * How far, how high and how long a hike under way has been, however it was started. The distance is all
   * that has been recorded since it began, its ends included: hiding them is for those it is shared with.
   */
  import { untrack } from 'svelte';
  import type { Hike } from '../data/types';
  import { elapsedWords, hikeClock } from '../hike/clock';
  import { heightNow, heightWords, lineHeights, stillThere } from '../hike/height';
  import type { HikePlan } from '../hike/plan';
  import { phoneReadings } from '../hike/readings.svelte';
  import { FIRST_FIX_MS } from '../hike/recording';
  import { hikeSession, savedPlan } from '../hike/session.svelte';
  import { routePlan } from '../hike/summary-view';
  import { formatDistance, linePasses, totalDistanceM } from '../map/profile';
  import { livePosition } from '../position/live';
  import { OFF_ROUTE_M } from '../position/route-status';
  import { trackState } from '../track/recorder';
  import { walkedM } from '../track/track';

  let { hike, path, brief = false }: {
    hike: Hike;
    /** Where there is little room, only how high: the rest is on the map's record button. */
    brief?: boolean;
    /** The page shown: a route that could not be read is tried again on the next. */
    path?: string;
  } = $props();

  let startedAt = $derived(Date.parse(hike.startedAt ?? ''));
  // What was on the recorder from before the hike is not this hike's.
  let points = $derived($trackState.points.filter((p) => p.at >= startedAt - FIRST_FIX_MS));
  let walked = $derived(points.length || $trackState.recording ? walkedM(points) : null);

  let read = $state.raw<{ id: string; plan: HikePlan } | null>(null);
  // The way chosen at Start, live or after a restart, before the route's own.
  let chosen = $derived($hikeSession?.hikeId === hike.id ? $hikeSession.plan : savedPlan(hike.id));
  $effect(() => {
    const id = hike.id;
    void path;
    if (chosen || untrack(() => read?.id) === id) return;
    void routePlan(untrack(() => hike)).then((plan) => { if (plan && hike.id === id) read = { id, plan }; });
  });
  let plan = $derived(chosen ?? (read?.id === hike.id ? read.plan : null));
  // As the summary counts what was planned: there and back is the line twice.
  let whole = $derived(plan && plan.coords.length > 1 ? totalDistanceM(plan.coords) * (plan.shape === 'out-and-back' ? 2 : 1) : null);

  const readings = phoneReadings();
  let line = $derived(lineHeights(plan));
  let height = $derived.by(() => {
    const fix = $livePosition.fix;
    const last = points.at(-1);
    const here = fix && !(last && last.at > fix.at) ? fix : last;
    // Paused, not recording, or with no signal: no height rather than that of a place left behind.
    if (!here || !stillThere(here.at, $hikeClock, $trackState.recording)) return null;
    // The nearest part of the line: which way along it the hiker is going makes no difference to its height.
    const on = plan ? linePasses(plan.coords, [here.lon, here.lat]).sort((a, b) => a.offM - b.offM)[0] : undefined;
    return heightNow(line, on && on.offM <= OFF_ROUTE_M ? on.alongM : null, readings.list, here.at);
  });

  let distance = $derived(walked === null ? null : whole === null ? formatDistance(walked) : `${formatDistance(walked)} of ${formatDistance(whole)}`);
</script>

<!-- In the banner, whose changes are read out: these change all the time, so they are not. -->
<div class="live" class:brief role="group" aria-label="This hike so far" aria-live="off">
  {#if distance}<span class="twice">{distance}</span>{/if}
  {#if height !== null}<span>{heightWords(height)}</span>{/if}
  {#if !Number.isNaN(startedAt)}<span class="twice">{elapsedWords(startedAt, $hikeClock)}</span>{/if}
</div>

<style>
  /* A row of its own under the banner's buttons. */
  .live {
    order: 1; flex: 1 1 100%; display: flex; flex-wrap: wrap; gap: 0 1.1rem; padding-bottom: 0.45rem;
    font-size: var(--ks-text-lg); font-weight: 650; line-height: 1.3; font-variant-numeric: tabular-nums;
  }
  @media (max-width: 26rem) { .live { column-gap: 0.8rem; font-size: var(--ks-text-md); } }
  @container (max-width: 17.5em) {
    .brief { order: 0; flex: 1 1 38%; padding: 0; font-size: var(--ks-text-sm); line-height: 1.15; }
    .brief .twice { display: none; }
  }
</style>
