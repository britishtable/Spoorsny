<script lang="ts">
  import type { RouteSource, TrailExtra } from '../data/types';
  /**
   * What a network route adds to a route page: where its line comes from, OSM's
   * difficulty, a hand-built line's legs, and the sourced notes. Shared by the
   * preview and the full page, so the two never word it differently.
   */
  let { trail, source }: { trail: TrailExtra; source: RouteSource } = $props();

  let origin = $derived(
    source === 'openstreetmap'
      ? trail.osmWay != null
        ? 'From a named path in OpenStreetMap.'
        : 'From a named route in OpenStreetMap.'
      : source === 'kaapspoor'
        ? trail.basis === 'osm'
          ? 'Line built by Spoorsny along paths mapped in OpenStreetMap.'
          : trail.basis === 'mixed'
            ? 'Line built by Spoorsny: on mapped paths, approximate in places.'
            : 'Line built by Spoorsny: approximate, placed from route descriptions and the terrain, not a mapped path.'
        : trail.lineFromOsm
          ? trail.osmWay != null
            ? "Also a named path in OpenStreetMap: its line here is that path's."
            : "Also a named route in OpenStreetMap: its line here is OpenStreetMap's."
          : trail.osmRelation != null
          ? 'Also a named route in OpenStreetMap.'
          : null
  );
  // OSM's grade is all there is to go on for a path nothing is written about: from T3 up it is a scramble.
  let scramble = $derived(source === 'openstreetmap' && /SAC T[3-6]/.test(trail.difficulty ?? ''));
</script>

<div class="trail">
  {#if origin}<p class="origin" class:approx={source === 'kaapspoor' && trail.basis !== 'osm'}>{origin}</p>{/if}
  {#if trail.notDrawn}<p class="approx" data-testid="not-drawn">{trail.notDrawn}</p>{/if}
  {#if trail.difficulty}
    <p><span class="label">OSM difficulty</span> <span>{trail.difficulty}</span></p>
  {/if}
  {#if scramble}
    <p class="approx" data-testid="scramble-warning">
      OpenStreetMap grades this as a scramble, and nothing is written about it here. The line shows where it goes,
      not how hard the moves are or whether a rope is needed. Go with someone who knows it.
    </p>
  {/if}
  {#if trail.legs.length}
    <ol class="legs">
      {#each trail.legs as leg}
        <li>
          <span>{leg.from ?? '…'} → {leg.to ?? '…'}</span>
          {#if leg.approximate}<span class="approx">(approximate)</span>{/if}
          {#if leg.note}<p class="note">{leg.note}</p>{/if}
        </li>
      {/each}
    </ol>
  {/if}
  {#if trail.sourceText}<p class="src">Sources: {trail.sourceText}</p>{/if}
  {#each trail.notes as note}
    <p class="prose">{note.text}</p>
    <p class="src">
      From
      {#each note.sources as s, i}{#if i > 0}{', '}{/if}<a href={s.url} target="_blank" rel="noopener">{s.title}</a>{/each}
    </p>
  {/each}
  {#if trail.links.length}
    <p class="links">
      {#each trail.links as l, i}{#if i > 0}{' · '}{/if}<a href={l.url} target="_blank" rel="noopener">{l.title}</a>{/each}
    </p>
  {/if}
</div>

<style>
  .trail { max-width: 68ch; }
  .trail p { margin: 0.4rem 0; }
  .label { font-size: var(--ks-text-xs); opacity: 0.7; margin-right: 0.35rem; }
  .legs { margin: 0.4rem 0; padding-left: 1.25rem; }
  .legs li { margin: 0.25rem 0; }
  .note { font-size: var(--ks-text-md); opacity: 0.85; }
  .src, .links { font-size: var(--ks-text-sm); opacity: 0.8; }
  .prose { line-height: 1.45; }
  /* The same caveat colour as ProvenanceNote's approximate position. */
  .approx { color: var(--ks-caveat); }
</style>
