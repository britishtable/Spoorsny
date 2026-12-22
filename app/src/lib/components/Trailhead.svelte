<script lang="ts">
  /**
   * A trailhead's card off the map (a route's page), under whatever names it there. Navigate here
   * opens driving directions in the phone's maps app.
   */
  import { drivingUrl, trailheadCard, type TrailheadEntry } from '$lib/data/trailheads';
  import type { PlaceEntry } from '$lib/map/places';
  import CardBody from './CardBody.svelte';

  let { entry, place = null, now = new Date() }: { entry: TrailheadEntry; place?: PlaceEntry | null; now?: Date } = $props();

  let card = $derived(trailheadCard(entry, place, now));
</script>

<CardBody {card} />
<a class="go ks-btn-primary" href={drivingUrl(entry.lat, entry.lon)} target="_blank" rel="noopener">Navigate here</a>

<style>
  .go {
    display: inline-flex; align-items: center; min-height: 44px; margin-top: 0.75rem; padding: 0 0.95rem;
    border-radius: 999px; text-decoration: none; font-size: var(--ks-text-sm); font-weight: 600;
  }
</style>
