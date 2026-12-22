<script lang="ts">
  import { base } from '$app/paths';
  import { activeHike, ownTitle } from '../journal/store';
  import { emergencyOpen } from '../map/emergency';
</script>

{#if $activeHike}
  <div class="banner" role="status">
    {#if $activeHike.routeId === null}
      <span>Hike in progress: {ownTitle($activeHike)}</span>
    {:else}
      <span>Hike in progress</span>
      <a href="{base}/route/{$activeHike.routeId}">Open</a>
    {/if}
    <button type="button" class="sos" onclick={() => emergencyOpen.set(true)}>Emergency</button>
  </div>
{/if}

<style>
  .banner {
    display: flex; align-items: center; justify-content: space-between; gap: 1rem;
    padding: 0 1rem; min-height: 48px; background: var(--ks-accent-fill); color: #fff; font-weight: 600;
  }
  a {
    color: inherit; min-height: 48px; min-width: 48px; display: inline-flex;
    align-items: center; justify-content: center; text-decoration: underline;
  }
  a:focus-visible, .sos:focus-visible { outline: 3px solid #fff; outline-offset: -3px; }
  span { flex: 1; }
  .sos {
    min-height: 40px; padding: 0 0.9rem; border: 0; border-radius: 999px; font: inherit; font-weight: 650;
    background: #fdecea; color: #8c1d18; cursor: pointer;
  }
</style>
