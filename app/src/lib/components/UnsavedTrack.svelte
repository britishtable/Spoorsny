<script lang="ts">
  /** Asked before a hike that records starts, or before one under way begins to record, when the hiker's own recording is still on the recorder. */
  import { onMount, tick } from 'svelte';
  import { clearUnsavedTrack, saveUnsavedTrack, unsavedTrack } from '$lib/hike/unsaved-track';
  import { HikeNotSavedError } from '$lib/tracks/save-recording';
  import { closeOnBack } from '$lib/native/back';
  import { tapAgain } from '$lib/tap-again.svelte';

  let { onready, oncancel, underWay = false }: {
    /** The recorder is empty: the hike can start. */
    onready: () => void;
    oncancel: () => void;
    /** The hike is on already, and it is recording that waits. */
    underWay?: boolean;
  } = $props();

  let busy = $state<'save' | 'clear' | null>(null);
  const clearing = tapAgain();
  let problem = $state('');
  /** Its recording was kept and its hike was not: said before going on. */
  let kept = $state('');
  // As it was asked about, once an answer empties the recorder.
  let track = $state({ figures: '', running: false });
  $effect.pre(() => { if ($unsavedTrack && !busy) track = $unsavedTrack; });

  let dialog = $state<HTMLDialogElement>();
  let title = $state<HTMLElement>();
  function cancel(): void { if (!busy) oncancel(); }
  onMount(() => {
    const d = dialog!;
    if (typeof d.showModal === 'function') d.showModal();
    else d.setAttribute('open', '');
    title?.focus();
    const off = closeOnBack(cancel);
    return () => { off(); if (typeof d.close === 'function' && d.open) d.close(); };
  });

  async function answer(what: 'save' | 'clear'): Promise<void> {
    if (busy) return;
    if (what === 'clear' && !clearing.tap()) return;
    busy = what;
    problem = '';
    try {
      await (what === 'save' ? saveUnsavedTrack() : clearUnsavedTrack());
      onready();
    } catch (e) {
      console.warn('track: unsaved', e);
      if (e instanceof HikeNotSavedError) {
        kept = e.message;
        void tick().then(() => title?.focus());
      } else problem = `Couldn't ${what} it, so ${underWay ? 'recording' : 'the hike'} hasn't started. Try again.`;
    } finally {
      busy = null;
    }
  }
</script>

<dialog bind:this={dialog} class="unsaved" aria-labelledby="ut-title" oncancel={(e) => { e.preventDefault(); cancel(); }}>
  {#if kept}
    <h2 id="ut-title" tabindex="-1" bind:this={title}>Your recording is kept</h2>
    <p role="alert">{kept}</p>
    <button type="button" class="ks-btn ks-btn-primary ks-btn-wide" onclick={onready}>{underWay ? 'Start recording' : 'Start the hike'}</button>
  {:else}
    <h2 id="ut-title" tabindex="-1" bind:this={title}>{track.running ? "You're already recording" : 'You have an unsaved recording'}</h2>
    <p>{track.figures}{track.running ? ' so far. Stop it and save it as a hike, or clear it?' : '. Save it as a hike, or clear it?'}</p>
    <p class="about">The hike then records a line of its own.</p>
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}
    <button type="button" class="ks-btn ks-btn-primary ks-btn-wide" disabled={busy !== null} onclick={() => void answer('save')}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
    <button type="button" class="ks-btn ks-btn-danger ks-btn-wide" disabled={busy !== null} aria-disabled={clearing.quiet} onclick={() => void answer('clear')}>{clearing.asking ? 'Tap again to clear' : 'Clear'}</button>
  {/if}
  <button type="button" class="ks-btn ks-btn-quiet ks-btn-wide" disabled={busy !== null} onclick={cancel}>Cancel</button>
</dialog>

<style>
  /* At the bottom of the screen, under the thumb, as the End hike sheet is. */
  .unsaved {
    width: 100%; max-width: 30rem; max-height: calc(100dvh - 2rem); overflow-y: auto; box-sizing: border-box;
    margin: auto auto 0; padding: 1.1rem 1rem calc(1rem + env(safe-area-inset-bottom, 0px)); border: 0;
    border-radius: var(--ks-radius-card) var(--ks-radius-card) 0 0; --ks-page: var(--ks-sheet); background: var(--ks-page); color: var(--ks-page-ink);
  }
  .unsaved::backdrop { background: rgb(12 20 16 / 0.5); }
  .unsaved[open] { display: grid; gap: 0.75rem; }
  h2 { margin: 0; font-size: var(--ks-text-lg); line-height: 1.25; }
  h2:focus { outline: none; }
  p { margin: 0; line-height: 1.4; }
  .about { color: var(--ks-page-muted); }
  .error { color: var(--ks-error); }
</style>
