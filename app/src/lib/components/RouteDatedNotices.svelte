<script lang="ts">
  import { noticeDate, noticeLabel, type RouteNotice } from '../data/route-notices';
  // Notices on a route, closures first: each by its date, in its source's words, with the source and
  // the day it was last read. A closure is set apart as a warning is; any other notice as a caveat.
  let { notices, today = new Date() }: { notices: RouteNotice[]; today?: Date } = $props();
</script>

{#each notices as n}
  {@const label = noticeLabel(n, today)}
  <div class="notice" class:closure={n.kind === 'closure'} role="note" aria-label={label}>
    <p class="head">{label}</p>
    <p class="text">{n.text}</p>
    <p class="from">From <a href={n.source.url} target="_blank" rel="noopener">{n.source.title}</a>, checked {noticeDate(n.checked)}</p>
  </div>
{/each}

<style>
  .notice {
    margin: 0 0 0.75rem; padding: 0.5rem 0.75rem; border-left: 3px solid var(--ks-caveat);
    background: color-mix(in srgb, var(--ks-caveat) 8%, transparent); border-radius: 0 6px 6px 0;
  }
  .notice.closure { border-left-color: var(--ks-error); background: color-mix(in srgb, var(--ks-error) 8%, transparent); }
  .notice p { margin: 0; line-height: 1.45; }
  .head { font-weight: 700; color: var(--ks-caveat); }
  .closure .head { color: var(--ks-error); }
  .text { margin: 0.2rem 0 !important; font-size: 0.92rem; }
  .from { font-size: 0.85rem; color: var(--ks-page-muted); }
</style>
