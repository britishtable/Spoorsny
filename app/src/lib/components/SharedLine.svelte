<script lang="ts">
  /**
   * One line under a hike of the reader's own: who it is shared with, how many said well done and how many comments
   * there are, leading to the hike as others see it. One that is not shared says so, and leads to where it can be.
   */
  import { base } from '$app/paths';
  import { session, verified } from '$lib/account/session';
  import { saidLine } from '$lib/friends/hikes';
  import { saidOnHikes } from '$lib/friends/news';
  import { isOwn, sharedHikeHref, sharedWith, standingOf, UNSHOWN } from '$lib/friends/own-hikes';
  import type { Hike } from '$lib/data/types';

  let { hike, known = false }: {
    hike: Hike;
    /** Who it is shared with already stands beside this line. */
    known?: boolean;
  } = $props();

  let me = $derived($session?.id ?? null);
  let standing = $derived(standingOf(hike));
  let said = $derived($saidOnHikes.get(hike.id));
  let isNew = $derived(!!said && said.newReactions + said.newComments > 0);
  let line = $derived([known ? 'See it as others do' : sharedWith(hike), said ? saidLine(said) : '', isNew ? 'New' : ''].filter(Boolean).join(' · '));
</script>

<!-- An account that has not confirmed its address shares nothing yet. -->
{#if isOwn(hike, me) && $verified !== false && standing !== 'going'}
  <p class="shared-line">
    {#if standing === 'shared'}
      <a href={sharedHikeHref(base, hike.id)}>{line}</a>
    {:else if standing === 'private'}
      {#if !known}Only you can see this hike.{' '}{/if}<a href={sharedHikeHref(base, hike.id)}>Share it</a>
    {:else}
      {UNSHOWN}
    {/if}
  </p>
{/if}

<style>
  .shared-line { margin: 0; font-size: var(--ks-text-md); line-height: 1.4; color: var(--ks-page-muted); }
  a { display: inline-block; padding: 0.6rem 0; color: var(--ks-accent-text); font-weight: 600; text-underline-offset: 2px; }
  a:focus-visible { outline: 2px solid var(--ks-focus); outline-offset: 2px; border-radius: var(--ks-radius-row); }
</style>
