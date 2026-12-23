<script lang="ts">
  /**
   * What to know before leaving for a route: the conditions at its highest point, then where it
   * starts. Nothing at all where the route has neither a line with heights nor a trailhead.
   */
  import { base } from '$app/paths';
  import type { Exposure } from '$lib/conditions/words';
  import { trailheadPlace, type TrailheadEntry } from '$lib/data/trailheads';
  import { routeTop } from '$lib/hike/readiness';
  import type { PlaceEntry } from '$lib/map/places';
  import type { Point3 } from '$lib/map/profile';
  import { REGIONS, regionContaining } from '$lib/map/region';
  import Conditions from './Conditions.svelte';
  import Trailhead from './Trailhead.svelte';

  let { ids = [], coords = null, line, exposure }: {
    /** The route's trailheads. */
    ids?: string[];
    coords?: { lat: number; lon: number } | null;
    line: Point3[];
    exposure?: Exposure;
  } = $props();

  let top = $derived(routeTop(line));
  let starts = $state.raw<{ entry: TrailheadEntry; place: PlaceEntry | null }[]>([]);

  async function read<T>(name: string, key: 'trailheads' | 'places'): Promise<T[]> {
    try {
      const res = await fetch(`${base}/data/${name}.json`);
      return res.ok ? ((await res.json())[key] ?? []) : [];
    } catch {
      return [];
    }
  }

  /** From the region the route is in first; the others only for an id not found there. */
  async function load(wanted: string[], near: string | undefined) {
    const found: typeof starts = [];
    for (const region of [...REGIONS].sort((a, b) => Number(b.id === near) - Number(a.id === near))) {
      if (found.length === wanted.length) break;
      const here = (await read<TrailheadEntry>(`trailheads-${region.id}`, 'trailheads')).filter((t) => wanted.includes(t.id));
      const places = here.some((t) => t.placeId) ? await read<PlaceEntry>(`places-${region.id}`, 'places') : [];
      found.push(...here.map((entry) => ({ entry, place: trailheadPlace(entry, places) })));
    }
    return found;
  }

  $effect(() => {
    const wanted = ids;
    starts = [];
    if (!wanted.length) return;
    let abandoned = false;
    void load(wanted, coords ? regionContaining(coords.lon, coords.lat)?.id : undefined).then((found) => {
      if (!abandoned) starts = found;
    });
    return () => {
      abandoned = true;
    };
  });
</script>

{#if top || starts.length}
  <section class="before" aria-labelledby="before-you-go">
    <h2 id="before-you-go">Before you go</h2>
    {#if top}<Conditions lat={top.lat} lon={top.lon} topM={top.altM} {exposure} />{/if}
    {#each starts as { entry, place } (entry.id)}
      <details>
        <summary>{entry.name}</summary>
        <Trailhead {entry} {place} />
      </details>
    {/each}
  </section>
{/if}

<style>
  .before { max-width: 68ch; margin-top: 1.25rem; }
  h2 { margin: 0 0 0.4rem; font-size: var(--ks-text-lg); line-height: 1.25; }
  details { margin-top: 0.6rem; border-top: 1px solid var(--ks-page-line); }
  summary { display: flex; align-items: center; gap: 0.5rem; min-height: 44px; font-size: var(--ks-text-md); font-weight: 600; }
  summary::-webkit-details-marker { display: none; }
  summary::after { content: '▾'; margin-left: auto; color: var(--ks-page-muted); }
  details[open] > summary::after { content: '▴'; }
</style>
