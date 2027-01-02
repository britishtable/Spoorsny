<script lang="ts">
  /**
   * Over the map, in the app: there is no signal and this region's map was never downloaded.
   * The country map is in the app, so there is still a map behind this; only the region's
   * detail is missing. A map that is on the phone and paused is not there to be downloaded.
   */
  import { base } from '$app/paths';
  let { regionName, paused = false, why = null }: {
    regionName: string;
    /** On the phone, and not in use. */
    paused?: boolean;
    /** The one line that says so; null in hiking mode, which says nothing of Premium. */
    why?: string | null;
  } = $props();
</script>

<div class="notice" role="status">
  {#if paused}
    <p>The detailed map of {regionName} needs signal.</p>
    {#if why}<p class="more">{why}</p>{/if}
    <p class="more">Routes and write-ups still work.</p>
  {:else}
    <p>The detailed map of {regionName} needs signal, or a download in Settings.</p>
    <p class="more">Routes and write-ups still work. With signal, you can download this map in <a href="{base}/settings">Downloaded maps</a>.</p>
  {/if}
</div>

<style>
  .notice {
    position: absolute; left: 50%; top: 40%; transform: translate(-50%, -50%);
    width: min(20rem, calc(100% - 2rem)); box-sizing: border-box; z-index: 2;
    background: var(--ks-surface, #fafaf7); color: var(--ks-ink, #1b2420);
    border-radius: var(--ks-radius-card, 0.75rem); box-shadow: var(--ks-shadow-pop, 0 4px 18px rgb(0 0 0 / 0.25));
    padding: 0.9rem 1rem; text-align: center;
  }
  p { margin: 0; font-size: var(--ks-text-md); font-weight: 600; line-height: 1.35; }
  .more { margin-top: 0.4rem; font-size: var(--ks-text-sm); font-weight: 400; color: var(--ks-muted, #5d6862); }
  a { color: var(--ks-link); display: inline-block; padding: 0.5rem 0; }
</style>
