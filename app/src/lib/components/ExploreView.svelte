<script lang="ts">
  /**
   * Explore: the kinds to turn off, then the written-up places grouped by kind, history first,
   * nearest the centre first within a kind; the parks, forests and gardens first of all, whatever
   * kinds are off. A row goes to the place and opens its card.
   */
  import type { PurposeViewProps } from './purpose-views';
  import { purposeDef, purposePlaces } from '../data/purposes';
  import { EXPLORE_KIND_ORDER, exploreGroups, listedOnce } from '../data/explore';
  import KindChips from './KindChips.svelte';
  import PlaceRow from './PlaceRow.svelte';
  import PurposeList from './PurposeList.svelte';

  let { purpose, places, parks = [], centre, area, regionName, onchange, onback, onclear, onplace }: PurposeViewProps = $props();

  let hidden = $derived(purpose.hidden ?? []);
  // Each place once: a place marked twice on the map with the same words is one row (listedOnce).
  let shown = $derived(listedOnce(purposePlaces(places ?? [], purpose)));
  let groups = $derived(exploreGroups(shown, centre, parks));
  // The kinds there are here, and any turned off, so a kind can always be turned back on.
  let kinds = $derived.by(() => {
    const all = [...new Set([...(places ?? []).map((p) => p.kind), ...hidden])];
    const rank = (k: string) => (EXPLORE_KIND_ORDER.indexOf(k) + EXPLORE_KIND_ORDER.length + 1) % (EXPLORE_KIND_ORDER.length + 1);
    return all.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  });
  let where = $derived(area ? area.name : regionName);
</script>

{#if places === null}
  <p class="wait" role="status">Reading the write-ups…</p>
{:else}
  {#if kinds.length}
    <KindChips {kinds} {hidden} onchange={(h) => onchange({ ...purpose, hidden: h })} />
  {/if}
  <PurposeList label="Explore" count={shown.length + parks.length} empty={purposeDef('explore')!.empty(where, purpose)} {area} {regionName} {onback} {onclear}>
    {#each groups as group (group.kind)}
      <h3 class="kind-head">{group.label}</h3>
      {#each group.places as place (`${place.name}@${place.lon},${place.lat}`)}
        <PlaceRow {place} onchoose={onplace} />
      {/each}
    {/each}
  </PurposeList>
{/if}

<style>
  .wait { margin: 0.5rem 0 0.75rem; padding-inline: var(--ks-inset, 0.5rem); color: var(--ks-page-muted); }
  /* As the panel's other list headings: small capitals under the list's own title. */
  .kind-head {
    margin: 0.75rem 0 0.25rem; padding-inline: var(--ks-inset, 0.5rem);
    font-size: var(--ks-text-xs); font-weight: 600; text-transform: uppercase; letter-spacing: 0.1em;
    color: var(--ks-page-muted);
  }
</style>
