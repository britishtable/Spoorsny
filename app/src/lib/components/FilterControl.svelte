<script lang="ts">
  /**
   * The panel's two filters behind one word, so the panel is not a row of controls nobody is
   * using. Closed, it still says what is filtered: a filter forgotten is a list that looks
   * wrong. Finding a route by name is the map's search, not this.
   */
  import type { FilterOptions } from '../data/filter';
  let { value = $bindable() }: { value: FilterOptions } = $props();
  let open = $state(false);

  const STATUS = { all: null, done: 'Done', todo: 'To do' } as const;
  const LOCATED = { all: null, mapped: 'Mapped', unmapped: 'Unmapped' } as const;
  let chosen = $derived([STATUS[value.status], LOCATED[value.located]].filter(Boolean));

  function clear() {
    value.status = 'all';
    value.located = 'all';
  }
</script>

<div class="filter" class:open>
  <div class="line">
    <button type="button" class="toggle" aria-expanded={open} onclick={() => (open = !open)}>
      {chosen.length ? `Filter: ${chosen.join(', ')}` : 'Filter'}
    </button>
    {#if chosen.length}
      <button type="button" class="clear" aria-label="Clear filter" onclick={clear}>×</button>
    {/if}
  </div>
  {#if open}
    <!-- Each choice named on screen: two selects that both read "All" were two riddles. -->
    <div class="choices">
      <div class="choice">
        <label for="filter-status">Status</label>
        <select id="filter-status" class="ks-input" bind:value={value.status}>
          <option value="all">All</option>
          <option value="todo">To do</option>
          <option value="done">Done</option>
        </select>
      </div>
      <div class="choice">
        <label for="filter-located">Location</label>
        <select id="filter-located" class="ks-input" bind:value={value.located}>
          <option value="all">All</option>
          <option value="mapped">Mapped</option>
          <option value="unmapped">Unmapped</option>
        </select>
      </div>
    </div>
  {/if}
</div>

<style>
  .filter { margin-bottom: 0.5rem; }
  /* Open, the choices take a line of their own under the panel's controls, whatever row the
     button sits in: the button stays beside its neighbours, the choices span the width. */
  .filter.open { display: contents; }
  .filter.open .line { margin-bottom: 0.5rem; }
  .line { display: flex; align-items: center; gap: 0.25rem; }
  /* A chip, the panel's own shape, rather than an underlined word beside a pill. */
  .toggle, .clear {
    border: 0; border-radius: 999px; min-height: 36px; padding: 0 0.9rem;
    background: var(--ks-page-tonal); font: inherit; font-size: var(--ks-text-sm); font-weight: 600; color: inherit; cursor: pointer;
  }
  .toggle[aria-expanded='true'] { background: var(--ks-page-tonal-strong); }
  @media (hover: hover) { .toggle:hover, .clear:hover { background: var(--ks-page-tonal-strong); } }
  .clear { min-width: 36px; padding: 0; font-size: 1.15rem; line-height: 1; background: transparent; }
  .choices { flex: 1 0 100%; display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: 0.6rem; margin: 0 0 0.75rem; padding-inline: var(--ks-inset, 0.5rem); box-sizing: border-box; }
  .choice { display: grid; gap: 0.3rem; }
  .choice label { font-size: var(--ks-text-sm); font-weight: 600; color: var(--ks-page-muted); }
  /* The page's field, with its own chevron in place of the browser's. */
  select {
    appearance: none; min-height: 44px; padding-right: 2.2rem;
    background: var(--ks-page) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='m6 9 6 6 6-6' fill='none' stroke='%235d6862' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") no-repeat right 0.75rem center / 0.95rem;
  }
  @media (max-width: 48rem) {
    :global(aside.sheet) .filter .line { min-height: 48px; }
  }
  @media (pointer: coarse) {
    .toggle, .clear { min-height: 44px; }
    .clear { min-width: 44px; }
  }
</style>
