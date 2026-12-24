<script lang="ts">
  /** A person's picture in a circle, or their initials when they have none or it can't be shown. */
  let { person, size = 40 }: { person: { initials: string; displayName: string; avatarUrl?: string | null }; size?: number } = $props();

  /** The link that failed to load (it stops working after a while): a new one is tried again. */
  let failed = $state<string | null>(null);
  let url = $derived(person.avatarUrl && person.avatarUrl !== failed ? person.avatarUrl : null);
</script>

<!-- The name is always written beside it, so to a screen reader it is decoration. -->
<span class="avatar" class:small={size < 36} class:large={size > 60} style:--size="{size}px" aria-hidden="true">
  {#if url}
    <img src={url} alt="" loading="lazy" referrerpolicy="no-referrer" onerror={() => (failed = url)} />
  {:else}{person.initials}{/if}
</span>

<style>
  .avatar {
    flex: none; width: var(--size); height: var(--size); display: grid; place-items: center; overflow: hidden; border-radius: 50%;
    background: var(--ks-accent-fill); color: #fff; font-weight: 700; font-size: var(--ks-text-md);
  }
  .small { font-size: var(--ks-text-xs); }
  .large { font-size: var(--ks-text-xl); }
  img { width: 100%; height: 100%; display: block; object-fit: cover; }
</style>
