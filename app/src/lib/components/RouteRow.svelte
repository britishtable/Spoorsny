<script lang="ts">
  import { base } from '$app/paths';
  import type { RouteIndexEntry } from '../data/types';
  import { summariseGrade } from '../data/grade';
  import { closureLabel } from '../data/multi-day';
  import { routeClosure } from '../data/notices';
  import { selection, setHovered, setSelected } from '../map/selection';
  // `lead: 'grade'` puts the grade first, in a fixed-width cell, for a list sorted by grade.
  // `detail` is a second line under the title: what the list it sits in is about (a hike's days).
  let { route, done, lead, detail }: { route: RouteIndexEntry; done: boolean; lead?: 'grade'; detail?: string } = $props();
  // A hike or route under a closure notice says so on its row in every list, as a warning under the title:
  // a closed or restricted trail must never look open, whichever list it is met in.
  let caveat = $derived(route.multiDay?.closure ? closureLabel(route.multiDay.closure) : routeClosure(route));
  let leading = $derived(summariseGrade(route.grade));
  // Read aloud as words: "3 ***" is "3, three stars", not three asterisks.
  const STAR_WORDS = ['one', 'two', 'three', 'four', 'five'];
  let starsSpoken = $derived.by(() => {
    const n = leading.stars?.length ?? 0;
    return n === 0 ? '' : `${STAR_WORDS[n - 1] ?? n} ${n === 1 ? 'star' : 'stars'}`;
  });
  // Hover and selection mean different things and look different: hover is a
  // transient "you are pointing at this", selection is a persistent "this is the
  // current route". Only the selection is aria-current — that attribute marks a
  // single current item, so hover must not claim it.
  let hovered = $derived($selection.hoveredId === route.id);
  let selected = $derived($selection.selectedId === route.id);

  // A plain click selects the route, which opens the preview panel in place --
  // navigating to the full page instead would replace that preview before it
  // could be read, and the map is the thing the user chose to stay on.
  //
  // The row nonetheless stays an <a href> rather than becoming a <button>, so
  // ctrl/cmd/shift/alt-click, middle-click (which fires auxclick, never this
  // handler) and "copy link address" all keep working, and the destination is
  // visible in the status bar. The preview's own link is the plain-click route
  // to the full page.
  function onclick(e: MouseEvent) {
    setSelected(route.id);
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
  }
</script>

<a
  class="row"
  class:hovered
  class:selected
  aria-current={selected ? 'true' : undefined}
  href="{base}/route/{route.id}"
  data-testid="route-link"
  onmouseenter={() => setHovered(route.id)}
  onmouseleave={() => setHovered(null)}
  onclick={onclick}
>
  {#if lead === 'grade'}
    <span class="lead" data-testid="row-grade">{leading.level ?? ''}{#if leading.stars}{' '}<span aria-hidden="true">{leading.stars}</span><span class="visually-hidden">, {starsSpoken}</span>{/if}</span>
  {/if}
  {#if detail || caveat}
    <span class="title">{route.title}{#if detail}<span class="detail">{detail}</span>{/if}{#if caveat}<span class="caveat">{caveat}</span>{/if}</span>
  {:else}
    <span class="title">{route.title}</span>
  {/if}
  <!-- The grade at the end, unless it already leads the row. -->
  {#if lead !== 'grade'}
    {#if route.grade}<span class="grade">{route.grade.split(' ')[0]}</span>
    {:else if route.difficulty}<span class="grade" title={route.difficulty}>{route.difficulty.match(/T\d/)?.[0] ?? route.difficulty}</span>{/if}
  {/if}
  <!-- Three distinct states. Approximate is not absent: the route has a
       position, it is just an area centroid good to a few kilometres. Before
       the gate came off, such a route had no coords at all and so wore the
       "no location" glyph, which is now simply the wrong claim. -->
  {#if !route.coords}
    <span class="glyph" aria-label="no location" title="No location recorded">◌</span>
  {:else if route.coordsSource === 'area-approx'}
    <span class="glyph approx" aria-label="approximate location" title="Approximate location">≈</span>
  {/if}
  {#if done}<span class="glyph" aria-label="done" title="Done">✓</span>{/if}
</a>

<style>
  .row { display: flex; gap: 0.5rem; align-items: center; padding: 0.35rem var(--ks-inset, 0.5rem);
    text-decoration: none; color: inherit; border-radius: 8px; line-height: 1.3; }
  .row:focus-visible { outline-offset: -2px; }
  .row:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
  /* Transient: follows the pointer. */
  .row.hovered { background: color-mix(in srgb, currentColor 8%, transparent); }
  .row:active { background: color-mix(in srgb, currentColor 14%, transparent); }
  /* Persistent: this is the current route, and it wins the stronger treatment. */
  .row.selected {
    background: color-mix(in srgb, currentColor 16%, transparent);
    box-shadow: inset 3px 0 0 0 currentColor;
  }
  /* A thumb-sized target wherever the pointer is a finger: an area's list is
     the way to its routes on a phone, so its rows must be easy to hit. */
  @media (pointer: coarse) { .row { min-height: 48px; } }
  .title { flex: 1; }
  .detail { display: block; font-size: 0.85em; color: var(--ks-page-muted); font-variant-numeric: tabular-nums; }
  .caveat { display: block; font-size: 0.85em; font-weight: 600; color: var(--ks-error); }
  .lead {
    position: relative; flex: none; width: 3.8rem; white-space: nowrap; font-variant-numeric: tabular-nums;
    font-size: 0.9em; font-weight: 600; color: color-mix(in srgb, currentColor 85%, transparent);
  }
  .visually-hidden {
    position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden;
    clip-path: inset(50%); white-space: nowrap;
  }
  .grade { font-variant-numeric: tabular-nums; opacity: 0.7; font-size: 0.85em; }
  .glyph { opacity: 0.75; }
  /* Matches ProvenanceNote's caveat treatment, so "approximate" looks the same
     wherever the app says it. */
  .glyph.approx { opacity: 1; color: var(--ks-caveat); }
</style>
