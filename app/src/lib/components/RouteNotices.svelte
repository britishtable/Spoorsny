<script lang="ts">
  /**
   * A route's closures and notices, from the notices file the site publishes (data/notices.ts),
   * closures first: each by its own date, in its source's words, with the source and the day it was
   * last read. A closure or restriction is set apart as a warning is; a guide's note or a report as a caveat.
   */
  import { activeNoticesFor, noticeLabel, noticeState } from '../data/notices';
  import { localDate } from '../journal/store';

  let { routeId }: { routeId: string } = $props();

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = (d: string) => { const [y, m, dd] = d.split('-').map(Number); return `${dd} ${MONTHS[m - 1]} ${y}`; };

  let list = $derived(activeNoticesFor($noticeState.file.notices, routeId, localDate()));
</script>

{#each list as n (n.id)}
  {@const label = noticeLabel(n)}
  <div class="notice {n.kind}" role="note" aria-label={label} data-testid="route-notice">
    <p class="kind">{label}</p>
    {#if n.until || n.expectedUntil}
      <p class="when">
        {#if n.until}Until {day(n.until)}{:else}From {day(n.from)}, expected to end {day(n.expectedUntil!)}{/if}
      </p>
    {/if}
    <p>{n.text}</p>
    <p class="src">
      From {#if n.sourceUrl}<a href={n.sourceUrl} rel="noopener" target="_blank">{n.sourceTitle ?? n.source}</a>{:else}{n.sourceTitle ?? n.source}{/if},
      checked {day(n.checked)}
    </p>
  </div>
{/each}

<style>
  .notice { margin: 0 0 0.75rem; padding: 0.5rem 0.75rem; border-left: 4px solid var(--ks-error); border-radius: 0 0.3rem 0.3rem 0;
    background: color-mix(in srgb, var(--ks-error) 8%, transparent); display: grid; gap: 0.2rem; }
  .notice.advice { border-left-color: var(--ks-page-outline); background: var(--ks-page-tonal); }
  .notice.guide, .notice.report { border-left-color: var(--ks-caveat); background: color-mix(in srgb, var(--ks-caveat) 8%, transparent); }
  p { margin: 0; line-height: 1.45; }
  .kind { font-weight: 700; }
  .closed .kind, .restricted .kind { color: var(--ks-error); }
  .guide .kind, .report .kind { color: var(--ks-caveat); }
  .when { font-size: var(--ks-text-md); }
  .src { font-size: var(--ks-text-sm); opacity: 0.8; }
  a { color: inherit; }
</style>
