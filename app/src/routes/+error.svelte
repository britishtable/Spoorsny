<script lang="ts">
  /**
   * Where a shared or old link lands when there is nothing there: said in a sentence, with the way
   * back to the map, rather than SvelteKit's bare "404 / Not Found".
   */
  import { base } from '$app/paths';
  import { page } from '$app/state';

  let missing = $derived(page.status === 404);
  let isRoute = $derived(page.url.pathname.slice(base.length).startsWith('/route/'));
  let title = $derived(
    !missing ? 'Something went wrong on this page' : isRoute ? "That route isn't in Spoorsny any more" : "There's no page here"
  );
  let about = $derived(
    !missing
      ? 'Try again in a moment, or go back to the map.'
      : isRoute
        ? 'It may have been renamed or merged into another route. Search the map for it by name.'
        : 'The link may be old or mistyped. Search the map for a route, an area or a place.'
  );
</script>

<svelte:head><title>{title} · Spoorsny</title></svelte:head>

<div class="ks-page">
  <h1>{title}</h1>
  <p class="about">{about}</p>
  <a class="ks-btn ks-btn-primary ks-btn-wide" href="{base}/">Back to the map</a>
</div>

<style>
  .about { margin: 0 0 1.5rem; line-height: 1.5; color: var(--ks-page-muted); }
</style>
