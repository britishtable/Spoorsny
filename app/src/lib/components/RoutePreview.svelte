<script lang="ts">
  import { base } from '$app/paths';
  import { humanizeArea } from '../data/areas';
  import { routeSlug } from '../data/ids';
  import type { RouteContent } from '../data/types';
  import StatsStrip from './StatsStrip.svelte';
  import ProvenanceNote from './ProvenanceNote.svelte';
  import MentionedPaths from './MentionedPaths.svelte';
  import { routeSummary } from '../data/summary';
  import TrailFacts from './TrailFacts.svelte';
  import MultiDayHike from './MultiDayHike.svelte';
  import type { Landmark } from '../map/landmarks';
  import { chooseDay, closeHike, openHike, showHike } from '../map/multi-day-state';

  // `onplace`: a night's place chosen in a multi-day hike, to open its card on the map.
  let { routeId, onclose, onplace }: { routeId: string; onclose?: () => void; onplace?: (place: Landmark) => void } = $props();

  // Three states, all of them rendered. A failed fetch has to say so: an empty
  // panel is indistinguishable from a route with nothing in it.
  type View =
    | { status: 'loading' }
    | { status: 'loaded'; route: RouteContent }
    | { status: 'failed' };

  let view = $state<View>({ status: 'loading' });
  const summary = (r: RouteContent) => routeSummary(r.sections);

  $effect(() => {
    const id = routeId;
    view = { status: 'loading' };

    // The request in flight is the one for `id`; the cleanup below runs when
    // routeId changes or the panel unmounts, and marks this one abandoned. Two
    // selections in quick succession therefore cannot race -- a slow response
    // for the route the user has already navigated away from is dropped rather
    // than overwriting the one they are looking at now.
    let abandoned = false;

    void (async () => {
      try {
        const res = await fetch(`${base}/data/routes/${id}.json`);
        // A missing route resolves with ok:false rather than rejecting, so this
        // has to be checked explicitly or the 404 body gets parsed as route JSON.
        if (!res.ok) throw new Error(`HTTP ${res.status} for route ${id}`);
        const route = (await res.json()) as RouteContent;
        if (abandoned) return;
        view = { status: 'loaded', route };
        // A multi-day hike is drawn day by day on the map while it is open here.
        if (route.multiDay) showHike(id, route.multiDay);
      } catch {
        if (!abandoned) view = { status: 'failed' };
      }
    })();

    return () => {
      abandoned = true;
      closeHike(id);
    };
  });
</script>

<section class="preview" aria-label="Route preview">
  <header>
    <h2>{view.status === 'loaded' ? view.route.title : 'Route'}</h2>
    <button type="button" aria-label="Close preview" onclick={() => onclose?.()}>
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
    </button>
  </header>

  {#if view.status === 'loading'}
    <p class="muted" data-testid="preview-loading">Loading…</p>
  {:else if view.status === 'failed'}
    <p class="failed" data-testid="preview-error">
      Could not load this route. It may not have been published yet.
    </p>
  {:else}
    {@const r = view.route}
    <div class="body" data-testid="preview-body">
      <p class="crumb">{r.area.map(humanizeArea).join(' / ')}</p>
      <StatsStrip route={r} compact />
      <!-- Wrapped for separation: StatsStrip's values and the note both carry
           zero margin, so unwrapped the note butts straight onto the last
           figure and reads as part of that field rather than as a statement
           about the position. Found by looking at it, not by a test. -->
      <div class="provenance"><ProvenanceNote route={r} /></div>

      {#if r.multiDay}
        <MultiDayHike hike={r.multiDay} routeId={r.id} chosen={$openHike?.routeId === r.id ? $openHike.day : null} onday={chooseDay} {onplace} />
      {/if}
      <MentionedPaths names={r.mentionedPaths} />
      <!-- What the route is, in a few lines. The whole write-up is the route page's: printed
           here it buried the way on to that page under several screens of text. -->
      {#if summary(r)}
        <p class="prose">{summary(r)}</p>
      {:else if r.trail}
        <!-- A trail from the path network has no write-up: its facts are all there is to say. -->
        <TrailFacts trail={r.trail} source={r.source} />
      {/if}
    </div>
    <!-- Outside the scrolling body, so the way on is always in reach. -->
    <div class="on"><a class="ks-btn ks-btn-primary ks-btn-wide" href="{base}/route/{routeSlug(r)}">Open full route</a></div>
  {/if}
</section>

<style>
  /* min-height:0 so the body can scroll inside a flex parent (the sidebar on
     desktop, the bottom sheet on mobile) rather than pushing it open. */
  .preview { display: flex; flex-direction: column; min-height: 0; height: 100%; }
  header { display: flex; align-items: flex-start; gap: 0.5rem; padding: 0.25rem 0 0.25rem var(--ks-inset, 0.5rem); }
  h2 { flex: 1; margin: 0; padding-top: 0.45rem; font-size: 1.2rem; line-height: 1.25; }
  /* A round button the size of the landmark card's, not a bare glyph: 40 px to hit. */
  header button {
    flex: none; display: grid; place-items: center; width: 40px; height: 40px;
    border: none; border-radius: 50%; background: color-mix(in srgb, currentColor 8%, transparent);
    color: inherit; cursor: pointer;
  }
  header button:hover, header button:active { background: color-mix(in srgb, currentColor 16%, transparent); }
  @media (pointer: coarse) { header button { width: 44px; height: 44px; } }
  /* In the phone's sheet the bar above is the title: the heading stays for a screen reader,
     unseen, and the close button sits over the bar's right end (the sheet is its positioned
     ancestor, so nothing between here and there may be positioned). */
  @media (max-width: 48rem) {
    :global(aside.sheet) header { padding: 0; }
    :global(aside.sheet) h2 { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
    :global(aside.sheet) header button { position: absolute; top: 8px; right: 0.75rem; z-index: 1; width: 44px; height: 44px; }
  }
  .body { flex: 0 1 auto; min-height: 0; overflow-y: auto; padding: 0 var(--ks-inset, 0.5rem) 0.75rem; }
  .crumb { margin: 0 0 0.75rem; font-size: 0.85em; opacity: 0.7; }
  .provenance { margin: 0.75rem 0; }
  /* Four lines of it: enough to know the route, short enough to leave the map in view. */
  .prose { margin: 0.75rem 0 0; line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 4; line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
  .muted { padding: 0 0.5rem; color: var(--ks-page-muted); }
  .failed { padding: 0 0.5rem; color: var(--ks-error); }
  .on { flex: none; padding: 0.6rem var(--ks-inset, 0.5rem) 0.75rem; border-top: 1px solid var(--ks-page-line); }
</style>
