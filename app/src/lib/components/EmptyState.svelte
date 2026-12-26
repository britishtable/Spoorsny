<script lang="ts">
  // An empty screen says one thing and offers one way on. `busy` says that way is already being taken.
  let { text, action }: {
    text: string;
    action?: { label: string; href?: string; run?: () => void; busy?: boolean };
  } = $props();
</script>

<div class="empty">
  <p>{text}</p>
  {#if action}
    {#if action.href}
      <a class="ks-btn ks-btn-primary" href={action.href}>{action.label}</a>
    {:else}
      <button type="button" class="ks-btn ks-btn-primary" aria-disabled={action.busy} onclick={() => action.run?.()}>{action.label}</button>
    {/if}
  {/if}
</div>

<style>
  .empty { display: flex; flex-direction: column; align-items: flex-start; gap: 0.75rem; }
  p { margin: 0; font-size: var(--ks-text-md); line-height: 1.5; color: var(--ks-page-muted); }
  [aria-disabled='true'] { opacity: 0.5; }
</style>
