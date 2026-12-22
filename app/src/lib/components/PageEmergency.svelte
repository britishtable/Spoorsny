<script lang="ts">
  /**
   * The Emergency sheet on the pages off the map (a route, My tracks, settings): the map has its
   * own. Opened from the pages' bar or the hike banner, it turns on the position itself and reads
   * the ways out and shelters of the region the hiker is in.
   */
  import { onDestroy } from 'svelte';
  import { base } from '$app/paths';
  import EmergencySheet from './EmergencySheet.svelte';
  import { emergencyOpen } from '$lib/map/emergency';
  import { currentRegion, regionContaining } from '$lib/map/region';
  import { livePosition, startLive, stopLive } from '$lib/position/live';

  type Place = { name: string; lon: number; lat: number; note?: string };

  let token: symbol | null = null;
  $effect(() => {
    if ($emergencyOpen && !token) token = startLive();
    else if (!$emergencyOpen && token) { stopLive(token); token = null; }
  });
  onDestroy(() => { if (token) stopLive(token); });

  let fix = $derived($livePosition.fix);
  let regionId = $derived((fix ? regionContaining(fix.lon, fix.lat)?.id : undefined) ?? $currentRegion.id);

  let places = $state.raw<{ id: string; exits: Place[]; shelters: Place[] }>({ id: '', exits: [], shelters: [] });
  $effect(() => {
    if (!$emergencyOpen) return;
    const id = regionId;
    if (places.id === id) return;
    let gone = false;
    void (async () => {
      try {
        const res = await fetch(`${base}/data/exits-${id}.json`);
        const body = res.ok ? await res.json() : null;
        if (!gone) places = { id, exits: body?.exits ?? [], shelters: body?.shelters ?? [] };
      } catch {
        if (!gone) places = { id, exits: [], shelters: [] };
      }
    })();
    return () => { gone = true; };
  });
</script>

{#if $emergencyOpen}
  <div class="layer">
    <EmergencySheet {fix} {regionId}
      shelters={places.id === regionId ? places.shelters : []}
      exits={places.id === regionId ? places.exits : []} />
  </div>
{/if}

<style>
  /* The sheet's scrim fills its container: here, the whole window above the page. */
  .layer { position: fixed; inset: 0; z-index: 50; }
</style>
