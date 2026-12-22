<script lang="ts">
  /**
   * The guide's quality stars ("***" in its text), drawn as stars and read aloud as words. They
   * rate how good a route is, not how hard: `quality` says so where there is room.
   */
  let { stars, quality = false }: { stars: string; quality?: boolean } = $props();
  const WORDS = ['one', 'two', 'three', 'four', 'five'];
  let n = $derived(stars.length);
  let spoken = $derived(`${WORDS[n - 1] ?? n} ${n === 1 ? 'star' : 'stars'}${quality ? ' for quality' : ''}`);
</script>

<span class="stars" aria-hidden="true" title="{n} of 5 for quality">{'★'.repeat(n)}</span><span class="vh">, {spoken}</span>{#if quality}<span class="quality" aria-hidden="true">{' '}quality</span>{/if}

<style>
  .stars { letter-spacing: -0.04em; white-space: nowrap; }
  .quality { font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
  .vh {
    position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden;
    clip-path: inset(50%); white-space: nowrap;
  }
</style>
