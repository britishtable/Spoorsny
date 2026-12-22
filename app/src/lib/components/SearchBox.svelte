<script lang="ts">
  /**
   * The map's search: one button until asked, then a field with what it finds in groups.
   * It finds routes, described places, areas and regions in every region (search.ts) and
   * hands the pick to its owner; it goes nowhere itself.
   * See docs/superpowers/specs/2026-12-15-search-design.md.
   */
  import { tick } from 'svelte';
  import { base } from '$app/paths';
  import { moreLabel, search, type SearchResult, type SearchSources } from '$lib/data/search';
  import { loadPlaces as loadPlaceFiles } from '$lib/data/search-sources';
  import EmptyState from './EmptyState.svelte';

  let {
    sources,
    openRegionId,
    onpick,
    onopenchange = () => {},
    loadPlaces = () => loadPlaceFiles(fetch, base)
  }: {
    sources: Omit<SearchSources, 'places'>;
    openRegionId: string;
    onpick: (result: SearchResult) => void;
    onopenchange?: (open: boolean) => void;
    loadPlaces?: () => Promise<SearchSources['places']>;
  } = $props();

  const SHOWN = 6;
  const HEADING = { area: 'Areas', route: 'Routes', place: 'Places', region: 'Regions' } as const;

  let open = $state(false);
  let text = $state('');
  let field = $state<HTMLInputElement | null>(null);
  let opener = $state<HTMLButtonElement | null>(null);
  let root = $state<HTMLElement | null>(null);
  let places = $state.raw<SearchSources['places']>([]);
  let placesAsked = false;
  let expanded = $state<Record<string, boolean>>({});
  let active = $state(-1);

  // A row is a result, or the way to the rest of its group: one list for the arrow keys.
  type Row = { result: SearchResult } | { moreOf: SearchResult['kind']; count: number };
  let groups = $derived(
    search(text, { ...sources, places }, openRegionId).map((g) => {
      const shown = expanded[g.kind] ? g.results : g.results.slice(0, SHOWN);
      const rest = g.results.length - shown.length;
      const rows: Row[] = shown.map((result) => ({ result }));
      if (rest > 0) rows.push({ moreOf: g.kind, count: rest });
      return { kind: g.kind, rows };
    })
  );
  let options = $derived(groups.flatMap((g) => g.rows));
  let asked = $derived(text.trim() !== '');

  async function show() {
    if (open) return;
    open = true;
    onopenchange(true);
    if (!placesAsked) {
      placesAsked = true;
      // The places are a bonus: with none, routes, areas and regions still search.
      loadPlaces().then((p) => (places = p), () => (placesAsked = false));
    }
    await tick();
    field?.focus();
  }

  /** `refocus`: closed from the keyboard or its own button, so the keyboard goes back to the Search button. */
  async function close(refocus = false) {
    if (!open) return;
    open = false;
    text = '';
    expanded = {};
    active = -1;
    onopenchange(false);
    if (!refocus) return;
    await tick();
    opener?.focus();
  }

  /** Empties the field and puts the keyboard back in it, the search still open. */
  function clearText() {
    text = '';
    expanded = {};
    active = -1;
    field?.focus();
  }

  function pick(result: SearchResult) {
    void close();
    onpick(result);
  }

  /** Shows the rest of a group. The highlight stays where it was: on the first row revealed. */
  function expand(kind: SearchResult['kind'], at: number) {
    expanded = { ...expanded, [kind]: true };
    active = at;
    field?.focus();
  }

  function choose(row: Row, at: number) {
    if ('moreOf' in row) expand(row.moreOf, at);
    else pick(row.result);
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault();
      void close(true);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!options.length) return;
      const step = e.key === 'ArrowDown' ? 1 : -1;
      active = active < 0 ? (step > 0 ? 0 : options.length - 1) : (active + step + options.length) % options.length;
      document.getElementById(`search-option-${active}`)?.scrollIntoView?.({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      const at = active >= 0 && active < options.length ? active : 0;
      if (options[at]) {
        e.preventDefault();
        choose(options[at], at);
      }
    }
  }

  // The phone's Back button closes an open search before it goes anywhere (native/start.ts).
  $effect(() => {
    const back = (e: Event) => {
      if (!open) return;
      e.preventDefault();
      void close();
    };
    window.addEventListener('kaapspoor:back', back);
    return () => window.removeEventListener('kaapspoor:back', back);
  });

  // "/" opens search from anywhere, unless it is being typed into something.
  function onwindowkey(e: KeyboardEvent) {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || open) return;
    const t = e.target as HTMLElement | null;
    if (t && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable)) return;
    e.preventDefault();
    void show();
  }
</script>

<!-- A press anywhere else (the map) closes it, and so does the phone's Back (native/start.ts). -->
<svelte:window
  onkeydown={onwindowkey}
  onpointerdown={(e) => { if (open && root && !root.contains(e.target as Node)) void close(); }}
/>

