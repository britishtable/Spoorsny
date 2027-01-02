<script lang="ts">
  /**
   * Why a hike was not deleted, or not shared, as the hiker asked on this phone; until they have read it. Or why its line
   * was not sent: for as long as it is held back, with the way to share it.
   */
  import type { Hike } from '$lib/data/types';
  import { isLocked, notTakenWords, readNotTaken, shareHeldLine, viewer } from '$lib/journal/store';

  let { hike, href, name }: {
    hike: Hike;
    /** In a list of several: which hike it is, and where it is. */
    href?: string; name?: string;
  } = $props();

  let words = $derived(notTakenWords(hike));
  /** Signed out of the hike's account nothing of it can be changed from here: it is said, with no button. */
  let locked = $derived(isLocked(hike, $viewer));
  let busy = $state(false);
  let failed = $state(false);

  /** Shared again with those it is shared with already, by someone who has its line before them: the line goes with it. */
  async function shareLine() {
    if (busy) return;
    busy = true;
    failed = false;
    try {
      await shareHeldLine(hike.id);
    } catch {
      failed = true;
    } finally {
      busy = false;
    }
  }
</script>

<!-- Here before it says anything, so that it is read out when it does, and once. -->
<div class="not-taken" class:said={words !== undefined} role="status">
  {#if words}
    <p>{#if name}<a {href}>{name}</a>{': '}{/if}{words}</p>
    {#if hike.notTaken !== 'line'}
      <button type="button" class="ks-btn ks-btn-small" onclick={() => void readNotTaken(hike.id).catch(() => {})}>OK</button>
    {:else if !locked}
      <button type="button" class="ks-btn ks-btn-small" disabled={busy} onclick={shareLine}>Share its line</button>
    {/if}
  {/if}
</div>
{#if words && failed}<p class="error" role="alert">Couldn't share its line. Try again.</p>{/if}

<style>
  /* With nothing to say it takes no room, wherever it is put, and is still there to be heard when it has. */
  .not-taken:not(.said) { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  /* The sentence, and its button beside it or, on a narrow phone, under it. */
  .said { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem 0.75rem; margin: 0.6rem 0; }
  p { margin: 0; line-height: 1.4; flex: 1 1 14rem; min-width: 0; }
  /* In a line of text: as tall as a finger needs, without moving the line. */
  a { display: inline-block; min-height: 44px; line-height: 44px; margin: -12px 0; vertical-align: middle; }
  button { flex: none; }
  .error { color: var(--ks-error); }
</style>
