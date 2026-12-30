<script lang="ts">
  /**
   * The end of a hike under way, however it was started: who sees it, asked before it is saved, or thrown
   * away. Until one is answered the hike is still going, and a hike still going is shown to nobody.
   */
  import { onMount, tick, untrack } from 'svelte';
  import { base } from '$app/paths';
  import type { Visibility } from '$lib/data/types';
  import { whoSees } from '$lib/friends/own-hikes';
  import { recordingOf, recordingOwner, withoutLine } from '$lib/hike/recording';
  import { discardHike, finishAnyHike, HikeFinishedError, leaveHike } from '$lib/hike/session.svelte';
  import { hikes, isLocked, newHikeVisibility, SHARE_WITH, viewer, visibilityOf } from '$lib/journal/store';
  import { closeOnBack } from '$lib/native/back';
  import { NATIVE } from '$lib/native/flag';
  import { TrackNotReadError, trackReady, trackState } from '$lib/track/recorder';
  import { HIKE_LATER } from '$lib/tracks/save-recording';
  import { EndsChoice } from '$lib/hike/ends-choice.svelte';
  import { endsOf } from '$lib/hike/ends-nearby';
  import HideEndsSwitch from './HideEndsSwitch.svelte';
  import RouteFirstSwitch from './RouteFirstSwitch.svelte';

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
  // Chosen here; else as this hike is already shared, once finished or chosen while it was going; else the account's default, which may still be on its way.
  let picked = $state<Visibility | null>(null);
  let choice = $derived<Visibility>(picked ?? (hike && (hike.shareConfirmed || hike.finishedAt !== null) ? visibilityOf(hike) : $newHikeVisibility));

  // svelte-ignore state_referenced_locally
  let step = $state<'finish' | 'discard' | 'kept' | 'later'>(start);
  /** Finished, with its recording still to become a hike: told before the hiker goes on. */
  let done: Awaited<ReturnType<typeof finishAnyHike>> | null = null;
  function goOn(): void {
    const was = done;
    done = null;
    if (was) onfinished(hikeId, was);
  }
  let line = $derived(step !== 'finish' && hike ? recordingOf(hike) : 'none');
  let busy = $state(false);
  let problem = $state('');
  /** Finished already, by a try that could not save everything or on another phone: only who sees it is left to ask. */
  let over = $derived(!busy && hike !== null && hike.finishedAt !== null);
  const NO_LINE = {
    nothing: 'This hike will be saved without a line.',
    kept: 'This hike will be saved without a line, and the recording on the map stays there for you to save as a hike or clear.',
    apart: 'This hike will be saved without a line, and what was recorded is saved as a separate hike that only you can see.'
  };
  /** Said before it is saved, in the app: the website has no recorder. As it was asked about, while saving empties the recorder. */
  let noLine = $state<keyof typeof NO_LINE | null>(null);
  /** It is known to be saved with its line, or was. */
  let hasLine = $state(false);
  let routeFirst = $state(untrack(() => hike?.routeFirst ?? false));
  const ends = new EndsChoice(() => hike?.hideEnds ?? false);
  /** Saved before the recorder was read, which then had its line: how others see it is asked first. */
  let lineFound = $state(false);
  let recorded = $derived({ segments: [$trackState.points.map((p): [number, number, null, null] => [p.lon, p.lat, null, null])] });
  let canLead = $derived(hasLine && !locked && choice !== 'PRIVATE');
  /** What is on the recorder is known only once it has been read, a moment after the app opens. */
  let recorder = $state<'unread' | 'read' | 'unreadable'>('unread');
  const reading = NATIVE ? trackReady().then(() => { recorder = 'read'; }, () => { recorder = 'unreadable'; }) : null;
  $effect.pre(() => {
    const track = $trackState;
    // Unreadable, a hike that was never recorded still has no line; of one that was, nothing is known.
    const known = recorder === 'read' || (recorder === 'unreadable' && recordingOwner() !== hikeId);
    if (busy) return;
    noLine = NATIVE && known && hike && !over ? withoutLine(hike, track, { earlier: at !== undefined, locked }) : null;
    hasLine = !!hike && (hike.trackId !== null || (NATIVE && recorder === 'read' && !over && noLine === null));
  });
  let dialog = $state<HTMLDialogElement>();
  let title = $state<HTMLElement>();

  async function to(next: typeof step): Promise<void> {
    step = next;
    problem = '';
    await tick();
    title?.focus();
  }
  function back(): void {
    if (step === 'later') return goOn();
    if (busy) return;
    if (step === 'discard' && start === 'finish') void to('finish');
    else close();
  }
  function close(): void {
    if (over) void leaveHike(hikeId);
    onclose();
  }
  onMount(() => {
    const d = dialog!;
    if (typeof d.showModal === 'function') d.showModal();
    else d.setAttribute('open', '');
    title?.focus();
    return closeOnBack(back);
  });

  // Once it is done the sheet stays busy until it is taken down, so that a second tap while the page leaves does nothing.
  async function save(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (busy) return;
    busy = true;
    problem = '';
    lineFound = false;
    if (reading && recorder === 'unread') {
      const asked = canLead;
      await reading;
      busy = false;
      await tick();
      // Not known when they answered: said now, and asked again.
      if (noLine) return;
      if (canLead && !asked) {
        lineFound = true;
        return;
      }
      busy = true;
    }
    try {
      const finished = await finishAnyHike(hikeId, { visibility: locked ? 'PRIVATE' : choice, at, routeFirst: canLead ? routeFirst : undefined, ...(canLead ? ends.patch : {}) });
      if (!finished.hikeLater) return onfinished(hikeId, finished);
      done = finished;
      await to('later');
    } catch (err) {
      console.warn('hike: finish', err);
      problem = err instanceof TrackNotReadError ? "Spoorsny couldn't read what was recorded for this hike, so it hasn't ended. Close the app and open it again."
        : !(err instanceof HikeFinishedError) ? "Couldn't end the hike. It's still going: try again."
        : err.unsaved === 'recording' ? "The hike has ended, but its recording couldn't be saved. Try again, or close this and save it from the map."
        : "The hike has ended, but who can see it couldn't be saved. Try again.";
      busy = false;
    }
  }
  async function discard(): Promise<void> {
    if (busy) return;
    busy = true;
    problem = '';
    try {
      if ((await discardHike(hikeId)) === 'discarded') return ondiscarded();
      busy = false;
      await to('kept');
    } catch (err) {
      console.warn('hike: discard', err);
      problem = "Couldn't discard the hike. It's still going: try again.";
      busy = false;
    }
  }
