<script lang="ts">
  /** Scrambles: the grade range, then the routes easiest first, grade leading each row. */
  import type { PurposeViewProps } from './purpose-views';
  import GradeRangeControl from './GradeRangeControl.svelte';
  import PurposeList from './PurposeList.svelte';

  let { purpose, routes, area, regionName, doneIds, stepUp, elsewhere, onregion, onchange, onback, onclear }: PurposeViewProps = $props();
  // None in the region at all (only then is another region offered): there is nothing here to narrow.
  let none = $derived(routes.length === 0 && !!elsewhere);
</script>

{#if !none}<GradeRangeControl value={purpose.grades} {stepUp} onchange={(grades) => onchange({ ...purpose, grades })} />{/if}
<PurposeList label="Scrambles" rows={routes} {doneIds} {area} {regionName} {onback} {onclear} {elsewhere} {onregion}
  empty={none ? `No scrambles in ${area ? area.name : regionName} yet.` : undefined} />
