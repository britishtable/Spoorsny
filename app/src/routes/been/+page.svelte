<script lang="ts">
  /**
   * Places you've been: the landmarks ticked by finished hikes and by hand, counted by area. Only the
   * hiker sees it. It reads the list of places the site publishes and what this device holds, so
   * it opens with no signal once that list has been read.
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import EmptyState from '$lib/components/EmptyState.svelte';
  import { hikes, localDate } from '$lib/journal/store';
  import { placeRequest } from '$lib/map/place-request';
  import { currentRegion, regionById, REGIONS } from '$lib/map/region';
  import { loadLandmarkIndex, type IndexRow } from '$lib/visits/landmark-index';
  import { beenIds, loadVisits, visibleVisits } from '$lib/visits/store';
  import { areaLine, byArea, totalsLine } from '$lib/visits/summary';
  import { visitDate } from '$lib/visits/wording';
  import { kindLabel } from '$lib/map/landmarks';

  const NAMES = Object.fromEntries(REGIONS.map((r) => [r.id, r.label]));

  /** Undefined while loading; null when the list has never been read and can't be now. */
  let index = $state<IndexRow[] | null | undefined>(undefined);
  let ready = $state(false);

  onMount(() => {
    void loadVisits().catch(() => {}).then(() => (ready = true));
    void loadLandmarkIndex(fetch, base).then((rows) => (index = rows));
  });

  let areas = $derived(index ? byArea(index, $beenIds, NAMES) : []);
  let total = $derived(areas.reduce((n, a) => n + a.been, 0));
  let thisYear = $derived.by(() => {
    if (!index) return 0;
    const known = new Set(index.map((r) => r.id));
    const year = localDate().slice(0, 4);
    const places = new Set<string>();
    for (const v of $visibleVisits) {
      const when = visitDate(v, v.hikeId === null ? null : $hikes.get(v.hikeId));
      if (known.has(v.landmarkId) && when?.startsWith(year)) places.add(v.landmarkId);
    }
    return places.size;
  });

  /** As a pick in the search: the place's region up, the place asked for, then the map. */
  function showOnMap(id: string): void {
    const row = index?.find((r) => r.id === id);
    if (!row) return;
    currentRegion.set(regionById(row.region));
    placeRequest.set({ name: row.name, kind: row.kind, lon: row.lon, lat: row.lat, regionId: row.region });
    void goto(`${base}/`);
  }
</script>

<svelte:head><title>Places you've been · Spoorsny</title></svelte:head>

<div class="ks-page">
  <h1>Places you've been</h1>
  {#if index === undefined || !ready}
    <p class="ks-muted" role="status">Loading…</p>
  {:else if index === null}
    <EmptyState text="The list of places needs signal the first time." />
  {:else}
    {#if total === 0}
      <EmptyState text={`Nothing ticked yet. Finish a hike with a track, or open a place on the map and tap "I've been here".`}
        action={{ label: 'Open the map', href: `${base}/` }} />
    {:else}
      <p class="totals">{totalsLine(total, thisYear)}</p>
    {/if}
    <div class="areas">
      {#each areas as a (a.region)}
        <details class="ks-group">
          <summary><span class="area">{areaLine(a)}</span></summary>
          <ul>
            {#each a.landmarks as l (l.id)}
              <li class:been={l.been}>
                {#if l.been}
                  <svg viewBox="0 0 24 24" width="18" height="18" role="img" aria-label="Been here"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
                {:else}
                  <span class="gap" aria-hidden="true"></span>
                {/if}
                <button type="button" class="place" onclick={() => showOnMap(l.id)}>{l.name}</button>
                <span class="kind">{kindLabel(l.kind)}</span>
              </li>
            {/each}
          </ul>
        </details>
      {/each}
    </div>
  {/if}
</div>

<style>
  .totals { margin: 0 0 1rem; font-size: var(--ks-text-md); }
  .areas { display: grid; gap: 0.6rem; margin-top: 1rem; }
  summary { display: flex; align-items: center; gap: 0.6rem; min-height: 44px; list-style: none; cursor: pointer; font-weight: 600; }
  summary::-webkit-details-marker { display: none; }
  summary::after {
    content: ''; width: 0.45rem; height: 0.45rem; margin: 0 0.25rem 0 auto;
    border: solid var(--ks-page-muted); border-width: 0 2px 2px 0; transform: rotate(45deg);
  }
  details[open] > summary::after { transform: rotate(225deg); }
  ul { list-style: none; margin: 0; padding: 0.25rem 1rem 0.5rem; }
  li { display: flex; align-items: center; gap: 0.5rem; min-height: 44px; }
  li + li { border-top: 1px solid var(--ks-page-line); }
  li svg, .gap { flex: none; width: 18px; color: var(--ks-accent); }
  .place {
    flex: 1; min-width: 0; min-height: 44px; padding: 0.4rem 0; border: 0; background: none; color: inherit;
    font: inherit; text-align: left; cursor: pointer; overflow-wrap: anywhere;
  }
  li.been .place { font-weight: 600; }
  @media (hover: hover) { .place:hover { text-decoration: underline; text-underline-offset: 2px; } }
  .place:focus-visible { outline: 2px solid var(--ks-focus); outline-offset: 2px; }
  .kind { flex: none; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
</style>
