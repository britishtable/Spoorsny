<script lang="ts">
  /** The one notice of hiking mode: something close ahead, or just gone by. It sits above the bar. */
  import type { AheadItem } from '$lib/hike/ahead';
  import { dismissNotice, hikeSession } from '$lib/hike/session.svelte';

  let { onread }: { onread: (item: AheadItem) => void } = $props();

  let notice = $derived($hikeSession?.notice ?? null);

  // A passed notice has its time; no new fix need arrive to end it.
  let expired = $state.raw<object | null>(null);
  $effect(() => {
    const n = notice;
    if (n?.kind !== 'passed') return;
    const left = n.until - Date.now();
    if (left <= 0) {
      expired = n;
      return;
    }
    const timer = setTimeout(() => (expired = n), left);
    return () => clearTimeout(timer);
  });
  let shown = $derived(
    notice && !(notice.kind === 'passed' && (notice === expired || Date.now() >= notice.until)) ? notice : null
  );
</script>

{#if shown}
  <div class="notice" data-testid="hike-notice">
    {#if shown.kind === 'passed'}
      <span>Passed {shown.item.name}</span>
      <button type="button" onclick={() => onread(shown.item)}>Read about it</button>
    {:else}
      <span>{shown.text}</span>
    {/if}
    <button type="button" class="dismiss" aria-label="Dismiss" onclick={dismissNotice}>×</button>
  </div>
{/if}

<style>
  .notice {
    position: absolute; left: 8px; right: 8px; bottom: calc(8px + var(--ks-hike-bar-h, 64px) + 8px); z-index: 3;
    max-width: 30rem; margin: 0 auto; padding: 0.6rem 0.8rem;
    display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem;
    border-radius: var(--ks-radius-card); background: var(--ks-surface); color: var(--ks-ink);
    box-shadow: var(--ks-shadow-pop); border-left: 6px solid var(--ks-mark);
    font-size: var(--ks-text-strip); font-weight: 650; line-height: 1.25;
  }
  button {
    min-height: 44px; padding: 0 1rem; border: 0; border-radius: 999px;
    background: var(--ks-accent-fill); color: #fff; font-size: var(--ks-text-md); font-weight: 600;
  }
  span { flex: 1 1 10rem; }
  .dismiss { flex: none; width: 44px; margin-left: auto; padding: 0; background: var(--ks-chip); color: var(--ks-ink); font-size: var(--ks-text-lg); }
</style>
