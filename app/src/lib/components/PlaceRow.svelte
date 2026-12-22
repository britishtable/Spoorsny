<script lang="ts">
  /** A written-up place in Explore's list: its name, and the first sentence of what is written. */
  import type { Landmark } from '../map/landmarks';
  import { firstSentence } from '../data/explore';

  let { place, onchoose }: { place: Landmark; onchoose: (place: Landmark) => void } = $props();
  const id = $props.id();
  let line = $derived(firstSentence(place.text));
</script>

<!-- Named by the place alone; its sentence is the description, so a screen reader's list of
     buttons is a list of names. -->
<button type="button" class="row" aria-labelledby="{id}-name" aria-describedby="{id}-line" onclick={() => onchoose(place)}>
  <span class="name" id="{id}-name">{place.name}</span>
  <span class="line" id="{id}-line">{line}</span>
</button>

<style>
  .row {
    display: flex; flex-direction: column; gap: 1px; width: 100%; box-sizing: border-box;
    padding: 0.4rem var(--ks-inset, 0.5rem); border: 0; border-radius: 8px;
    background: transparent; color: inherit; font: inherit; line-height: 1.3; text-align: left;
  }
  .row:focus-visible { outline-offset: -2px; }
  @media (hover: hover) { .row:hover { background: color-mix(in srgb, currentColor 8%, transparent); } }
  .row:active { background: color-mix(in srgb, currentColor 14%, transparent); }
  @media (pointer: coarse) { .row { min-height: 48px; } }
  .name { font-weight: 600; }
  /* Two lines at most: the rest is on the card a tap opens. */
  .line {
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden;
    font-size: var(--ks-text-sm); color: var(--ks-page-muted);
  }
</style>
