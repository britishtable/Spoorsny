<script lang="ts">
  import { areaSummary, type AreaDef } from '../data/area-map';
  import type { RouteIndexEntry } from '../data/types';

  let {
    areas,
    entries,
    onhover,
    onchoose
  }: {
    areas: AreaDef[];
    entries: RouteIndexEntry[];
    onhover: (id: string | null) => void;
    onchoose: (id: string) => void;
  } = $props();

</script>

<!-- A row and its wash are the same control: pointing at one raises the
     other. Focus counts as pointing, so a keyboard walk down the list shows
     each area the way a mouse does. -->
<ul class="areas">
  {#each areas as area (area.id)}
    {@const n = areaSummary(entries, area.id).routes}
    <li>
      <button
        type="button"
        class="row"
        aria-label="{area.short}, {n} {n === 1 ? 'route' : 'routes'}"
        onmouseenter={() => onhover(area.id)}
        onmouseleave={() => onhover(null)}
        onfocus={() => onhover(area.id)}
        onblur={() => onhover(null)}
        onclick={() => onchoose(area.id)}
      >
        <span class="swatch" style:background={area.color} aria-hidden="true"></span>
        <span class="name">{area.short}</span>
        <span class="count">{n}</span>
      </button>
    </li>
  {/each}
</ul>

<style>
  .areas { list-style: none; margin: 0; padding: 0; }
  .row {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    width: 100%;
    /* A thumb-sized target: 48 px, whatever the font size does. */
    min-height: 48px;
    padding: 0.5rem var(--ks-inset, 0.5rem);
    border: none;
    border-radius: 8px;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .row:hover, .row:focus-visible { background: color-mix(in srgb, currentColor 8%, transparent); }
  .row:active { background: color-mix(in srgb, currentColor 14%, transparent); }
  .row:focus-visible { outline-offset: -2px; }
  .swatch {
    flex: none;
    width: 1rem;
    height: 1rem;
    border-radius: 4px;
    box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.15);
  }
  .name { flex: 1; font-weight: 600; }
  .count { font-variant-numeric: tabular-nums; opacity: 0.7; font-size: var(--ks-text-sm); }
</style>