</script>

<dialog bind:this={dialog} class="end" aria-labelledby="eh-title" oncancel={(e) => { e.preventDefault(); back(); }}>
  {#if step === 'finish'}
    <form onsubmit={save}>
      <h2 id="eh-title" tabindex="-1" bind:this={title}>{over ? 'This hike has ended' : 'End this hike?'}</h2>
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
        {#if canLead}<HideEndsSwitch bind:checked={ends.hidden} {hike} ends={hike?.trackId ? undefined : endsOf(recorded)} /><RouteFirstSwitch bind:checked={routeFirst} />{/if}
      {/if}
      {#if noLine}<p role="status">{NO_LINE[noLine]}</p>{/if}
      {#if lineFound && canLead}<p role="status">This hike has a line. Check how others see it, then save.</p>{/if}
      {#if problem}<p class="error" role="alert">{problem}</p>{/if}
      <button type="submit" class="ks-btn ks-btn-primary ks-btn-wide" disabled={busy}>{busy ? 'Saving…' : 'Save hike'}</button>
      <button type="button" class="ks-btn ks-btn-wide" disabled={busy} onclick={close}>{over ? 'Close' : 'Keep hiking'}</button>
      {#if !locked && !over}<button type="button" class="ks-btn ks-btn-quiet ks-btn-danger ks-btn-wide" disabled={busy} onclick={() => void to('discard')}>Discard this hike</button>{/if}
    </form>
  {:else if step === 'later'}
    <div class="step">
      <h2 id="eh-title" tabindex="-1" bind:this={title}>This hike has ended</h2>
      <p>{HIKE_LATER}</p>
      <button type="button" class="ks-btn ks-btn-primary ks-btn-wide" onclick={goOn}>See the hike</button>
    </div>
  {:else if step === 'kept'}
    <div class="step">
      <h2 id="eh-title" tabindex="-1" bind:this={title}>This hike was kept</h2>
      <p>It has already ended, so it can't be discarded. You can delete it from its own page.</p>
      {#if line !== 'none'}<p>What this phone recorded stays on the map for you to save or clear.</p>{/if}
      <button type="button" class="ks-btn ks-btn-wide" onclick={close}>Close</button>
    </div>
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
    border-radius: var(--ks-radius-card) var(--ks-radius-card) 0 0; --ks-page: var(--ks-sheet); background: var(--ks-page); color: var(--ks-page-ink);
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