{#if !open}
  <button bind:this={opener} type="button" class="round ks-control ks-hit" aria-label="Search" onclick={() => void show()}>
    <svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true">
      <circle cx="10.5" cy="10.5" r="6" fill="none" stroke="currentColor" stroke-width="2" />
      <path d="m15 15 5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
    </svg>
  </button>
{:else}
  <div class="search" bind:this={root}>
    <div class="field">
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <circle cx="10.5" cy="10.5" r="6" fill="none" stroke="currentColor" stroke-width="2" />
        <path d="m15 15 5 5" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
      </svg>
      <input
        bind:this={field}
        bind:value={text}
        oninput={() => { active = -1; expanded = {}; }}
        {onkeydown}
        type="text"
        role="combobox"
        aria-label="Search"
        aria-expanded={options.length > 0}
        aria-controls={options.length ? 'search-results' : undefined}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `search-option-${active}` : undefined}
        placeholder="Search routes, places, areas"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        enterkeyhint="search"
      />
      <button type="button" class="close ks-hit" aria-label="Close search" onclick={() => void close(true)}>
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
      </button>
    </div>
    {#if asked}
      <div class="results">
        {#if options.length}
          <div id="search-results" role="listbox" aria-label="Search results">
            {#each groups as group (group.kind)}
              <div class="head" role="presentation">{HEADING[group.kind]}</div>
              <!-- Not keyed: two places can share a name and a spot, and a key they shared would stop the list. -->
              {#each group.rows as row}
                {@const i = options.indexOf(row)}
                <!-- svelte-ignore a11y_click_events_have_key_events (the field's arrow keys and Enter drive the list) -->
                <div
                  id="search-option-{i}"
                  role="option"
                  tabindex="-1"
                  aria-selected={i === active}
                  class:active={i === active}
                  class:more={'moreOf' in row}
                  onclick={() => choose(row, i)}
                  onpointermove={() => (active = i)}
                >
                  {#if 'moreOf' in row}
                    {moreLabel(row.count, row.moreOf)}
                  {:else}
                    <span class="name">{row.result.name}</span>
                    {#if row.result.detail}<span class="detail">{row.result.detail}</span>{/if}
                  {/if}
                </div>
              {/each}
            {/each}
          </div>
        {:else}
          <!-- Search already looks in every region: the one way on is a fresh start. -->
          <div class="none" role="status">
            <EmptyState text={`Nothing called "${text.trim()}" in any region.`} action={{ label: 'Clear search', run: clearText }} />
          </div>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .round {
    flex: none; width: var(--ks-bar-h); height: var(--ks-bar-h); border-radius: 50%; display: grid; place-items: center;
  }
  .search { position: relative; flex: 1; min-width: 0; max-width: 30rem; }
  .field {
    display: flex; align-items: center; gap: 0.5rem; height: var(--ks-bar-h); padding: 0 0.25rem 0 0.8rem;
    border-radius: 999px; background: var(--ks-surface, #fafaf7); color: var(--ks-ink, #1b2420);
    box-shadow: var(--ks-shadow-control);
  }
  .field svg { flex: none; }
  input {
    flex: 1; min-width: 0; height: 100%; border: 0; background: none; color: inherit;
    font: inherit; font-size: var(--ks-text-md); outline: none;
  }
  /* The field is the thing in focus: its ring is the whole pill's, in the ink, not the input's own. */
  .field:focus-within { box-shadow: var(--ks-shadow-control), 0 0 0 2px var(--ks-ink, #1b2420); }
  .close {
    position: relative; flex: none; width: 36px; height: 36px; border: 0; border-radius: 50%; background: none; color: inherit;
    display: grid; place-items: center;
  }
  .close:hover, .close:active { background: var(--ks-chip, #e9ece6); }
  .close:focus-visible { outline-offset: -2px; }
  /* 36 px to look at inside the 44 px field; 44 to hit. */
  .close::after { content: ''; position: absolute; inset: -4px; border-radius: 50%; }
  .results {
    position: absolute; top: calc(var(--ks-bar-h) + 8px); left: 0; right: 0; max-height: min(60vh, 28rem); overflow-y: auto;
    /* Its own ink: the list stays light in a dark scheme, so inherited text would vanish on it. */
    padding: 0.35rem; background: var(--ks-surface, #fafaf7); color: var(--ks-ink, #1b2420); border-radius: var(--ks-radius-pop);
    box-shadow: var(--ks-shadow-pop);
  }
  .head {
    margin: 0.45rem 0.7rem 0.15rem; font-size: var(--ks-text-xs); text-transform: uppercase; letter-spacing: 0.08em;
    color: var(--ks-muted, #5d6862);
  }
  [role='option'] {
    display: flex; flex-direction: column; justify-content: center; min-height: 44px; padding: 0.3rem 0.7rem;
    border-radius: var(--ks-radius-row); cursor: pointer;
  }
  [role='option'].active { background: var(--ks-chip, #e9ece6); }
  [role='option']:active { background: var(--ks-chip-strong); }
  .name { font-size: var(--ks-text-md); font-weight: 600; overflow-wrap: anywhere; }
  .detail { font-size: var(--ks-text-sm); color: var(--ks-muted, #5d6862); }
  [role='option'].more { min-height: 44px; color: var(--ks-muted, #5d6862); font-size: var(--ks-text-sm); }
  [role='option'].more:hover, [role='option'].more.active { color: var(--ks-ink, #1b2420); }
  .none { margin: 0.6rem 0.7rem; }
  /* The list keeps its own light ink in a dark scheme: the sentence follows it, not the page's. */
  .none :global(p) { font-size: var(--ks-text-sm); color: var(--ks-muted, #5d6862); }
</style>
