<script lang="ts">
  /** A person in a list: their picture or initials, their name (which opens their profile), friends in common, and any actions given. */
  import type { Snippet } from 'svelte';
  import { base } from '$app/paths';
  import type { Person } from '$lib/friends/friends';
  import Avatar from './Avatar.svelte';
  import SupporterBadge from './SupporterBadge.svelte';
  let { person, linked = true, children }: {
    person: Person;
    /** False where there may be no profile to open: someone you've blocked, or who hasn't answered you. */
    linked?: boolean;
    children?: Snippet;
  } = $props();
</script>

<div class="person">
  <Avatar {person} />
  <div class="who">
    <span class="line" class:marked={person.supporter}>
    {#if linked}<a class="name" href="{base}/profile?id={encodeURIComponent(person.id)}">{person.displayName}</a>
    {:else}<span class="name">{person.displayName}</span>{/if}
    {#if person.supporter}<SupporterBadge />{/if}
    </span>
    {#if person.mutualFriends > 0}
      <span class="ks-row-about">{person.mutualFriends} {person.mutualFriends === 1 ? 'friend' : 'friends'} in common</span>
    {/if}
  </div>
  {#if children}<div class="acts">{@render children()}</div>{/if}
</div>

<style>
  /* Where the name and the buttons don't fit side by side, the buttons go under it. */
  .person { display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 0.75rem; min-height: 48px; }
  .who { flex: 1 1 7rem; min-width: 0; display: grid; }
  .line { display: grid; }
  .line.marked { display: flex; align-items: center; gap: 0.35rem; }
  .name { font-weight: 600; overflow-wrap: anywhere; }
  a.name { color: inherit; text-decoration: none; padding: 0.35rem 0; }
  a.name:focus-visible { outline: 2px solid var(--ks-focus); outline-offset: 2px; border-radius: var(--ks-radius-row); }
  @media (hover: hover) { a.name:hover { text-decoration: underline; text-underline-offset: 2px; } }
  .who .ks-row-about { margin: 0; }
  .acts { flex: none; margin-left: auto; display: flex; align-items: center; gap: 0.4rem; }
</style>
