<script lang="ts">
  /**
   * The "…" menu on a person, or on something they wrote: the choices it is given, of Edit, Delete, Remove
   * friend, Block and Report. It only asks the
   * page to act; the page asks "are you sure?" and does the work. Each choice is handed the "…" button,
   * so focus can go back to it afterwards.
   */
  import { tick } from 'svelte';
  import type { Person } from '$lib/friends/friends';

  let { person, onedit, ondelete, onremove, onblock, onreport, about = person.displayName, blockLabel = 'Block', reportLabel = 'Report' }: {
    person: Person;
    /** What the two choices say, where the menu is about more than the person (a hike of theirs). */
    blockLabel?: string;
    reportLabel?: string;
    /** What the menu is about, as a screen reader hears it: the person, unless it is something of theirs. */
    about?: string;
    onedit?: (opener: HTMLElement) => void;
    ondelete?: (opener: HTMLElement) => void;
    onremove?: (opener: HTMLElement) => void;
    onblock?: (opener: HTMLElement) => void;
    onreport?: (opener: HTMLElement) => void;
  } = $props();

  let open = $state(false);
  let wrap = $state<HTMLElement>();
  let trigger = $state<HTMLButtonElement>();

  async function toggle() {
    open = !open;
    if (!open) return;
    await tick();
    wrap?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }
  function close(refocus: boolean) {
    open = false;
    if (refocus) trigger?.focus();
  }
  function choose(act: ((opener: HTMLElement) => void) | undefined) {
    open = false;
    if (act && trigger) act(trigger);
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.stopPropagation(); close(true); return; }
    const items = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(at + 1) % items.length]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
  }
  function outside(e: MouseEvent) {
    if (open && !wrap?.contains(e.target as Node)) open = false;
  }
</script>

<svelte:window onclick={outside} />

<div class="menu-wrap" bind:this={wrap}>
  <button type="button" class="ks-btn ks-btn-small ks-btn-quiet more" bind:this={trigger} aria-label="More about {about}"
    aria-haspopup="menu" aria-expanded={open} onclick={() => void toggle()}>…</button>
  {#if open}
    <div class="menu" role="menu" tabindex="-1" aria-label="About {about}" {onkeydown}>
      {#if onedit}<button type="button" role="menuitem" onclick={() => choose(onedit)}>Edit</button>{/if}
      {#if ondelete}<button type="button" role="menuitem" onclick={() => choose(ondelete)}>Delete</button>{/if}
      {#if onremove}<button type="button" role="menuitem" onclick={() => choose(onremove)}>Remove friend</button>{/if}
      {#if onblock}<button type="button" role="menuitem" onclick={() => choose(onblock)}>{blockLabel}</button>{/if}
      {#if onreport}<button type="button" role="menuitem" onclick={() => choose(onreport)}>{reportLabel}</button>{/if}
    </div>
  {/if}
</div>

<style>
  .menu-wrap { position: relative; }
  .more { min-width: 44px; font-size: var(--ks-text-lg); font-weight: 700; }
  .menu {
    position: absolute; top: 100%; right: 0; z-index: 2; min-width: 11rem; margin-top: 0.25rem; padding: 0.35rem;
    display: flex; flex-direction: column; background: var(--ks-surface); color: var(--ks-ink);
    border-radius: var(--ks-radius-pop); box-shadow: var(--ks-shadow-pop);
  }
  .menu button {
    min-height: 44px; padding: 0 0.8rem; border: 0; border-radius: var(--ks-radius-row); background: none;
    color: inherit; font: inherit; font-size: var(--ks-text-md); text-align: left;
  }
  .menu button:hover, .menu button:focus-visible { background: var(--ks-chip); }
</style>
