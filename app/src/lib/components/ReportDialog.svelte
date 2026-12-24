<script lang="ts">
  /**
   * Report a person, a hike, a review or a photo. A modal dialog: focus starts on the first reason, Escape closes it,
   * and whoever opened it puts focus back. The person reported is never told who reported them.
   */
  import { onMount, tick } from 'svelte';
  import { BLOCK_REMOVES, blockPerson, FriendsError, REPORT_REASONS, reportContent, type ReportReason, type ReportTarget } from '$lib/friends/friends';

  const NOTE_MAX = 1000;
  const COUNTER_FROM = 900;

  let { target, blockUserId, onclose, onsent }: {
    target: ReportTarget;
    /** When given, the dialog offers to block this person along with the report. */
    blockUserId?: string;
    onclose: () => void;
    /** Called once the report has gone through; `blocked` says whether they were blocked too. */
    onsent?: (result: { blocked: boolean }) => void;
  } = $props();

  // For a photo, the reason that is most often the one comes first.
  let reasons = $derived(target.type === 'PHOTO'
    ? [...REPORT_REASONS.filter((r) => r.value === 'PHOTO'), ...REPORT_REASONS.filter((r) => r.value !== 'PHOTO')]
    : REPORT_REASONS);

  let dialog = $state<HTMLDialogElement>();
  let reason = $state<ReportReason | null>(null);
  let note = $state('');
  let alsoBlock = $state(false);
  let sending = $state(false);
  let sent = $state(false);
  let problem = $state<string | null>(null);

  onMount(() => {
    const d = dialog;
    if (!d) return;
    // A browser without <dialog> modal support still shows it, just not as a modal.
    if (typeof d.showModal === 'function') d.showModal();
    else d.setAttribute('open', '');
    d.querySelector<HTMLElement>('input[type="radio"]')?.focus();
    return () => { if (typeof d.close === 'function' && d.open) d.close(); };
  });

  const message = (e: unknown) => (e instanceof FriendsError ? e.message : 'Something went wrong. Try again.');

  async function send() {
    if (!reason || sending) return;
    sending = true;
    problem = null;
    try {
      await reportContent(target, reason, note);
    } catch (e) {
      problem = message(e);
      sending = false;
      return;
    }
    let blocked = false;
    if (alsoBlock && blockUserId) {
      try {
        await blockPerson(blockUserId);
        blocked = true;
      } catch (e) {
        // The report is in; only the block did not go through.
        problem = message(e);
      }
    }
    sent = true;
    sending = false;
    // The Send button is gone: keep focus inside the dialog, on the way out.
    await tick();
    dialog?.querySelector<HTMLElement>('.acts button')?.focus();
    onsent?.({ blocked });
  }

  // While a report is on its way the dialog stays: closing it then would lose what happens next
  // (the thanks, the block, the review leaving the list).
  function close() {
    if (!sending) onclose();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close();
  }
</script>

<dialog bind:this={dialog} class="report" aria-labelledby="report-title" {onkeydown} oncancel={(e) => { e.preventDefault(); close(); }}>
  <h2 id="report-title">Report {target.label}</h2>
  {#if sent}
    <p class="thanks" role="status">Thanks. We'll look at this. They won't be told who reported it.</p>
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}
    <div class="acts"><button type="button" class="ks-btn ks-btn-primary" onclick={onclose}>Done</button></div>
  {:else}
    <fieldset>
      <legend>Why are you reporting this?</legend>
      {#each reasons as r (r.value)}
        <label class="choice"><input type="radio" name="report-reason" value={r.value} bind:group={reason} /> <span>{r.label}</span></label>
      {/each}
    </fieldset>
    <label class="note">
      <span>Anything we should know? (optional)</span>
      <textarea rows="3" maxlength={NOTE_MAX} bind:value={note}></textarea>
      {#if note.length >= COUNTER_FROM}<span class="count">{note.length} of 1,000</span>{/if}
    </label>
    {#if blockUserId}
      <label class="choice"><input type="checkbox" bind:checked={alsoBlock} /> <span>Also block this person</span></label>
      {#if alsoBlock}<p class="what" role="status">{BLOCK_REMOVES}</p>{/if}
    {/if}
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}
    <div class="acts">
      <button type="button" class="ks-btn ks-btn-quiet" disabled={sending} onclick={close}>Cancel</button>
      <button type="button" class="ks-btn ks-btn-primary" disabled={!reason || sending} onclick={() => void send()}>Send report</button>
    </div>
  {/if}
</dialog>

<style>
  .report {
    width: min(26rem, calc(100vw - 2rem)); max-height: calc(100dvh - 2rem); overflow-y: auto; box-sizing: border-box;
    padding: 1.1rem 1rem; border: 0; border-radius: var(--ks-radius-card); background: var(--ks-surface); color: var(--ks-ink);
  }
  .report::backdrop { background: rgba(0, 0, 0, 0.5); }
  .report[open] { display: grid; gap: 0.9rem; }
  h2 { margin: 0; font-size: var(--ks-text-lg); line-height: 1.25; overflow-wrap: anywhere; }
  fieldset { margin: 0; padding: 0; border: 0; display: grid; gap: 0.2rem; }
  legend { padding: 0; margin-bottom: 0.3rem; font-weight: 600; }
  .choice { display: flex; align-items: center; gap: 0.6rem; min-height: 44px; }
  .choice input { width: 1.2rem; height: 1.2rem; flex: none; }
  .note { display: grid; gap: 0.35rem; font-weight: 600; }
  textarea { font: inherit; font-weight: 400; padding: 0.5rem; border-radius: var(--ks-radius-row); border: 1px solid var(--ks-chip); background: var(--ks-page-raised, inherit); color: inherit; resize: vertical; }
  .count { justify-self: end; font-size: var(--ks-text-sm); font-weight: 400; color: var(--ks-page-muted); }
  .what { margin: -0.5rem 0 0; line-height: 1.4; }
  .thanks { margin: 0; line-height: 1.4; }
  .error { margin: 0; color: var(--ks-error); font-size: var(--ks-text-md); }
  .acts { display: flex; gap: 0.6rem; justify-content: flex-end; }
</style>
