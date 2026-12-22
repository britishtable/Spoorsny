<script lang="ts">
  /** A route's closures and notices, from the notices file the site publishes (data/notices.ts). */
  import { activeNoticesFor, noticeState, type NoticeKind } from '../data/notices';
  import { localDate } from '../journal/store';

  let { routeId }: { routeId: string } = $props();

  const KIND: Record<NoticeKind, string> = { closed: 'Closed', restricted: 'Restricted', advice: 'Notice' };
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const day = (d: string) => { const [y, m, dd] = d.split('-').map(Number); return `${dd} ${MONTHS[m - 1]} ${y}`; };

  let list = $derived(activeNoticesFor($noticeState.file.notices, routeId, localDate()));
</script>

{#each list as n (n.id)}
  <div class="notice {n.kind}" role="note" data-testid="route-notice">
    <p class="kind">{KIND[n.kind]}{n.until ? ` until ${day(n.until)}` : ''}</p>
    <p>{n.text}</p>
    <p class="src">
      {#if n.sourceUrl}<a href={n.sourceUrl} rel="noopener" target="_blank">{n.source}</a>{:else}{n.source}{/if},
      checked {day(n.checked)}
    </p>
  </div>
{/each}

<style>
  .notice { margin: 0 0 0.75rem; padding: 0.5rem 0.75rem; border-left: 4px solid var(--ks-error); border-radius: 0 0.3rem 0.3rem 0;
    background: color-mix(in srgb, var(--ks-error) 8%, transparent); display: grid; gap: 0.2rem; }
  .notice.advice { border-left-color: var(--ks-page-outline); background: var(--ks-page-tonal); }
  p { margin: 0; }
  .kind { font-weight: 700; }
  .closed .kind, .restricted .kind { color: var(--ks-error); }
  .src { font-size: 0.85em; opacity: 0.8; }
  a { color: inherit; }
</style>
