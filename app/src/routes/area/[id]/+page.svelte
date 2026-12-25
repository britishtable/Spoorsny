<script lang="ts">
  import { base } from '$app/paths';
  import PageMeta from '$lib/components/PageMeta.svelte';
  import { inPlace } from '$lib/seo/seo';
  import { routeSlug } from '$lib/data/ids';
  import { noticeState, routeClosure } from '$lib/data/notices';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
  let area = $derived(data.page);
  let others = $derived(data.all.filter((a) => a.id !== area.id));
</script>

<PageMeta title={area.title} description={area.description} />

<div class="page">
  <h1>Hiking routes {inPlace(area.place)}</h1>
  <p class="count">{area.count} {area.count === 1 ? 'route' : 'routes'}</p>
  {#if area.overview}<p class="overview">{area.overview}</p>{/if}

  {#each area.groups as group (group.name)}
    {#if group.name}<h2>{group.name}</h2>{:else if area.groups.length > 1}<h2>Elsewhere {inPlace(area.name)}</h2>{/if}
    <ul class="routes">
      {#each group.routes as route (route.id)}
        {@const closure = routeClosure($noticeState.file.notices, route.id)}
        <li><a href="{base}/route/{routeSlug(route)}">{route.title}{#if closure}<span class="caveat">{closure}</span>{/if}</a>{#if route.distanceKm}<span class="km">{route.distanceKm} km{route.of ? ` ${route.of}` : ''}</span>{/if}</li>
      {/each}
    </ul>
  {/each}

  <nav aria-labelledby="more-areas">
    <h2 id="more-areas">More hiking areas</h2>
    <ul class="areas">
      {#each others as other (other.id)}
        <li><a href="{base}/area/{other.id}">{other.name}</a> <span class="km">{other.count}</span></li>
      {/each}
    </ul>
  </nav>
</div>

<style>
  .page { padding: 0.5rem 1rem 1rem; max-width: 60rem; margin: 0 auto; }
  h1 { margin: 0.2rem 0 0.3rem; font-size: var(--ks-text-xl); line-height: 1.15; letter-spacing: -0.01em; }
  h2 { margin: 1.75rem 0 0.4rem; font-size: var(--ks-text-lg); line-height: 1.25; }
  .count { margin: 0; color: var(--ks-page-muted); font-size: var(--ks-text-md); }
  .overview { max-width: 68ch; line-height: 1.55; }
  ul { list-style: none; margin: 0; padding: 0; }
  /* A list to scan: two or three columns where there is room, each row a thumb-sized link. */
  .routes { columns: 18rem; column-gap: 2rem; }
  .routes li { break-inside: avoid; display: flex; align-items: baseline; justify-content: space-between; gap: 0.75rem; border-bottom: 1px solid var(--ks-page-line); }
  .routes a { flex: 1; padding: 0.65rem 0; color: inherit; text-decoration: none; }
  .routes a:hover { text-decoration: underline; }
  /* As on a route's row in every other list (RouteRow). */
  .caveat { display: block; font-size: var(--ks-text-sm); font-weight: 600; color: var(--ks-error); }
  .km { color: var(--ks-page-muted); font-size: var(--ks-text-sm); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .areas { display: flex; flex-wrap: wrap; gap: 0.25rem 1.25rem; }
  .areas li { padding: 0.5rem 0; }
  .areas a { color: var(--ks-link); }
</style>
