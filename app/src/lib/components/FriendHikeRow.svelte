<script lang="ts">
  /** A friend's hike in the list: who, which hike, its figures and its first photos. The whole row opens it. */
  import { base } from '$app/paths';
  import { figuresLine, hikeName, saidLine, type FriendHike } from '$lib/friends/hikes';
  import { routeTitles } from '$lib/friends/route-titles';

  let { hike }: { hike: FriendHike } = $props();

  let name = $derived(hikeName(hike, $routeTitles));
  let figures = $derived(figuresLine(hike));
  let said = $derived(saidLine(hike));
  let shown = $derived(hike.firstPhotos.slice(0, 3));
  let more = $derived(hike.photoCount - shown.length);
</script>

<a class="hike" href="{base}/friends/hike?id={encodeURIComponent(hike.id)}">
  <span class="by">
    <span class="avatar" aria-hidden="true">{hike.person.initials}</span>
    <span class="person">{hike.person.displayName}</span>
  </span>
  <span class="name">{name}</span>
  {#if figures}<span class="figures">{figures}</span>{/if}
  {#if said}<span class="figures">{said}</span>{/if}
  {#if shown.length}
    <span class="thumbs">
      {#each shown as p (p.id)}
        <img src={p.thumbUrl} alt={p.description || 'Photo'} loading="lazy" />
      {/each}
      {#if more > 0}<span class="more">+{more}</span>{/if}
    </span>
  {/if}
</a>

<style>
  .hike { display: grid; gap: 0.3rem; color: inherit; text-decoration: none; }
  .hike:focus-visible { outline: 2px solid var(--ks-focus); outline-offset: 4px; border-radius: var(--ks-radius-row); }
  .by { display: flex; align-items: center; gap: 0.5rem; min-width: 0; }
  .avatar {
    flex: none; width: 28px; height: 28px; display: grid; place-items: center; border-radius: 50%;
    background: var(--ks-accent-fill); color: #fff; font-weight: 700; font-size: var(--ks-text-xs);
  }
  .person { font-size: var(--ks-text-sm); color: var(--ks-page-muted); overflow-wrap: anywhere; }
  .name { font-weight: 600; font-size: var(--ks-text-md); line-height: 1.3; overflow-wrap: anywhere; }
  .figures { font-size: var(--ks-text-sm); line-height: 1.4; color: var(--ks-page-muted); font-variant-numeric: tabular-nums; }
  .thumbs { display: flex; align-items: center; gap: 0.35rem; margin-top: 0.25rem; }
  .thumbs img {
    width: 4.5rem; height: 4.5rem; flex: none; object-fit: cover; display: block;
    background: var(--ks-page-tonal); border-radius: var(--ks-radius-row);
  }
  .more { padding: 0 0.4rem; font-weight: 600; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
</style>
