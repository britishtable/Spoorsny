<script lang="ts">
  /** Up to three people's pictures, overlapping, beside a line that names them. */
  import type { Person } from '$lib/friends/friends';
  import Avatar from './Avatar.svelte';
  let { people }: { people: Person[] } = $props();
</script>

{#if people.length}
  <span class="faces" aria-hidden="true">
    {#each people.slice(0, 3) as person (person.id)}<Avatar {person} size={28} />{/each}
  </span>
{/if}

<style>
  .faces { flex: none; display: flex; }
  .faces :global(.avatar + .avatar) { margin-left: -0.5rem; box-shadow: 0 0 0 2px var(--ks-page); }
</style>
