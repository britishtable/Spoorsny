<script lang="ts">
  import { base } from '$app/paths';
  import { page } from '$app/state';
  import { activeHike } from '../journal/store';
  import { hikeSession } from '../hike/session.svelte';
  import { premiumAnswer } from '../premium/entitlement';
  import { BUYING } from '../premium/store';
  import { noticeFor } from '../premium/words';

  // Said once for each thing that happens, and only off the map: never at start-up, on a hike, or on the
  // page that says it already. Opening that page, or closing this, is the end of it.
  const KEY = 'spoorsny.premiumNotice';
  const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  let closed = $state(read());
  let notice = $derived(BUYING ? noticeFor($premiumAnswer, Date.now()) : null);
  let quiet = $derived(page.route?.id === '/' || $activeHike !== null || $hikeSession !== null);
  let shown = $derived(notice !== null && notice.key !== closed && !quiet && page.route?.id !== '/premium');

  function close(key: string | null) {
    closed = key;
    try { if (key) localStorage.setItem(KEY, key); else localStorage.removeItem(KEY); } catch { /* said again next time */ }
  }
  $effect(() => {
    if (notice && page.route?.id === '/premium') close(notice.key);
    // The payment went through: another one failing later is news again.
    else if (!notice && closed !== null && $premiumAnswer?.state === 'ACTIVE') close(null);
  });
</script>

{#if shown && notice}
  <div class="notice" role="status">
    <p>{notice.text} <a href="{base}/premium">See your Premium</a></p>
    <button type="button" class="ks-btn ks-btn-small" onclick={() => close(notice!.key)}>Close</button>
  </div>
{/if}

<style>
  .notice { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; padding: 0.6rem 1rem; background: var(--ks-page-tonal); color: var(--ks-page-ink); }
  p { margin: 0; line-height: 1.4; }
  a { color: inherit; font-weight: 600; text-underline-offset: 2px; }
  .ks-btn { background: var(--ks-page-raised); flex: none; }
</style>
