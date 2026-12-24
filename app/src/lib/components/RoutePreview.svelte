<script lang="ts">
  import { base } from '$app/paths';
  import { humanizeArea } from '../data/areas';
  import { routeSlug } from '../data/ids';
  import type { RouteContent } from '../data/types';
  import CardBody from './CardBody.svelte';
  import { noticeChips, routeChips, splitSummary } from '../map/card-shape';
  import { noticeState } from '../data/notices';
  import ProvenanceNote from './ProvenanceNote.svelte';
  import MentionedPaths from './MentionedPaths.svelte';
  import { routeSummary } from '../data/summary';
  import TrailFacts from './TrailFacts.svelte';
  import MultiDayHike from './MultiDayHike.svelte';
  import MapSummary from './MapSummary.svelte';
  import Conditions from './Conditions.svelte';
  import { assemble, planSegments, resolvePlan } from '../data/plan';
  import { routeTop } from '../hike/readiness';
  import { loadRouteLines } from '../map/route-lines-data';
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
  // The highest point of the line the route page opens on, so the two share one saved forecast.
  let top = $state.raw<ReturnType<typeof routeTop>>(null);
  async function topOf(route: RouteContent) {
    const segments = planSegments(await loadRouteLines(), route.id, route.segments);
    const plan = resolvePlan(segments, {});
    return routeTop(assemble(plan.chosen, plan.choice.reversed));
  }

  // What the route is, in a few lines, and its figures. The whole write-up is the route page's:
  // printed here it buried the way on to that page under several screens of text.
  // A multi-day hike's figures are its days' (MultiDayHike), so its line's are not said.
  // A closure published on the site (notices.json) comes first, as a warning.
  const card = (r: RouteContent) => ({
    title: r.title,
    summary: splitSummary(routeSummary(r.sections) ?? '').summary,
    chips: [...noticeChips($noticeState.file.notices, r.id), ...routeChips(r, r.multiDay ? null : r.lineStats)]
  });

  $effect(() => {
    const id = routeId;
    view = { status: 'loading' };
    top = null;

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
        // No lines, no line about conditions: the preview stands without it.
        if (route.hasLine) void topOf(route).then((t) => { if (!abandoned) top = t; }, () => {});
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
      <CardBody card={card(r)} short />
      <!-- With nothing written, what the map's data says stands as the summary. -->
      {#if !routeSummary(r.sections) && r.mapSummary}<MapSummary summary={r.mapSummary} />{/if}
      <!-- Wrapped for separation, so the note reads as a statement about the position and not as
           part of the last figure. -->
      <div class="provenance"><ProvenanceNote route={r} /></div>
      {#if top}
        <div class="conditions-line"><Conditions lat={top.lat} lon={top.lon} topM={top.altM} exposure={r.exposure} short /></div>
      {/if}

      {#if r.multiDay}
        <MultiDayHike hike={r.multiDay} routeId={r.id} chosen={$openHike?.routeId === r.id ? $openHike.day : null} onday={chooseDay} {onplace} />
      {/if}
      <MentionedPaths names={r.mentionedPaths} />
      {#if !routeSummary(r.sections) && r.trail}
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
  h2 { flex: 1; margin: 0; padding-top: 0.45rem; font-size: var(--ks-text-lg); line-height: 1.25; }
  /* A round button the size of the landmark card's, not a bare glyph: 44 px to hit. */
  header button {
    flex: none; display: grid; place-items: center; width: 44px; height: 44px;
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
  .crumb { margin: 0; font-size: var(--ks-text-sm); opacity: 0.7; }
  .provenance { margin: 0.75rem 0; }
  .conditions-line { margin: 0.75rem 0; }
  .muted { padding: 0 0.5rem; color: var(--ks-page-muted); }
  .failed { padding: 0 0.5rem; color: var(--ks-error); }
  .on { flex: none; padding: 0.6rem var(--ks-inset, 0.5rem) 0.75rem; border-top: 1px solid var(--ks-page-line); }
</style>
