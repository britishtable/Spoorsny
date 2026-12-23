<script lang="ts">
  /**
   * A trailhead's card off the map (a route's page), under whatever names it there. Navigate here
   * opens driving directions in the phone's maps app; the "Gates and fees" line goes to the map with
   * the place's card open.
   */
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { drivingUrl, trailheadCard, type TrailheadEntry } from '$lib/data/trailheads';
  import { placeRequest } from '$lib/map/place-request';
  import type { PlaceEntry } from '$lib/map/places';
  import { currentRegion, regionContaining } from '$lib/map/region';
  import CardBody from './CardBody.svelte';

  let { entry, place = null, now = new Date() }: { entry: TrailheadEntry; place?: PlaceEntry | null; now?: Date } = $props();

  let card = $derived(trailheadCard(entry, place, now));
  // The card's "Gates and fees: see …" line, as a button where the map can show that place.
  let link = $derived(card.summary && place?.centre ? { place, centre: place.centre, text: card.summary.replace(/\.$/, '') } : null);

  /** As a pick in the search: the place's region up, the place asked for, then the map. */
  function showPlace({ place, centre: [lon, lat] }: NonNullable<typeof link>): void {
    const region = regionContaining(lon, lat) ?? $currentRegion;
    currentRegion.set(region);
    placeRequest.set({ name: place.name, kind: place.kind, lon, lat, regionId: region.id, park: place });
    void goto(`${base}/`);
  }
</script>

{#if link}
  <button type="button" class="place" onclick={() => showPlace(link)}>{link.text}</button>
{/if}
<CardBody card={link ? { ...card, summary: undefined } : card} />
<a class="go ks-btn-primary" href={drivingUrl(entry.lat, entry.lon)} target="_blank" rel="noopener">Navigate here</a>

<style>
  .place {
    min-height: 44px; padding: 0; border: 0; background: none; color: inherit; text-align: left;
    font: inherit; font-size: var(--ks-text-sm); text-decoration: underline; cursor: pointer;
  }
  .go {
    display: inline-flex; align-items: center; min-height: 44px; margin-top: 0.75rem; padding: 0 0.95rem;
    border-radius: 999px; text-decoration: none; font-size: var(--ks-text-sm); font-weight: 600;
  }
</style>
