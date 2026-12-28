<script lang="ts">
  /**
   * A friend's hike as a post: who walked it and when, its pictures, its name and its figures. The top opens
   * their profile, everything under it the hike.
   */
  import { base } from '$app/paths';
  import { figures, hikeName, saidLine, walkedWhen, type FriendHike } from '$lib/friends/hikes';
  import { routeTitles } from '$lib/friends/route-titles';
  import { localDate } from '$lib/journal/store';
  import Avatar from './Avatar.svelte';
  import PostPhotos from './PostPhotos.svelte';

  let { hike, by = true, href, note }: {
    hike: FriendHike;
    /** Whose it is, left out on that person's own profile. */
    by?: boolean;
    /** Where the post leads, when not to the hike as it is shared. */
    href?: string;
    /** On the reader's own: who it is shared with. */
    note?: string;
  } = $props();

  let name = $derived(hikeName(hike, $routeTitles));
  let when = $derived(hike.date ? walkedWhen(hike.date, localDate()) : null);
  let has = $derived(figures(hike));
  let about = $derived([note, hike.loggedByHand && !hike.date ? 'Date not recorded' : '', hike.loggedByHand ? 'Logged by hand' : ''].filter(Boolean).join(' · '));
  let said = $derived(saidLine(hike));
  let shown = $derived(hike.firstPhotos.slice(0, 3));

  let link = $state<HTMLAnchorElement>();
  /** A tap on a picture is a tap on the link, with whatever keys were held (Ctrl opens a new tab). */
  const open = (e: MouseEvent) => link?.dispatchEvent(new MouseEvent('click', {
    bubbles: true, cancelable: true, button: e.button, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey
  }));
</script>

<article class="post">
  {#if by}
    <div class="who">
      <Avatar person={hike.person} size={34} />
      <div class="names">
        <a class="person" href="{base}/profile?id={encodeURIComponent(hike.person.id)}">{hike.person.displayName}</a>
        {#if when}<span class="when">{when}</span>{/if}
      </div>
    </div>
  {:else if when}
    <span class="when">{when}</span>
  {/if}
  {#if shown.length || hike.mapPicture}
    <PostPhotos photos={shown} more={Math.max(0, hike.photoCount - shown.length)} map={hike.mapPicture} mapFirst={hike.routeFirst} onopen={open} />
  {/if}
  <a class="hike" bind:this={link} href={href ?? `${base}/friends/hike?id=${encodeURIComponent(hike.id)}`}>
    <span class="name">{name}</span>
    {#if has.length}
      <span class="figures">{#each has as f (f.label)}<span class="figure"><b>{f.value}</b><small>{f.label}</small></span>{/each}</span>
    {/if}
    {#if about}<span class="about">{about}</span>{/if}
    {#if said}<span class="said">{said}</span>{/if}
  </a>
</article>

<style>
  .post { position: relative; display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.75rem; }
  /* The whole post opens the hike: its link reaches over all of it, under the top and the pictures
     (PostPhotos), which answer for themselves. The person's link reaches over the top in the same way. */
  .hike::after, .person::after { content: ''; position: absolute; inset: 0; }
  .who { position: relative; z-index: 1; display: flex; align-items: center; gap: 0.65rem; min-height: 44px; width: fit-content; max-width: 100%; }
  .names { display: grid; min-width: 0; }
  .person { color: inherit; font-weight: 600; font-size: var(--ks-text-md); line-height: 1.25; text-decoration: none; overflow-wrap: anywhere; }
  @media (hover: hover) { .who:hover .person { text-decoration: underline; text-underline-offset: 2px; } }
  .person:focus-visible { outline: none; }
  .person:focus-visible::after { outline: 2px solid var(--ks-focus); outline-offset: 3px; border-radius: var(--ks-radius-row); }
  .when, .about, .said { font-size: var(--ks-text-sm); line-height: 1.4; color: var(--ks-page-muted); }
  .hike { display: grid; gap: 0.5rem; color: inherit; text-decoration: none; }
  .hike:focus-visible { outline: 2px solid var(--ks-focus); outline-offset: 4px; border-radius: var(--ks-radius-row); }
  .name { font-weight: 650; font-size: var(--ks-text-lg); line-height: 1.25; overflow-wrap: anywhere; }
  .figures { display: flex; flex-wrap: wrap; gap: 0.5rem 1.5rem; }
  .figure { display: grid; }
  b { font-weight: 650; font-size: var(--ks-text-md); line-height: 1.3; font-variant-numeric: tabular-nums; }
  small { font-size: var(--ks-text-xs); line-height: 1.3; text-transform: uppercase; letter-spacing: 0.04em; color: var(--ks-page-muted); }
</style>
