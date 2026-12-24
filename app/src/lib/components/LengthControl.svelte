<script lang="ts">
  /** Which lengths of day hike to show: four buttons, the pressed ones are the range (as Scrambles' grades). */
  import { LENGTH_BANDS, toggleLength } from '../data/purposes';
  import type { GradeRange } from '../data/grade';

  let { value, onchange }: { value: GradeRange; onchange: (r: GradeRange) => void } = $props();
</script>

<!-- The group's name is its aria-label; the visible words are the same, for the eye. -->
<div class="range">
  <span class="lab" aria-hidden="true">Line length</span>
  <div class="bands" role="group" aria-label="Line length">
    {#each LENGTH_BANDS as band, i (band.label)}
      <button type="button" class="band" aria-pressed={i + 1 >= value.lo && i + 1 <= value.hi} onclick={() => onchange(toggleLength(value, i + 1))}>{band.label}</button>
    {/each}
  </div>
</div>

<style>
  /* The words above, then the four in one row sharing its width; they wrap only at a large text size. */
  .range { margin: 2px 0 8px; padding-inline: var(--ks-inset, 0.5rem); }
  .lab { display: block; margin-bottom: 4px; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
  .bands { display: flex; flex-wrap: wrap; gap: 4px; }
  /* Outlined on the page; pressed, filled with its ink, as a grade and the purpose pill are. */
  .band {
    display: inline-flex; align-items: center; justify-content: center; flex: 1 1 auto; min-height: 34px; padding: 0 0.3rem;
    border: 0; border-radius: 8px; box-shadow: inset 0 0 0 1px var(--ks-page-outline);
    background: transparent; color: var(--ks-page-muted);
    font: inherit; font-size: var(--ks-text-sm); font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap;
    transition: background-color 120ms ease, color 120ms ease;
  }
  @media (hover: hover) { .band[aria-pressed='false']:hover { color: var(--ks-page-ink); background: color-mix(in srgb, currentColor 8%, transparent); } }
  .band[aria-pressed='true'] { background: var(--ks-page-ink); color: var(--ks-page); box-shadow: none; }
  @media (pointer: coarse) { .band { min-height: 44px; } }
  @media (prefers-reduced-motion: reduce) { .band { transition: none; } }
</style>
