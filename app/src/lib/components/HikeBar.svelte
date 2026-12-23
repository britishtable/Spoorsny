<script lang="ts">
  /** Hiking mode's bottom bar: the four things a walker may need. */
  import { onMount } from 'svelte';

  let { onfinish, onmark, onwholemap, onemergency, peeking, onback }: {
    onfinish: () => void;
    onmark: () => void;
    onwholemap: () => void;
    onemergency: () => void;
    /** The whole map is being shown for a moment. */
    peeking: boolean;
    onback: () => void;
  } = $props();

  let bar = $state<HTMLElement>();

  // Its height, for the notice above it: it grows when large text wraps the labels.
  onMount(() => {
    if (!bar || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const watch = new ResizeObserver(() => root.style.setProperty('--ks-hike-bar-h', `${bar!.offsetHeight}px`));
    watch.observe(bar);
    return () => {
      watch.disconnect();
      root.style.removeProperty('--ks-hike-bar-h');
    };
  });
</script>

<nav class="bar" aria-label="Hike" bind:this={bar}>
  <button type="button" class="finish" onclick={onfinish}>Finish</button>
  <button type="button" onclick={onmark}>Mark this spot</button>
  <button type="button" onclick={peeking ? onback : onwholemap}>{peeking ? 'Back to hike' : 'Whole map'}</button>
  <button type="button" class="sos" onclick={onemergency}>Emergency</button>
</nav>

<style>
  .bar {
    position: absolute; left: 8px; right: 8px; bottom: 8px; z-index: 3;
    max-width: 30rem; margin: 0 auto; padding: 6px; display: flex; gap: 6px;
    border-radius: var(--ks-radius-card); background: var(--ks-surface); box-shadow: var(--ks-shadow-pop);
  }
  button {
    flex: 1 1 0; min-width: 0; min-height: 52px; padding: 4px; border: 0; border-radius: var(--ks-radius-row);
    background: var(--ks-chip); color: var(--ks-ink); font-size: var(--ks-text-md); font-weight: 600;
    line-height: 1.15; overflow-wrap: anywhere;
  }
  button:active { background: var(--ks-chip-strong); }
  .finish { background: var(--ks-accent-fill); color: #fff; }
  .finish:active { background: var(--ks-accent-fill-strong); }
  .sos { background: var(--ks-danger-fill); color: #fff; }
  .sos:active { background: var(--ks-danger-ink); }
</style>
