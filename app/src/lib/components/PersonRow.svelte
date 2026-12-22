<script lang="ts">
  /** A person in a list: their initials in a circle, their name, friends in common, and any actions given. */
  import type { Snippet } from 'svelte';
  import type { Person } from '$lib/friends/friends';
  let { person, children }: { person: Person; children?: Snippet } = $props();
</script>

<div class="person">
  <span class="avatar" aria-hidden="true">{person.initials}</span>
  <div class="who">
    <span class="name">{person.displayName}</span>
    {#if person.mutualFriends > 0}
      <span class="ks-row-about">{person.mutualFriends} {person.mutualFriends === 1 ? 'friend' : 'friends'} in common</span>
    {/if}
  </div>
  {#if children}<div class="acts">{@render children()}</div>{/if}
</div>

<style>
  .person { display: flex; align-items: center; gap: 0.75rem; min-height: 48px; }
  .avatar {
    flex: none; width: 40px; height: 40px; display: grid; place-items: center; border-radius: 50%;
    background: var(--ks-accent-fill); color: #fff; font-weight: 700; font-size: var(--ks-text-md);
  }
  .who { flex: 1; min-width: 0; display: grid; }
  .name { font-weight: 600; overflow-wrap: anywhere; }
  .who .ks-row-about { margin: 0; }
  .acts { flex: none; display: flex; align-items: center; gap: 0.4rem; }
</style>
