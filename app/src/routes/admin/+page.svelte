<script lang="ts">
  /**
   * The admins' list of reports, and Premium given by hand. Not linked from anywhere. It holds no secrets: the server decides who may
   * read it, and answers anyone else with a 403. The role kept on the phone only chooses what to show first.
   */
  import { untrack } from 'svelte';
  import { loadAccountSettings, session } from '$lib/account/session';
  import { FriendsError, REPORT_REASONS } from '$lib/friends/friends';
  import { loadReports, resolveReport, type AdminReport } from '$lib/friends/admin';
  import AdminPremium from '$lib/components/AdminPremium.svelte';

  const NOT_ADMIN = "This page is for Spoorsny's admins.";
  const WHAT: Record<string, string> = { USER: 'Person', HIKE: 'Hike', VISIT: 'Visit', PHOTO: 'Photo', COMMENT: 'Comment' };
  const OUTCOME: Record<string, string> = { HIDDEN: 'Hidden', DISMISSED: 'Dismissed', PICTURE_REMOVED: 'Picture removed' };
  const reasonWords = (r: string) => REPORT_REASONS.find((x) => x.value === r)?.label ?? r;
  const when = (iso: string) => new Date(iso).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' });
  const newestFirst = (a: AdminReport, b: AdminReport) => Date.parse(b.createdAt) - Date.parse(a.createdAt);

  // Whether the server has had its say on the role: only then is a non-admin told so.
  let roleChecked = $state(false);
  $effect(() => {
    const id = $session?.id;
    untrack(() => { roleChecked = false; });
    if (!id) return;
    void loadAccountSettings().finally(() => { roleChecked = true; });
  });

  let denied = $state(false);
  let open = $state<AdminReport[] | null>(null);
  let resolved = $state<AdminReport[] | null>(null);
  let showResolved = $state(false);
  let problem = $state<string | null>(null);
  let busy = $state(false);

  function fail(e: unknown) {
    if (e instanceof FriendsError && e.status === 403) denied = true;
    else problem = e instanceof FriendsError ? e.message : 'Something went wrong. Try again.';
  }

  /** True when the list has never loaded and the last try failed: then "Try again" stands in for "Loading…". */
  let openFailed = $state(false);
  async function loadOpen() {
    try {
      open = (await loadReports(true)).sort(newestFirst);
      openFailed = false;
    } catch (e) {
      if (open === null) openFailed = true;
      fail(e);
    }
  }
  function retry() {
    openFailed = false;
    problem = null;
    void loadOpen();
  }
  async function loadResolved() {
    try { resolved = (await loadReports(false)).sort(newestFirst); } catch (e) { fail(e); }
  }

  let isAdmin = $derived($session?.role === 'ADMIN');
  $effect(() => {
    if (!isAdmin) return;
    untrack(() => { denied = false; problem = null; openFailed = false; void loadOpen(); });
  });
  $effect(() => {
    if (isAdmin && showResolved) untrack(() => void loadResolved());
  });

  async function resolve(r: AdminReport, action: 'hide' | 'dismiss' | 'unhide' | 'remove-picture') {
    if (busy) return;
    busy = true;
    problem = null;
    try {
      await resolveReport(r.id, action);
      if (action === 'unhide') {
        await Promise.all([loadOpen(), loadResolved()]);
      } else {
        open = (open ?? []).filter((x) => x.id !== r.id);
        if (showResolved) await loadResolved();
      }
    } catch (e) {
      fail(e);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head><title>Reports · Spoorsny</title></svelte:head>

{#snippet card(r: AdminReport, isOpen: boolean)}
  <li>
    <p class="who">Reported by <strong>{r.reporterName}</strong>{' '}<time datetime={r.createdAt}>{when(r.createdAt)}</time></p>
    <p class="what">{WHAT[r.targetType] ?? r.targetType}{' '}by <strong>{r.targetUserName}</strong></p>
    <p class="reason">{reasonWords(r.reason)}</p>
    {#if r.note}<p class="note">{r.note}</p>{/if}
    {#if r.photoThumbUrl}<img class="thumb" src={r.photoThumbUrl} alt="What was reported" loading="lazy" />{/if}
    {#if r.avatarUrl}<img class="thumb" src={r.avatarUrl} alt="{r.targetUserName}'s picture" loading="lazy" referrerpolicy="no-referrer" />{/if}
    {#if r.excerpt}<p class="excerpt">{r.excerpt}</p>{/if}
    <p class="ks-muted count">{r.reportsOnTarget} {r.reportsOnTarget === 1 ? 'report' : 'reports'} on this</p>
    {#if isOpen}
      <div class="acts">
        <button type="button" class="ks-btn ks-btn-small ks-btn-danger" disabled={busy} onclick={() => void resolve(r, 'hide')}>Hide</button>
        <button type="button" class="ks-btn ks-btn-small" disabled={busy} onclick={() => void resolve(r, 'dismiss')}>Dismiss</button>
        {#if r.avatarUrl}<button type="button" class="ks-btn ks-btn-small" disabled={busy} onclick={() => void resolve(r, 'remove-picture')}>Remove picture</button>{/if}
      </div>
    {:else}
      <p class="resolution">{OUTCOME[r.resolution ?? ''] ?? r.resolution}{#if r.resolvedAt}{' '}<time datetime={r.resolvedAt}>{when(r.resolvedAt)}</time>{/if}</p>
      {#if r.resolution === 'HIDDEN'}
        <div class="acts"><button type="button" class="ks-btn ks-btn-small" disabled={busy} onclick={() => void resolve(r, 'unhide')}>Unhide</button></div>
      {/if}
    {/if}
  </li>
{/snippet}

<div class="ks-page">
  <h1>Reports</h1>
  {#if denied || !$session || (!isAdmin && roleChecked)}
    <p>{NOT_ADMIN}</p>
  {:else if !isAdmin}
    <p class="ks-muted" role="status">Loading…</p>
  {:else}
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}
    <label class="toggle"><input type="checkbox" bind:checked={showResolved} /> <span>Show resolved</span></label>
    {#if open === null && openFailed}
      <button type="button" class="ks-btn" onclick={retry}>Try again</button>
    {:else if open === null}
      <p class="ks-muted" role="status">Loading…</p>
    {:else if open.length === 0}
      <p class="ks-muted">No open reports.</p>
    {:else}
      <ul class="ks-group reports" aria-label="Open reports">{#each open as r (r.id)}{@render card(r, true)}{/each}</ul>
    {/if}
    {#if showResolved && resolved}
      <h2 class="ks-group-title">Resolved</h2>
      {#if resolved.length}
        <ul class="ks-group reports" aria-label="Resolved reports">{#each resolved as r (r.id)}{@render card(r, false)}{/each}</ul>
      {:else}
        <p class="ks-muted">Nothing resolved yet.</p>
      {/if}
    {/if}
    <AdminPremium ondenied={() => (denied = true)} />
  {/if}
</div>

<style>
  .toggle { display: flex; align-items: center; gap: 0.6rem; min-height: 44px; margin-bottom: 0.5rem; }
  .reports { margin: 0; padding: 0; list-style: none; }
  li { display: grid; gap: 0.3rem; }
  p { margin: 0; overflow-wrap: anywhere; }
  .reason { font-weight: 600; }
  .note, .excerpt { white-space: pre-wrap; max-width: 65ch; }
  .excerpt { padding-left: 0.6rem; border-left: 3px solid var(--ks-chip); }
  .thumb { width: 8rem; height: 8rem; object-fit: cover; border-radius: var(--ks-radius-row); background: var(--ks-chip); }
  .count { font-size: var(--ks-text-md); }
  .acts { display: flex; gap: 0.6rem; margin-top: 0.3rem; }
  .error { color: var(--ks-error); }
</style>
