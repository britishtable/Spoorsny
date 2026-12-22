<script lang="ts">
  /** Explore's own control: the kinds listed, each a pressed button to turn off and on again. */
  import { kindPlural, toggleKind } from '../data/explore';

  let { kinds, hidden, onchange }: {
    /** The kinds there are, in list order. */
    kinds: string[];
    hidden: string[];
    onchange: (hidden: string[]) => void;
  } = $props();
</script>

<!-- The group's name is its aria-label; the visible word is the same, for the eye. -->
<div class="kinds">
  <span class="lab" aria-hidden="true">Kinds</span>
  <div class="chips" role="group" aria-label="Kinds">
    {#each kinds as kind (kind)}
      <button type="button" class="chip" aria-pressed={!hidden.includes(kind)} onclick={() => onchange(toggleKind(hidden, kind))}>
        {kindPlural(kind)}
      </button>
    {/each}
  </div>
</div>

<style>
  .kinds {
    display: flex; align-items: baseline; gap: 6px 10px;
    margin: 2px 0 8px; padding-inline: var(--ks-inset, 0.5rem);
  }
  .lab { flex: none; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
  .chips { display: flex; flex-wrap: wrap; gap: 4px; }
  /* Pressed (shown), filled with the page's ink as a grade is; turned off, outlined and muted. */
  .chip {
    display: inline-flex; align-items: center; min-height: 32px; padding: 0 0.7rem;
    border: 0; border-radius: 999px; box-shadow: inset 0 0 0 1px var(--ks-page-outline);
    background: transparent; color: var(--ks-page-muted);
    font: inherit; font-size: var(--ks-text-sm); font-weight: 600; white-space: nowrap;
    transition: background-color 120ms ease, color 120ms ease;
  }
  .chip[aria-pressed='true'] { background: var(--ks-page-ink); color: var(--ks-page); box-shadow: none; }
  @media (hover: hover) { .chip[aria-pressed='false']:hover { color: var(--ks-page-ink); background: color-mix(in srgb, currentColor 8%, transparent); } }
  .chip:active { filter: brightness(0.92); }
  @media (pointer: coarse) { .chip { min-height: 44px; padding: 0 0.85rem; } }
  /* In the phone's sheet, one row that scrolls sideways: wrapped, the kinds took three rows of the
     sheet before the first place. A little room above and below for the focus ring. */
  @media (max-width: 48rem) {
    .kinds { align-items: center; }
    .chips { flex-wrap: nowrap; min-width: 0; overflow-x: auto; padding: 3px 2px; scrollbar-width: none; }
    .chips::-webkit-scrollbar { display: none; }
    .chip { flex: none; }
  }
  @media (prefers-reduced-motion: reduce) { .chip { transition: none; } }
</style>
