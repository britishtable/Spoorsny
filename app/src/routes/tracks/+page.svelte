<script lang="ts">
  /**
   * The old address of saved lines, kept for links and bookmarks: on to the hike a line is of (?id=), or to
   * Routes to follow. Decided once the device is read, as until then nothing is known of a line.
   */
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { journalLoaded } from '$lib/journal/store';
  import { pageOfLine } from '$lib/library/pages';
  import { moveState } from '$lib/library/move-stores';
  import { loadTracks } from '$lib/tracks/store';

  let read = $state(false);
  onMount(() => void loadTracks().catch(() => {}).finally(() => (read = true)));

  // Where the hikes could not be given their lines, Routes to follow says so.
  let ready = $derived(($journalLoaded && read) || $moveState === 'failed');
  $effect(() => {
    if (!ready) return;
    const id = new URLSearchParams(location.search).get('id');
    // In place of this address, or Back would come here and be sent on again.
    void goto((id && pageOfLine(base, id)) || `${base}/routes`, { replaceState: true });
  });
</script>

<svelte:head><title>Routes to follow · Spoorsny</title></svelte:head>

<div class="ks-page"><p class="ks-muted" role="status">Loading…</p></div>
