<script lang="ts">
  /**
   * Day hikes: the length to show, then the written guides ahead of the paths only OpenStreetMap
   * knows, each group under its heading so the order explains itself. A row gives the line's measured
   * length where the route has one. With the length narrowed, a route with no measured length is left
   * out, and a line says how many are.
   */
  import type { PurposeViewProps } from './purpose-views';
  import { FULL_LENGTH, isGuide, purposeDef } from '../data/purposes';
  import { km } from '../data/multi-day';
  import LengthControl from './LengthControl.svelte';
  import PurposeList from './PurposeList.svelte';
  import RouteRow from './RouteRow.svelte';

  let { purpose, routes, widest = routes, area, regionName, doneIds, elsewhere, onregion, onchange, onback, onclear }: PurposeViewProps = $props();

  let lengths = $derived(purpose.lengths ?? FULL_LENGTH);
  let narrowed = $derived(lengths.lo !== FULL_LENGTH.lo || lengths.hi !== FULL_LENGTH.hi);
  let where = $derived(area ? area.name : regionName);
  // None here at any length: there is nothing to narrow, so no buttons.
  let none = $derived(widest.length === 0);
  let unmeasured = $derived(narrowed ? widest.filter((e) => e.distanceM === undefined).length : 0);
  let groups = $derived(
    [
      { label: 'Written guides', rows: routes.filter(isGuide) },
      { label: 'Mapped paths', rows: routes.filter((e) => !isGuide(e)) }
    ].filter((g) => g.rows.length)
  );
</script>

{#if !none}
  <LengthControl value={lengths} onchange={(l) => onchange({ ...purpose, lengths: l })} />
  {#if unmeasured}
    <p class="left-out">{unmeasured === 1 ? '1 route here has no measured length and is not shown.' : `${unmeasured} routes here have no measured length and are not shown.`}</p>
  {/if}
{/if}
<PurposeList label="Day hikes" count={routes.length} empty={purposeDef('day-hikes')!.empty(where, purpose)}
  {area} {regionName} {onback} {onclear} {elsewhere} {onregion}>
  {#each groups as group (group.label)}
    <h3 class="group-head">{group.label}</h3>
    {#each group.rows as route (route.id)}
      <RouteRow {route} done={doneIds.has(route.id)} detail={route.distanceM === undefined ? undefined : km(route.distanceM)} />
    {/each}
  {/each}
</PurposeList>

<style>
  .left-out { margin: 0 0 8px; padding-inline: var(--ks-inset, 0.5rem); font-size: var(--ks-text-sm); line-height: 1.4; color: var(--ks-page-muted); }
  /* As Explore's kinds and the panel's other list headings: small capitals under the list's own title. */
  .group-head {
    margin: 0.75rem 0 0.25rem; padding-inline: var(--ks-inset, 0.5rem);
    font-size: var(--ks-text-xs); font-weight: 600; text-transform: uppercase; letter-spacing: 0.1em;
    color: var(--ks-page-muted);
  }
</style>
