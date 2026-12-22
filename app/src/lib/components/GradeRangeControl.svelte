<script lang="ts">
  /** Which scramble grades to show: five buttons, the pressed ones are the range. */
  import { toggleGrade } from '../data/purposes';
  import type { GradeRange } from '../data/grade';

  let { value, stepUp, onchange }: {
    value: GradeRange;
    stepUp: GradeRange | null;
    onchange: (r: GradeRange) => void;
  } = $props();

  const GRADES = [1, 2, 3, 4, 5];
  let showStepUp = $derived(stepUp !== null && (stepUp.lo !== value.lo || stepUp.hi !== value.hi));
</script>

<div class="range">
  <!-- The group's name is its aria-label; this is the same word, for the eye. -->
  <span class="lab" aria-hidden="true">Grade</span>
  <div class="grades" role="group" aria-label="Grade">
    {#each GRADES as n (n)}
      <button type="button" class="grade" aria-pressed={n >= value.lo && n <= value.hi} onclick={() => onchange(toggleGrade(value, n))}>{n}</button>
    {/each}
  </div>
  {#if showStepUp && stepUp}
    <button type="button" class="step" onclick={() => onchange(stepUp)}>A step up</button>
  {/if}
</div>

<style>
  .range {
    display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px;
    margin: 2px 0 8px; padding-inline: var(--ks-inset, 0.5rem);
  }
  .lab { font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
  .grades { display: flex; gap: 4px; }
  /* Outlined on the page; pressed, filled with its ink, as the purpose pill is when on. */
  .grade {
    display: grid; place-items: center; width: 34px; height: 34px; padding: 0;
    border: 0; border-radius: 8px; box-shadow: inset 0 0 0 1px var(--ks-page-outline);
    background: transparent; color: var(--ks-page-muted);
    font: inherit; font-size: var(--ks-text-md); font-weight: 600; font-variant-numeric: tabular-nums;
    transition: background-color 120ms ease, color 120ms ease;
  }
  @media (hover: hover) { .grade[aria-pressed='false']:hover { color: var(--ks-page-ink); background: color-mix(in srgb, currentColor 8%, transparent); } }
  .grade[aria-pressed='true'] { background: var(--ks-page-ink); color: var(--ks-page); box-shadow: none; }
  .step {
    display: inline-flex; align-items: center; min-height: 34px; padding: 0;
    border: 0; background: none; font: inherit; font-size: var(--ks-text-sm); font-weight: 600;
    color: var(--ks-accent-text); text-decoration: underline; text-underline-offset: 0.15em;
  }
  @media (hover: hover) { .step:hover { text-decoration-thickness: 2px; } }
  @media (pointer: coarse) {
    .grade { width: 44px; height: 44px; }
    .step { min-height: 44px; }
  }
  @media (prefers-reduced-motion: reduce) { .grade { transition: none; } }
</style>
