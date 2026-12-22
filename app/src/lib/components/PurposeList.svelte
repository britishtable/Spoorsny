<script lang="ts">
  /**
   * Under a purpose the panel is one flat list: the region's, or the area entered. This is the
   * frame every purpose shares (heading, count, the way back, the empty line); a purpose that lists
   * something other than routes passes its own rows as children, with their count.
   */
  import type { Snippet } from 'svelte';
  import type { RouteIndexEntry } from '../data/types';
  import type { AreaDef } from '../data/area-map';
  import { FULL_RANGE, PURPOSES } from '../data/purposes';
  import RouteRow from './RouteRow.svelte';

  let { label, rows = [], doneIds = new Set<string>(), area, regionName, onback, onclear, count, empty, children, elsewhere = null, onregion }: {
    label: string;
    rows?: RouteIndexEntry[];
    doneIds?: Set<string>;
    area: AreaDef | null;
    regionName: string;
    onback: () => void;
    onclear: () => void;
    /** How many the children list; the routes' count without them. */
    count?: number;
    /** The line for nothing to show; the purpose's own, as its definition words it, without it. */
    empty?: string;
    /** The rows, for a purpose whose rows are not routes. */
    children?: Snippet;
    /** With nothing here: the region that has some, offered as the picker offers it. */
    elsewhere?: { regionId: string; regionName: string; count: number } | null;
    onregion?: (regionId: string) => void;
  } = $props();

  let where = $derived(area ? area.name : regionName);
  let n = $derived(count ?? rows.length);
  let def = $derived(PURPOSES.find((p) => p.label === label));
  let emptyLine = $derived(empty ?? def?.empty(where, { id: def.id, grades: FULL_RANGE }) ?? `Nothing in ${where}.`);
</script>

{#if area}
  <button type="button" class="back" onclick={onback}>← All of {regionName}</button>
{/if}
{#if n > 0}
  <h2 class="list-head">{label} in {where} <span class="n">· {n}</span></h2>
  {#if children}
    {@render children()}
  {:else}
    {#each rows as route (route.id)}
      <RouteRow {route} done={doneIds.has(route.id)} lead="grade" />
    {/each}
  {/if}
{:else}
  <p class="empty">{emptyLine}</p>
  <!-- The ways on, as page buttons: the region that has some is the one filled action. -->
  {#if !area}
    <div class="ways">
      {#if elsewhere && onregion}
        <button type="button" class="ks-btn ks-btn-primary" onclick={() => onregion(elsewhere.regionId)}>See the {elsewhere.count === 1 ? 'one' : elsewhere.count} in {elsewhere.regionName}</button>
      {/if}
      <button type="button" class="ks-btn" onclick={onclear}>Show everything</button>
    </div>
  {/if}
{/if}

<style>
  .back {
    display: inline-flex; align-items: center; min-height: 48px; padding: 0 var(--ks-inset, 0.5rem);
    margin: 0 0 0.25rem; border: none; border-radius: 8px; background: transparent;
    color: inherit; font: inherit;
  }
  .back:focus-visible { background: color-mix(in srgb, currentColor 8%, transparent); }
  @media (hover: hover) { .back:hover { background: color-mix(in srgb, currentColor 8%, transparent); } }
  .back:active { background: color-mix(in srgb, currentColor 14%, transparent); }
  /* A title in sentence case, not the small capitals of the other lists' headings: this list is
     the whole of what the reader asked for. */
  .list-head {
    margin: 6px 0 4px; padding-inline: var(--ks-inset, 0.5rem);
    font-size: var(--ks-text-md); font-weight: 700; line-height: 1.3;
  }
  .n { font-weight: 400; color: var(--ks-page-muted); font-variant-numeric: tabular-nums; }
  /* In the phone's sheet the bar above is this title already: kept for a screen reader, unseen. */
  @media (max-width: 48rem) {
    :global(aside.sheet) .list-head {
      position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden;
      clip-path: inset(50%); white-space: nowrap;
    }
  }
  .empty { margin: 0.5rem 0 0.75rem; padding-inline: var(--ks-inset, 0.5rem); }
  .ways { display: flex; flex-wrap: wrap; gap: 0.5rem; padding-inline: var(--ks-inset, 0.5rem); margin-bottom: 0.75rem; }
</style>
