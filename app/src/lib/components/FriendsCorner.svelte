<script lang="ts">
  /**
   * The way to Friends, in the map's corner: green and a little larger than the bar's other
   * buttons, with the number of new things on it.
   */
  import { base } from '$app/paths';
  import { badgeText, cornerName, friendsNew } from '$lib/friends/corner';

  const badge = $derived(badgeText($friendsNew));
</script>

<a class="corner ks-hit" href="{base}/friends" aria-label={cornerName($friendsNew)}>
  <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">
    <circle cx="9" cy="8.5" r="3.3" />
    <path d="M2.5 19.5c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6z" />
    <g opacity="0.7">
      <circle cx="17" cy="9.5" r="2.6" />
      <path d="M16.6 13.6c3 .1 5 2.1 5 5.9h-4.3c0-2.3-.3-4.3-.7-5.9z" />
    </g>
  </svg>
  {#if badge}<span class="badge" aria-hidden="true">{badge}</span>{/if}
</a>

<style>
  .corner {
    position: relative; flex: none; display: grid; place-items: center; width: 48px; height: 48px;
    border-radius: 50%; background: var(--ks-accent-fill); color: #fff;
    box-shadow: 0 3px 14px rgb(12 20 16 / 0.28); transition: background-color 120ms ease;
  }
  @media (hover: hover) { .corner:hover { background: var(--ks-accent-fill-strong); } }
  .corner:active { background: var(--ks-accent-fill-strong); }
  /* Sized by its text, so it grows with Larger text. */
  .badge {
    position: absolute; top: -5px; right: -5px; box-sizing: border-box; display: grid; place-items: center;
    min-width: 1.65em; height: 1.65em; padding: 0 0.3em; border: 2px solid var(--ks-surface); border-radius: 999px;
    background: var(--ks-mark); color: var(--ks-ink);
    font-size: var(--ks-text-xs); font-weight: 700; line-height: 1; font-variant-numeric: tabular-nums;
  }
  @media (prefers-reduced-motion: reduce) { .corner { transition: none; } }
</style>
