<script lang="ts">
  /**
   * The end of a hike under way, however it was started: who sees it, asked before it is saved, or thrown
   * away. Until one is answered the hike is still going, and a hike still going is shown to nobody.
   */
  import { onMount, tick } from 'svelte';
  import { base } from '$app/paths';
  import type { Visibility } from '$lib/data/types';
  import { whoSees } from '$lib/friends/own-hikes';
  import { recordingOf } from '$lib/hike/recording';
  import { discardHike, finishAnyHike } from '$lib/hike/session.svelte';
  import { hikes, isLocked, newHikeVisibility, SHARE_WITH, viewer } from '$lib/journal/store';
  import { closeOnBack } from '$lib/native/back';

  let { hikeId, at, start = 'finish', onfinished, ondiscarded, onclose }: {
    hikeId: string;
    /** When it ended (ISO), if the hiker said; otherwise now. */
    at?: string;
    /** Open on the question of discarding it. */
    start?: 'finish' | 'discard';
    onfinished: (hikeId: string, done: Awaited<ReturnType<typeof finishAnyHike>>) => void;
    ondiscarded: () => void;
    onclose: () => void;
  } = $props();

  let hike = $derived($hikes.get(hikeId) ?? null);
  let locked = $derived(!!hike && isLocked(hike, $viewer));
  // Chosen here; else as chosen for this hike while it was going; else the account's default, which may still be on its way.
  let picked = $state<Visibility | null>(null);
  let choice = $derived<Visibility>(picked ?? (hike?.shareConfirmed ? hike.visibility : $newHikeVisibility));

  // svelte-ignore state_referenced_locally
  let step = $state(start);
  let line = $derived(step === 'discard' && hike ? recordingOf(hike) : 'none');
  let busy = $state(false);
  let problem = $state('');
  let dialog = $state<HTMLDialogElement>();
  let title = $state<HTMLElement>();

  async function to(next: 'finish' | 'discard'): Promise<void> {
    step = next;
    problem = '';
    await tick();
    title?.focus();
  }
  function back(): void {
    if (busy) return;
    if (step === 'discard' && start === 'finish') void to('finish');
    else onclose();
  }
  onMount(() => {
    const d = dialog!;
    if (typeof d.showModal === 'function') d.showModal();
    else d.setAttribute('open', '');
    title?.focus();
    return closeOnBack(back);
  });

  async function save(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (busy) return;
    busy = true;
    problem = '';
    try {
      onfinished(hikeId, await finishAnyHike(hikeId, { visibility: locked ? 'PRIVATE' : choice, at }));
    } catch (err) {
      console.warn('hike: finish', err);
      problem = "Couldn't finish the hike. It's still going: try again.";
    } finally {
      busy = false;
    }
  }
  async function discard(): Promise<void> {
    if (busy) return;
    busy = true;
    problem = '';
    try {
      await discardHike(hikeId);
      ondiscarded();
    } catch (err) {
      console.warn('hike: discard', err);
      problem = "Couldn't discard the hike. It's still going: try again.";
    } finally {
      busy = false;
    }
  }
</script>

<dialog bind:this={dialog} class="end" aria-labelledby="eh-title" oncancel={(e) => { e.preventDefault(); back(); }}>
  {#if step === 'finish'}
    <form onsubmit={save}>
      <h2 id="eh-title" tabindex="-1" bind:this={title}>Finish this hike?</h2>
      {#if locked}
        <p>You're signed out of the account this hike is saved to, so only you will see it. Sign in to share it or to discard it.</p>
      {:else}
        <p class="label" id="eh-who">Who can see it</p>
        <div class="ks-choice" role="radiogroup" aria-labelledby="eh-who">
          {#each Object.entries(SHARE_WITH) as [v, label] (v)}
            <label><input type="radio" name="eh-who" value={v} checked={choice === v} onchange={() => (picked = v as Visibility)} />{label}</label>
          {/each}
        </div>
        <p class="about">{whoSees(choice, { signedOut: $viewer === null })}{' '}Your default is {SHARE_WITH[$newHikeVisibility]}.</p>
      {/if}
      {#if problem}<p class="error" role="alert">{problem}</p>{/if}
      <button type="submit" class="ks-btn ks-btn-primary ks-btn-wide" disabled={busy}>{busy ? 'Saving…' : 'Save hike'}</button>
      <button type="button" class="ks-btn ks-btn-wide" disabled={busy} onclick={onclose}>Keep hiking</button>
      {#if !locked}<button type="button" class="ks-btn ks-btn-quiet ks-btn-danger ks-btn-wide" disabled={busy} onclick={() => void to('discard')}>Discard this hike</button>{/if}
    </form>
  {:else}
    <div class="step">
      <h2 id="eh-title" tabindex="-1" bind:this={title}>Discard this hike?</h2>
      {#if locked}
        <p>This hike is saved to an account you're signed out of. <a href="{base}/account">Sign in</a> to discard it.</p>
      {:else}
        <p>{line === 'own' ? 'The hike and the line recorded for it will be lost.' : 'The hike will be lost.'} You can't undo this.</p>
        {#if line === 'other'}<p>The recording on the map isn't only this hike's, so it's kept for you to save or clear.</p>{/if}
        <p>Photos you took and spots you marked stay on your phone.</p>
      {/if}
      {#if problem}<p class="error" role="alert">{problem}</p>{/if}
      {#if !locked}<button type="button" class="ks-btn ks-btn-wide sure" disabled={busy} onclick={() => void discard()}>{busy ? 'Discarding…' : 'Discard hike'}</button>{/if}
      <button type="button" class="ks-btn ks-btn-wide" disabled={busy} onclick={back}>{start === 'finish' ? 'Go back' : 'Keep hiking'}</button>
    </div>
  {/if}
</dialog>

<style>
  /* At the bottom of the screen, under the thumb. */
  .end {
    width: 100%; max-width: 30rem; max-height: calc(100dvh - 2rem); overflow-y: auto; box-sizing: border-box;
    margin: auto auto 0; padding: 1.1rem 1rem calc(1rem + env(safe-area-inset-bottom, 0px)); border: 0;
    border-radius: var(--ks-radius-card) var(--ks-radius-card) 0 0; background: var(--ks-page); color: var(--ks-page-ink);
  }
  .end::backdrop { background: rgb(12 20 16 / 0.5); }
  form, .step { display: grid; gap: 0.75rem; }
  h2 { margin: 0; font-size: var(--ks-text-lg); line-height: 1.25; }
  h2:focus { outline: none; }
  p { margin: 0; line-height: 1.4; }
  .label { font-weight: 600; }
  .about { font-size: var(--ks-text-md); color: var(--ks-page-muted); }
  .ks-choice { display: flex; }
  .ks-choice label { flex: 1; justify-content: center; min-height: 48px; padding: 0 0.4rem; text-align: center; }
  .error { color: var(--ks-error); }
  .sure, .sure:hover:not(:disabled), .sure:active:not(:disabled) { background: var(--ks-danger-fill); color: #fff; }
</style>
