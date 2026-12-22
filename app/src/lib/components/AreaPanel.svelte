<script lang="ts">
  import { areaSummary, routesInArea, type AreaDef } from '../data/area-map';
  import type { RouteIndexEntry } from '../data/types';
  import RouteRow from './RouteRow.svelte';
  import EmptyState from './EmptyState.svelte';
  import { clearFilter } from './FilterControl.svelte';
  import { gradesText, routesText } from './area-summary';

  let {
    area,
    entries,
    allEntries,
    doneIds,
    onback
  }: {
    area: AreaDef;
    /** Filtered: what the list shows. */
    entries: RouteIndexEntry[];
    /** Unfiltered: what the summary describes, so the filters never change the facts about an area. */
    allEntries: RouteIndexEntry[];
    doneIds: Set<string>;
    onback: () => void;
  } = $props();

  let summary = $derived(areaSummary(allEntries, area.id));
  let line = $derived(
    [
      routesText(summary.routes),
      `${summary.withLines} with ${summary.withLines === 1 ? 'a line' : 'lines'}`,
      gradesText(summary)
    ]
      .filter(Boolean)
      .join(' · ')
  );
  let routes = $derived(routesInArea(entries, area.id));
  // The picks that survive the filters, most popular first.
  let popular = $derived(
    area.popular
      .map((p) => routes.find((r) => r.id === p.routeId))
      .filter((r): r is RouteIndexEntry => r !== undefined)
  );
  let backText = $derived(area.parent === 'table-mountain' ? '← All areas · Table Mountain' : '← All areas');
</script>

<section class="panel" style:--area={area.color}>
  <button type="button" class="back" onclick={onback}>{backText}</button>
  <h2><span class="swatch" aria-hidden="true"></span>{area.name}</h2>
  <p class="summary" data-testid="area-summary">{line}</p>
  <p class="overview">{area.overview}</p>

  {#if popular.length}
    <section aria-label="Popular">
      <h3>Popular</h3>
      {#each popular as route (route.id)}
        <RouteRow {route} done={doneIds.has(route.id)} />
      {/each}
    </section>
  {/if}

  <section aria-label="All routes">
    <h3>All routes</h3>
    {#each routes as route (route.id)}
      <RouteRow {route} done={doneIds.has(route.id)} />
    {:else}
      <!-- Said by its cause: an area with routes the filter hides (and the way to undo it), or one with none at all. -->
      {#if summary.routes}
        <div class="filtered"><EmptyState text="Your filter hides every route." action={{ label: 'Clear filter', run: clearFilter }} /></div>
      {:else}
        <p class="empty">No routes in this area yet</p>
      {/if}
    {/each}
  </section>
</section>

<style>
  .back {
    display: inline-flex;
    align-items: center;
    min-height: 48px;
    padding: 0 var(--ks-inset, 0.5rem);
    margin: 0 0 0.25rem;
    border: none;
    border-radius: 8px;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .back:hover, .back:focus-visible { background: color-mix(in srgb, currentColor 8%, transparent); }
  .back:active { background: color-mix(in srgb, currentColor 14%, transparent); }
  h2, .summary, .overview, h3 { padding-inline: var(--ks-inset, 0.5rem); }
  h2 { display: flex; align-items: center; gap: 0.5rem; margin: 0 0 0.2rem; font-size: var(--ks-text-lg); line-height: 1.25; }
  .swatch { width: 0.9rem; height: 0.9rem; border-radius: 4px; background: var(--area); flex: none; }
  .summary { margin: 0 0 0.5rem; font-size: var(--ks-text-sm); opacity: 0.75; font-variant-numeric: tabular-nums; }
  .overview { margin: 0 0 0.75rem; line-height: 1.45; font-size: var(--ks-text-md); }
  /* In the phone's sheet the bar above is the title: the heading stays for a screen reader,
     unseen, and the area's colour moves to the line under it. */
  @media (max-width: 48rem) {
    :global(aside.sheet) h2 { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    :global(aside.sheet) .summary::before {
      content: ''; display: inline-block; width: 0.75rem; height: 0.75rem; margin-right: 0.45rem;
      border-radius: 3px; background: var(--area); vertical-align: -0.06rem;
    }
  }
  h3 {
    margin: 0.75rem 0 0.25rem;
    font-size: var(--ks-text-xs);
    text-transform: uppercase;
    letter-spacing: 0.1em;
    opacity: 0.7;
  }
  .empty { margin: 0.25rem var(--ks-inset, 0.5rem); font-size: var(--ks-text-md); opacity: 0.75; }
  .filtered { margin: 0.25rem var(--ks-inset, 0.5rem) 0.5rem; }
</style>
