<script lang="ts">
  /**
   * Why a hike was not deleted, or not shared, as the hiker asked on this phone; until they have read it. Or why its line
   * was not sent: for as long as it is held back, with the way to share it.
   */
  import type { Hike } from '$lib/data/types';
  import { notTakenWords, readNotTaken, updateHike, visibilityOf } from '$lib/journal/store';

  let { hike, href, name }: {
    hike: Hike;
    /** In a list of several: which hike it is, and where it is. */
    href?: string; name?: string;
  } = $props();

  let words = $derived(notTakenWords(hike));
  let busy = $state(false);
  let failed = $state(false);

  /** Shared again with those it is shared with already, by someone who has its line before them: the line goes with it. */
  async function shareLine() {
    if (busy) return;
    busy = true;
    failed = false;
    try {
      await updateHike(hike.id, { visibility: visibilityOf(hike) });
    } catch {
      failed = true;
    } finally {
      busy = false;
    }
  }
</script>

{#if words}
  <div class="not-taken" role="status">
    <p>{#if name}<a {href}>{name}</a>{': '}{/if}{words}</p>
    {#if hike.notTaken === 'line'}
      <button type="button" class="ks-btn ks-btn-small" disabled={busy} onclick={shareLine}>Share its line</button>
    {:else}
      <button type="button" class="ks-btn ks-btn-small" onclick={() => void readNotTaken(hike.id).catch(() => {})}>OK</button>
    {/if}
  </div>
  {#if failed}<p class="error" role="alert">Couldn't share its line. Try again.</p>{/if}
{/if}

<style>
  .not-taken { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; margin: 0.6rem 0; }
  p { margin: 0; line-height: 1.4; }
  button { flex: none; }
  .error { color: var(--ks-error); }
</style>
