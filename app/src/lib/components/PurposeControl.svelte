<script lang="ts">
  /**
   * What the reader came for, behind one pill. Closed, it still says what the map is tuned to:
   * outlined for Everything, filled while a purpose is on. A purpose with nothing in the open
   * region stays listed but disabled, and points to the nearest region that has some rather
   * than vanishing. A purpose whose count is not known yet (its data still loading) is not offered.
   *
   * From the keyboard: Up and Down move between the rows (wrapping), Home and End go to the ends,
   * Enter and Space choose, Escape closes; focus goes back to the pill whenever the list closes.
   */
  import { tick } from 'svelte';
  import { PURPOSES, EVERYTHING, type PurposeId } from '../data/purposes';

  let { value, counts, elsewhere, regionName, onchoose, onregion }: {
    value: PurposeId | null;
    /** Count of matches in the open region, per purpose; a purpose missing here is not listed. */
    counts: Partial<Record<PurposeId, number>>;
    /** For a purpose with none here: the nearest other region that has some. */
    elsewhere: Partial<Record<PurposeId, { regionId: string; regionName: string; count: number }>>;
    regionName: string;
    onchoose: (id: PurposeId | null) => void;
    onregion: (regionId: string, id: PurposeId) => void;
  } = $props();

  let open = $state(false);
  let toggle: HTMLButtonElement | undefined = $state();
  let menu: HTMLElement | undefined = $state();
  let label = $derived(PURPOSES.find((p) => p.id === value)?.label ?? EVERYTHING.label);
  let offered = $derived(PURPOSES.filter((p) => counts[p.id] !== undefined));

  /** Closing the list, by a choice or by Escape, hands focus back to the pill that opened it. */
  function close() {
    open = false;
    toggle?.focus();
  }

  function choose(id: PurposeId | null) {
    close();
    onchoose(id);
  }

  /** The rows a key can land on, in order: every enabled choice and every line to another region. */
  const rows = () => [...(menu?.querySelectorAll<HTMLElement>('button') ?? [])];

  /** Opens the list with focus on a row: the one chosen, or the first or last. */
  async function openAt(where: 'chosen' | 'first' | 'last') {
    open = true;
    await tick();
    const all = rows();
    const chosen = all.find((b) => b.getAttribute('aria-checked') === 'true');
    (where === 'last' ? all[all.length - 1] : where === 'chosen' ? (chosen ?? all[0]) : all[0])?.focus();
  }

  function onToggleKey(e: KeyboardEvent) {
    if (open || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
    e.preventDefault();
    void openAt(e.key === 'ArrowDown' ? 'first' : 'last');
  }

  function onMenuKey(e: KeyboardEvent) {
    const all = rows();
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (at < 0 || !all.length) return;
    const go = (i: number) => { e.preventDefault(); all[(i + all.length) % all.length].focus(); };
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(all.length - 1);
    else if (e.key === 'Enter' || e.key === ' ') {
      // Said here rather than left to the button, so a held key never chooses twice.
      e.preventDefault();
      all[at].click();
    }
  }
</script>

<!-- `display: contents`: the pill sits in the panel's controls row beside Filter, and the open
     list takes a line of its own under that row (the parent's flex order), so opening it never
     pushes Filter down. -->
<div class="purpose" role="presentation" onkeydown={(e) => { if (e.key === 'Escape' && open) close(); }}>
  <button type="button" class="toggle" class:on={value !== null} aria-expanded={open} bind:this={toggle} onkeydown={onToggleKey} onclick={() => { if (open) open = false; else void openAt('chosen'); }}>
    {label}<svg class="caret" viewBox="0 0 12 12" width="11" height="11" aria-hidden="true"><path d="m2.5 4.5 3.5 3.5 3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
  </button>
  {#if open}
    <div class="menu">
      <h2 class="head">What are you here for?</h2>
      <div role="menu" aria-label="What are you here for?" tabindex="-1" bind:this={menu} onkeydown={onMenuKey}>
        <button type="button" role="menuitemradio" aria-checked={value === null} class="item" onclick={() => choose(null)}>
          <span class="ck" aria-hidden="true">{value === null ? '✓' : ''}</span>
          <span class="tx"><span class="label">{EVERYTHING.label}</span><span class="blurb">{EVERYTHING.blurb}</span></span>
        </button>
        {#each offered as p (p.id)}
          {@const count = counts[p.id] ?? 0}
          {@const there = elsewhere[p.id]}
          {#if count > 0}
            <button type="button" role="menuitemradio" aria-checked={value === p.id} class="item" onclick={() => choose(p.id)}>
              <span class="ck" aria-hidden="true">{value === p.id ? '✓' : ''}</span>
              <span class="tx"><span class="label">{p.label}</span><span class="blurb">{p.blurb}</span></span>
              <span class="count">{count}</span>
            </button>
          {:else}
            <div class="none">
              <div role="menuitemradio" aria-checked={value === p.id} aria-disabled="true" class="item disabled">
                <span class="ck" aria-hidden="true"></span>
                <span class="tx"><span class="label">{p.label} - none in {regionName} yet</span></span>
              </div>
              {#if there}
                <button type="button" class="region" onclick={() => { close(); onregion(there.regionId, p.id); }}>
                  {there.count} in {there.regionName}
                </button>
              {/if}
            </div>
          {/if}
        {/each}
      </div>
    </div>
  {/if}
</div>

<style>
  .purpose { display: contents; }

  /* The pill: outlined on the page for Everything, filled with the page's ink while a purpose
     is on. 32 px to look at, with 2 px above and below so it lines up with Filter's 36 px line. */
  .toggle {
    display: inline-flex; align-items: center; gap: 0.35rem; flex: none;
    min-height: 32px; margin: 2px 0; padding: 0 0.75rem;
    border: 0; border-radius: 999px; box-shadow: inset 0 0 0 1px var(--ks-page-outline);
    background: transparent; color: var(--ks-page-ink);
    font: inherit; font-size: var(--ks-text-sm); font-weight: 600; white-space: nowrap;
    transition: background-color 120ms ease, color 120ms ease;
  }
  .toggle.on { background: var(--ks-page-ink); color: var(--ks-page); box-shadow: none; }
  @media (hover: hover) { .toggle:not(.on):hover { background: color-mix(in srgb, currentColor 8%, transparent); } }
  .toggle:not(.on)[aria-expanded='true'] { background: color-mix(in srgb, currentColor 8%, transparent); }
  .toggle:not(.on):active { background: color-mix(in srgb, currentColor 14%, transparent); }
  .caret { flex: none; transition: transform 150ms ease; }
  .toggle[aria-expanded='true'] .caret { transform: rotate(180deg); }

  /* The open list: under the controls row, the panel's whole width. */
  .menu {
    order: 1; flex: 1 0 100%; box-sizing: border-box;
    margin: 0.25rem 0 0.6rem; padding: 4px;
    border: 1px solid var(--ks-page-line); border-radius: var(--ks-radius-row);
  }
  .head { margin: 6px 8px 4px; font-size: var(--ks-text-sm); font-weight: 600; color: var(--ks-page-muted); }
  .item {
    display: flex; gap: 0.4rem; align-items: center; width: 100%; box-sizing: border-box; min-height: 48px;
    padding: 6px 8px; border: 0; border-radius: calc(var(--ks-radius-row) - 4px); background: transparent;
    color: inherit; font: inherit; font-size: var(--ks-text-md); text-align: left;
  }
  @media (hover: hover) { button.item:hover { background: color-mix(in srgb, currentColor 8%, transparent); } }
  button.item:active { background: color-mix(in srgb, currentColor 14%, transparent); }
  button.item:focus-visible { outline-offset: -2px; }
  .item[aria-checked='true'] { background: color-mix(in srgb, currentColor 8%, transparent); }
  .ck { flex: none; width: 1rem; font-size: var(--ks-text-sm); }
  .tx { flex: 1; display: flex; flex-direction: column; gap: 1px; min-width: 0; }
  .label { font-weight: 600; }
  .blurb { font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
  .count { flex: none; font-variant-numeric: tabular-nums; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
  /* Disabled: exempt from the contrast minimum, and dimmed so it reads as not a choice. */
  .disabled { opacity: 0.62; cursor: default; }
  /* Where there is some: the line under the greyed row, on its text's left edge. */
  .region {
    display: inline-flex; align-items: center; min-height: 36px;
    margin: -6px 0 4px calc(8px + 1rem + 0.4rem); padding: 0;
    border: 0; background: none; font: inherit; font-size: var(--ks-text-md); font-weight: 600;
    color: var(--ks-accent-text); text-decoration: underline; text-underline-offset: 0.15em;
  }
  @media (hover: hover) { .region:hover { text-decoration-thickness: 2px; } }

  @media (pointer: coarse) {
    /* 44 px, and the same 2 px either side: the sheet gives Filter's line 48 px. */
    .toggle { min-height: 44px; padding: 0 0.9rem; }
    .region { min-height: 44px; }
  }
  @media (prefers-reduced-motion: reduce) {
    .toggle, .caret { transition: none; }
  }
</style>
