<script lang="ts">
  /** Says a purpose is on, and leaves it. Positioned by its parent, not by itself. */
  let { label, onclear }: { label: string; onclear: () => void } = $props();
</script>

<span class="chip">
  <span class="text">{label}</span>
  <button type="button" class="clear" aria-label="Leave {label}, show everything" onclick={onclear}>×</button>
</span>

<style>
  /* Map chrome, so it ignores the page's scheme as the toolbar does. Filled with the chrome's
     ink, as the toolbar's own buttons are while pressed: a mode is on. */
  .chip {
    display: inline-flex; align-items: center; gap: 2px; height: 36px; box-sizing: border-box;
    padding: 0 2px 0 14px; border-radius: 999px;
    background: var(--ks-ink); color: var(--ks-surface); box-shadow: var(--ks-shadow-control);
    font-size: var(--ks-text-sm); font-weight: 600; white-space: nowrap;
  }
  .clear {
    position: relative; display: grid; place-items: center; width: 32px; height: 32px; padding: 0;
    border: 0; border-radius: 50%; background: transparent; color: inherit;
    font: inherit; font-size: var(--ks-text-lg); font-weight: 400; line-height: 1;
    transition: background-color 120ms ease;
  }
  @media (hover: hover) { .clear:hover { background: color-mix(in srgb, var(--ks-surface) 16%, transparent); } }
  .clear:active { background: color-mix(in srgb, var(--ks-surface) 24%, transparent); }
  /* The ring inside the button, on the ink (3.1:1), not outside it over whatever map is there. */
  .clear:focus-visible { outline-offset: -3px; }
  /* 32 px to look at, 44 px to hit. */
  @media (pointer: coarse) { .clear::after { content: ''; position: absolute; inset: -6px; border-radius: 50%; } }
  @media (prefers-reduced-motion: reduce) { .clear { transition: none; } }
</style>
