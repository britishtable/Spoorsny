<script lang="ts">
  /** A hike or a route to follow in its list: its shape, its name and what it comes to, and the eye that puts its line on the map. */
  let { href, title, says, shape, line, busy, testid, onshow }: {
    href: string;
    title: string;
    /** What is said under the name, a line each. */
    says: string[];
    /** Its small drawing (library/shape.ts); null for none. */
    shape: string | null;
    /** What of it can go on the map; null when it has no line. `waiting`: its points are still to download. */
    line: { onMap: boolean; waiting: boolean } | null;
    /** Its line is being put on the map or taken off: the eye does nothing until it is. */
    busy: boolean;
    testid: string;
    onshow: (on: boolean) => void;
  } = $props();
</script>

<li data-testid={testid}>
  <a {href}>
    {#if shape}
      <svg class="shape" viewBox="0 0 54 54" aria-hidden="true"><path d={shape} /></svg>
    {:else}
      <!-- No line, or none here yet: a plain mark in its place. -->
      <svg class="shape none" viewBox="0 0 54 54" aria-hidden="true"><path d="M27 37s-8-7.2-8-12.6a8 8 0 0 1 16 0C35 29.8 27 37 27 37z" /><circle cx="27" cy="24.4" r="2.6" /></svg>
    {/if}
    <span class="text">
      <span class="title">{title}</span>
      {#each says as said, i (i)}<span class="line">{said}</span>{/each}
    </span>
  </a>
  {#if line}
    <button type="button" class="eye" aria-label="Show {title} on the map" aria-pressed={line.onMap} disabled={line.waiting} aria-busy={busy}
      onclick={() => { if (!busy) onshow(!line.onMap); }}>
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></svg>
    </button>
  {/if}
</li>

<style>
  li { display: flex; align-items: center; gap: 0.5rem; padding: 0.35rem 0; }
  a {
    flex: 1; min-width: 0; display: flex; align-items: center; gap: 0.75rem; padding: 0.25rem 0;
    border-radius: var(--ks-radius-row); color: inherit; text-decoration: none;
  }
  @media (hover: hover) { a:hover .title { text-decoration: underline; text-underline-offset: 2px; } }
  a:focus-visible, .eye:focus-visible { outline: 2px solid var(--ks-focus); outline-offset: 2px; }
  /* A small piece of map: light in either scheme, so that the line's green is read on it. */
  .shape { flex: none; width: 54px; height: 54px; border-radius: var(--ks-radius-row); background: var(--ks-chip); }
  .shape * { fill: none; stroke: var(--ks-accent-fill); stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; }
  .shape.none * { stroke: var(--ks-muted); stroke-width: 1.8; opacity: 0.6; }
  .text { flex: 1; min-width: 0; display: grid; gap: 0.1rem; }
  .title { font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
  .line { font-size: var(--ks-text-sm); line-height: 1.35; color: var(--ks-page-muted); font-variant-numeric: tabular-nums; }
  .eye {
    flex: none; display: grid; place-items: center; width: 44px; height: 44px; padding: 0; border: 0; border-radius: 50%;
    background: transparent; color: var(--ks-page-muted); cursor: pointer;
  }
  .eye svg * { fill: none; stroke: currentColor; stroke-width: 2; stroke-linejoin: round; }
  @media (hover: hover) { .eye:hover:not(:disabled) { background: var(--ks-page-tonal); } }
  .eye[aria-pressed='true'], .eye[aria-pressed='true']:hover:not(:disabled) { background: var(--ks-accent-fill); color: #fff; }
  .eye:disabled { opacity: 0.4; cursor: default; }
</style>
