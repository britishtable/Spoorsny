<script lang="ts">
  import { base } from '$app/paths';
  import { activeHike, ownTitle } from '../journal/store';
</script>

{#if $activeHike}
  <div class="banner" role="status">
    {#if $activeHike.routeId === null}
      <span>Hike in progress: {ownTitle($activeHike)}</span>
    {:else}
      <span>Hike in progress</span>
      <a href="{base}/route/{$activeHike.routeId}">Open</a>
    {/if}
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
  a:focus-visible { outline: 3px solid #fff; outline-offset: -3px; }
</style>
