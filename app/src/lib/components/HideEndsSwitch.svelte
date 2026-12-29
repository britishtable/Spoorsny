<script lang="ts">
  /** Whether other people's line of a hike leaves off where it starts and ends. Off unless the hiker turns it on. */
  import { onMount } from 'svelte';
  import type { Hike } from '$lib/data/types';
  import { endsOf, othersHideNow, type Ends } from '$lib/hike/ends-nearby';
  import { trackOf } from '$lib/hike/summary-view';
  import { endsWords } from '$lib/tracks/hide-ends';
  import { loadTracks, trackRecords } from '$lib/tracks/store';
  let { checked = $bindable(), hike, ends }: {
    checked: boolean;
    /** Null for a hike not saved yet. */
    hike: Hike | null | undefined;
    /** Where its line starts and ends, when that is not yet the hike's own track. */
    ends?: Ends | null;
  } = $props();
  const uid = $props.id();
  let place = $derived(ends ?? (hike ? endsOf(trackOf(hike, $trackRecords)) : null));
  // Not read, the other hikes' tracks are not known, and it says that.
  onMount(() => void loadTracks().catch(() => {}));
</script>

<div class="hide-ends">
  <label><span>Hide where it starts and ends</span><input type="checkbox" role="switch" class="ks-switch" aria-describedby={uid} bind:checked /></label>
  <p id={uid}>{endsWords(checked, $othersHideNow(place, hike?.id ?? null))}</p>
</div>

<style>
  .hide-ends { display: grid; justify-self: stretch; }
  label { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; font-weight: 600; }
  p { margin: 0; line-height: 1.4; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
</style>
