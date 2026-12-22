<script lang="ts">
  /**
   * The list beside the map. On a wide screen an ordinary sidebar; on a phone a sheet over
   * the map that folds to one bar, so the map has the screen until the list is asked for.
   * On a phone the bar is also the title of what the sheet holds (a route, an area), so the
   * body does not show it again, and a route's preview lays its close button over the bar.
   */
  import type { Snippet } from 'svelte';
  let {
    children,
    peek,
    label = 'the list',
    collapsed = $bindable(false)
  }: {
    children: Snippet;
    /** What stays in sight under the bar while the sheet is folded. */
    peek?: Snippet;
    label?: string;
    collapsed?: boolean;
  } = $props();

  // What scrolls: the body on a phone, the whole column on a wide screen.
  let sheet = $state<HTMLElement>();
  let body = $state<HTMLElement>();
  /** How far the panel is scrolled, so it can be put back after something else was shown in it. */
  // Only the one that scrolls: on a phone the sheet clips its overflow but can still be scrolled
  // from code, and scrolling it there moved the bar and the list out of sight.
  const scroller = (): HTMLElement | undefined => (sheet && getComputedStyle(sheet).overflowY !== 'hidden' ? sheet : body);
  export function scrolled(): number {
    return scroller()?.scrollTop ?? 0;
  }
  export function scrollTo(top: number): void {
    const el = scroller();
    if (el) el.scrollTop = top;
  }
</script>

<aside class="sheet" class:collapsed bind:this={sheet}>
  <!-- Phones only (CSS): the bar that folds and opens the sheet. -->
  <button
    type="button"
    class="bar"
    aria-expanded={!collapsed}
    aria-label="{collapsed ? 'Show' : 'Hide'} {label}"
    onclick={() => (collapsed = !collapsed)}
  >
    <span class="grip" aria-hidden="true"></span>
    <span class="what">{label}</span>
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="m6 15 6-6 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
  </button>
  {#if peek}<div class="peek">{@render peek()}</div>{/if}
  <div class="body" bind:this={body}>{@render children()}</div>
</aside>

<style>
  /* Desktop: an ordinary sidebar column. */
  /* One left edge for everything in the list: a row's highlight starts at the padding, and its
     text, like every heading and paragraph, sits --ks-inset further in. */
  /* No scroll anchoring: a card put in above the list moved the list by the card's height before
     the page had noted where it was, and Back then returned to the wrong place. */
  .sheet, .body { overflow-anchor: none; }
  .sheet {
    overflow-y: auto;
    border-left: 1px solid var(--ks-page-line);
    padding: 0.75rem;
    --ks-inset: 0.5rem;
  }
  .bar { display: none; }

  /* Narrow screens: a sheet over the map. CSS only — nothing measures anything. */
  @media (max-width: 48rem) {
    .sheet {
      /* What the sheet holds may lay a control over the bar (a route preview's close button). */
      position: relative;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      padding: 0;
      border-left: none;
      border-top: 1px solid color-mix(in srgb, currentColor 20%, transparent);
      border-radius: var(--ks-radius-card) var(--ks-radius-card) 0 0;
      background: var(--ks-page);
      max-height: 55vh;
      box-shadow: 0 -4px 16px rgb(12 20 16 / 0.16);
    }
    .bar {
      flex: none;
      position: relative;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem;
      width: 100%;
      min-height: 56px;
      /* The label on the list's own left edge (the sheet's padding plus the inset). */
      padding: 0.9rem 1.25rem 0.4rem;
      border: 0;
      background: none;
      color: inherit;
      font: inherit;
      font-weight: 600;
      text-align: left;
    }
    .grip {
      position: absolute; top: 6px; left: 50%; width: 36px; height: 4px; margin-left: -18px;
      border-radius: 2px; background: color-mix(in srgb, currentColor 28%, transparent);
    }
    /* The sheet's title: one line while folded, the whole name once open. */
    .what { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--ks-text-lg); font-weight: 700; line-height: 1.25; }
    .sheet:not(.collapsed) .what { white-space: normal; overflow-wrap: anywhere; }
    /* Room for that close button, which is there only while the sheet is open. */
    .sheet:not(.collapsed):has(:global(.preview), :global(.card:not(.stretch))) .bar { padding-right: calc(0.75rem + 44px + 0.5rem); }
    .bar svg { flex: none; transition: transform 0.15s; }
    .bar:active { background: color-mix(in srgb, currentColor 6%, transparent); }
    .bar:focus-visible { outline-offset: -3px; border-radius: var(--ks-radius-card); }
    @media (prefers-reduced-motion: reduce) { .bar svg { transition: none; } }
    .sheet:not(.collapsed) .bar svg { transform: rotate(180deg); }
    .peek { flex: none; padding: 0 0.75rem; }
    .body { overflow-y: auto; padding: 0 0.75rem 0.75rem; }
    .collapsed .body { display: none; }
  }
</style>
