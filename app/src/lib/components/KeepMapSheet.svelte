<script lang="ts">
  /**
   * Asked once, when the 7 days are over and no free map was ever chosen: which map to keep in use. Closed
   * without an answer it keeps the one offered, which is the one the map was last on.
   */
  import { onMount } from 'svelte';
  import { closeOnBack } from '$lib/native/back';
  import { answerWhichToKeep, groupName, regionLimit } from '$lib/premium/region-limit';

  let chosen = $state<string | null>(null);
  let picked = $derived(chosen ?? $regionLimit.suggestedGroup);
  const answer = (group: string | null) => void answerWhichToKeep(group);

  let dialog = $state<HTMLDialogElement>();
  let title = $state<HTMLElement>();
  onMount(() => {
    const d = dialog!;
    const opener = document.activeElement;
    if (typeof d.showModal === 'function') d.showModal();
    else d.setAttribute('open', '');
    title?.focus();
    const off = closeOnBack(() => answer(null));
    return () => {
      off();
      if (typeof d.close === 'function' && d.open) d.close();
      // By hand: the browser gives the focus back only from a dialog still on the page, and by now this one may not be.
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  });

  const capital = (s: string) => s.replace(/^./, (c) => c.toUpperCase());
</script>

<dialog bind:this={dialog} class="sheet" aria-labelledby="km-title" oncancel={(e) => { e.preventDefault(); answer(null); }}>
  <h2 id="km-title" tabindex="-1" bind:this={title}>Which map do you want to keep?</h2>
  <p>One offline map is free. The others are paused, not deleted, and Premium brings them back. You can change your free map once every 30 days.</p>
  <div role="radiogroup" aria-labelledby="km-title">
    {#each $regionLimit.groupsOnPhone as g (g)}
      <label>
        <input type="radio" name="keep-map" checked={picked === g} onchange={() => (chosen = g)} />
        <span>{capital(groupName(g))}</span>
      </label>
    {/each}
  </div>
  <button type="button" class="ks-btn ks-btn-primary ks-btn-wide" onclick={() => answer(picked)}>Keep this map</button>
</dialog>

<style>
  /* At the bottom of the screen, under the thumb, as the End hike sheet is. */
  .sheet {
    width: 100%; max-width: 30rem; max-height: calc(100dvh - 2rem); overflow-y: auto; box-sizing: border-box;
    margin: auto auto 0; padding: 1.1rem 1rem calc(1rem + env(safe-area-inset-bottom, 0px)); border: 0;
    border-radius: var(--ks-radius-card) var(--ks-radius-card) 0 0; --ks-page: var(--ks-sheet); background: var(--ks-page); color: var(--ks-page-ink);
    font-size: var(--ks-text-md);
  }
  .sheet::backdrop { background: rgb(12 20 16 / 0.5); }
  .sheet[open] { display: grid; gap: 0.75rem; }
  h2 { margin: 0; font-size: var(--ks-text-lg); line-height: 1.25; }
  h2:focus { outline: none; }
  p { margin: 0; line-height: 1.4; }
  label { display: flex; align-items: center; gap: 0.6rem; min-height: 44px; }
  input { width: 1.4rem; height: 1.4rem; flex: none; margin: 0; accent-color: var(--ks-accent-fill); }
</style>
