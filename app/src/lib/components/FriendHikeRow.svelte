<script lang="ts">
  /**
   * A friend's hike in the list: who, which hike, its figures and its first photos. The name opens their
   * profile, the rest of the row the hike.
   */
  import { base } from '$app/paths';
  import { figuresLine, hikeName, saidLine, type FriendHike } from '$lib/friends/hikes';
  import { routeTitles } from '$lib/friends/route-titles';
  import Avatar from './Avatar.svelte';

  let { hike, by = true, href, note }: {
    hike: FriendHike;
    /** Whose it is, left out on that person's own profile. */
    by?: boolean;
    /** Where the row leads, when not to the hike as it is shared. */
    href?: string;
    /** On the reader's own: who it is shared with. */
    note?: string;
  } = $props();

  let name = $derived(hikeName(hike, $routeTitles));
  let figures = $derived(figuresLine(hike));
  let said = $derived(saidLine(hike));
  let shown = $derived(hike.firstPhotos.slice(0, 3));
  let more = $derived(hike.photoCount - shown.length);
</script>

{#if by}
  <a class="by" href="{base}/profile?id={encodeURIComponent(hike.person.id)}">
    <Avatar person={hike.person} size={28} />
    <span class="person">{hike.person.displayName}</span>
  </a>
{/if}
<a class="hike" href={href ?? `${base}/friends/hike?id=${encodeURIComponent(hike.id)}`}>
  <span class="name">{name}</span>
  {#if figures}<span class="figures">{figures}</span>{/if}
  {#if said || note}<span class="figures">{[note, said].filter(Boolean).join(' · ')}</span>{/if}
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
  .hike:focus-visible, .by:focus-visible { outline: 2px solid var(--ks-focus); outline-offset: 4px; border-radius: var(--ks-radius-row); }
  .by { display: flex; align-items: center; gap: 0.5rem; min-width: 0; width: fit-content; min-height: 44px; margin-top: -0.4rem; color: inherit; text-decoration: none; }
  @media (hover: hover) { .by:hover .person { text-decoration: underline; text-underline-offset: 2px; } }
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
