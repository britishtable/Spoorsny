<script lang="ts">
  /** Why a hike was not deleted, or not shared, as the hiker asked on this phone; until they have read it. */
  import type { Hike } from '$lib/data/types';
  import { notTakenWords, readNotTaken } from '$lib/journal/store';

  let { hike, href, name }: {
    hike: Hike;
    /** In a list of several: which hike it is, and where it is. */
    href?: string; name?: string;
  } = $props();

  let words = $derived(notTakenWords(hike));
</script>

{#if words}
  <div class="not-taken" role="status">
    <p>{#if name}<a {href}>{name}</a>{': '}{/if}{words}</p>
    <button type="button" class="ks-btn ks-btn-small" onclick={() => void readNotTaken(hike.id).catch(() => {})}>OK</button>
  </div>
{/if}

<style>
  .not-taken { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; margin: 0.6rem 0; }
  p { margin: 0; line-height: 1.4; }
  button { flex: none; }
</style>
