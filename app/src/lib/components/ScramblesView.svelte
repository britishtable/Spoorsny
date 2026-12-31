<script lang="ts">
  /**
   * Scrambles: the grade range, then the routes easiest first, grade leading each row. Paths that only
   * OpenStreetMap grades as scrambles follow in a group of their own, which the range does not narrow.
   */
  import type { PurposeViewProps } from './purpose-views';
  import { isOsmScramble } from '../data/purposes';
  import GradeRangeControl from './GradeRangeControl.svelte';
  import PurposeList from './PurposeList.svelte';
  import RouteRow from './RouteRow.svelte';

  let { purpose, routes, area, regionName, doneIds, stepUp, elsewhere, onregion, onchange, onback, onclear }: PurposeViewProps = $props();
  // None in the region at all (only then is another region offered): there is nothing here to narrow.
  let none = $derived(routes.length === 0 && !!elsewhere);
  let byOsm = $derived(routes.filter(isOsmScramble));
  let byGuide = $derived(routes.filter((e) => !isOsmScramble(e)));
  const osmGrade = (difficulty: string | null | undefined) => /SAC (T[3-6])/.exec(difficulty ?? '')?.[1];
</script>

{#if !none}<GradeRangeControl value={purpose.grades} {stepUp} onchange={(grades) => onchange({ ...purpose, grades })} />{/if}
{#if byOsm.length === 0}
  <PurposeList label="Scrambles" rows={routes} {doneIds} {area} {regionName} {onback} {onclear} {elsewhere} {onregion}
    empty={none ? `No scrambles in ${area ? area.name : regionName} yet.` : undefined} />
{:else}
  <PurposeList label="Scrambles" count={routes.length} {area} {regionName} {onback} {onclear} {elsewhere} {onregion}>
    {#each byGuide as route (route.id)}
      <RouteRow {route} done={doneIds.has(route.id)} lead="grade" />
    {/each}
    <h3 class="group-head">Graded by OpenStreetMap only</h3>
    <p class="group-note">Nothing is written about these. OpenStreetMap's grade is all there is to go on, and it is not the guide's scale: read each one's page before choosing it.</p>
    {#each byOsm as route (route.id)}
      <RouteRow {route} done={doneIds.has(route.id)} detail={osmGrade(route.difficulty) ? `OpenStreetMap grade ${osmGrade(route.difficulty)}` : undefined} />
    {/each}
  </PurposeList>
{/if}

<style>
  /* As Day hikes' groups. */
  .group-head {
    margin: 0.75rem 0 0.25rem; padding-inline: var(--ks-inset, 0.5rem);
    font-size: var(--ks-text-xs); font-weight: 600; text-transform: uppercase; letter-spacing: 0.1em;
    color: var(--ks-page-muted);
  }
  .group-note { margin: 0 0 0.35rem; padding-inline: var(--ks-inset, 0.5rem); font-size: var(--ks-text-sm); line-height: 1.4; color: var(--ks-page-muted); }
</style>
