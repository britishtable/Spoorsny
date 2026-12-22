<script lang="ts">
  import type { RouteContent } from '../data/types';
  import { summariseGrade, gradeProse } from '../data/grade';
  import GradeStars from './GradeStars.svelte';
  import { ESTIMATE_NOTE, estimatedTime } from '../data/estimate';
  /**
   * `hasPlan` is true once the route page has resolved a real plan (a chosen
   * main). RoutePlan then owns the drawn-line figures — distance and ascent —
   * because those change with the reader's pick and RoutePlan's header is
   * what stays in sync with the pick. Printing them here too, from the
   * DEFAULT plan's `route.lineStats`, is what let this strip and RoutePlan's
   * header show two different numbers side by side after any pick or a
   * reverse (final review, I5). An undrawn route has no plan and behaves
   * exactly as before: this strip is the only place its figures appear.
   */
  let { route, hasPlan = false, compact = false }: { route: RouteContent; hasPlan?: boolean; compact?: boolean } = $props();
  // A multi-day hike's figures are its days' (MultiDayHike), and one of them may be a published
  // distance the whole line's measure would contradict: the line's own figures are not repeated here.
  let short = $derived(summariseGrade(route.grade));
  let prose = $derived(gradeProse(route.grade));
  let lineFigures = $derived(!!route.lineStats && !hasPlan && !route.multiDay);
  // Only where no source gives a time (publishedTime, set by the data build), and only from the figures this strip shows: once there is a
  // plan, RoutePlan estimates from the reader's pick.
  let estimate = $derived(route.publishedTime === false && lineFigures && route.lineStats
    ? estimatedTime(route.lineStats.distanceM, route.lineStats.ascentM) : null);
</script>

{#if compact}
  <!-- The overview beside the map: the short figures in one line, and the grade as its level
       and stars alone. The guide's sentences about them are the route page's. -->
  <dl class="brief">
    {#if route.grade}
      <div><dt>Grade</dt><dd>{#if short.level}{short.level}{#if short.stars}&nbsp;<GradeStars stars={short.stars} />{/if}{:else}{route.grade}{/if}{#if route.gradeSource === 'prose'}<span class="caveat" title="Inferred from prose, not a labelled field">~</span>{/if}</dd></div>
    {/if}
    {#if route.lineStats && lineFigures}
      <div><dt>Distance</dt><dd>{(route.lineStats.distanceM / 1000).toFixed(1)} km</dd></div>
      {#if route.lineStats.ascentM !== null}
        <div><dt>Ascent</dt><dd title="Estimated from a 30 m elevation model">≈ {route.lineStats.ascentM} m</dd></div>
      {/if}
    {/if}
    {#if route.heightGain && !(route.lineStats && lineFigures && route.lineStats.ascentM !== null)}
      <div class="long"><dt>Height gain</dt><dd>{route.heightGain}</dd></div>
    {/if}
    {#if route.time}<div class="long"><dt>Time</dt><dd>{route.time}</dd></div>
    {:else if estimate}<div><dt>Time</dt><dd title={ESTIMATE_NOTE}>{estimate}</dd></div>{/if}
  </dl>
{:else}
<dl class="stats">

  {#if route.grade}
    <!-- The level, the guide's stars drawn as stars and named as quality, then its sentence. -->
    <div><dt>Grade</dt><dd>{#if short.level && short.stars}{short.level}{' '}<GradeStars stars={short.stars} quality />{#if prose}<span class="prose">{prose}</span>{/if}{:else}{route.grade}{/if}{#if route.gradeSource === 'prose'}<span class="caveat" title="Inferred from prose, not a labelled field">~</span>{/if}</dd></div>
  {/if}
  {#if route.time}<div><dt>Time</dt><dd>{route.time}</dd></div>
  {:else if estimate}<div><dt>Time</dt><dd title={ESTIMATE_NOTE}>{estimate}</dd></div>{/if}
  {#if route.heightGain}<div><dt>Height gain</dt><dd>{route.heightGain}</dd></div>{/if}
  {#if route.lineStats && lineFigures}
    <div><dt>Distance</dt><dd>{(route.lineStats.distanceM / 1000).toFixed(1)} km</dd></div>
    {#if route.lineStats.ascentM !== null}
      <!-- "≈" because the DEM is 30 m and the line follows simplified tile
           geometry. The guide's own height gain stays above, unchanged. -->
      <div>
        <dt>Ascent</dt>
        <dd title="Estimated from a 30 m elevation model">≈ {route.lineStats.ascentM} m</dd>
      </div>
    {/if}
  {/if}
</dl>
{/if}

<style>
  /* Set like the legend in a map sheet's margin: what it is on the left, its value beside it,
     a hairline between. The guide's own figures are sentences more often than numbers
     ("2 hrs up, 2 down depending on fitness"), so each gets the row's whole width. */
  .stats { display: grid; margin: 0; border-top: 1px solid var(--ks-page-line); }
  .stats > div { display: grid; grid-template-columns: 6.25rem minmax(0, 1fr); gap: 0.75rem; align-items: baseline; padding: 0.5rem 0; border-bottom: 1px solid var(--ks-page-line); }
  dt { font-size: 0.85rem; color: var(--ks-page-muted); }
  dd { margin: 0; line-height: 1.35; font-variant-numeric: tabular-nums; }
  .brief { display: flex; flex-wrap: wrap; gap: 0.5rem 1.75rem; margin: 0; }
  .brief dt { font-size: 0.8rem; }
  .brief dd { font-weight: 600; }
  /* A sentence from the guide: its own row, one line of it. */
  .brief .long { flex: 1 0 100%; min-width: 0; }
  .brief .long dd { font-weight: 400; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .caveat { opacity: 0.7; cursor: help; }
  .prose { display: block; }
</style>
