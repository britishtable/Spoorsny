<script lang="ts">
  /**
   * In place of a region's download that is beyond the one free map: what Premium gives, or this region as the
   * free map instead, asked about before it changes. Opened only by the hiker's own tap on Download.
   */
  import { onMount, tick } from 'svelte';
  import { base } from '$app/paths';
  import { session } from '$lib/account/session';
  import { closeOnBack } from '$lib/native/back';
  import { CHANGE_AFTER_MS, groupName, groupOfId, makeFreeGroup, regionLimit } from '$lib/premium/region-limit';
  import { changeFree, day, secondRegion } from '$lib/premium/words';

  let { regionId, onclose, onfree }: {
    regionId: string;
    onclose: () => void;
    /** This region is the free map now: its download may go on. */
    onfree: () => void;
  } = $props();

  const now = Date.now();
  let group = $derived(groupOfId(regionId));
  let name = $derived(groupName(group));
  let free = $derived($regionLimit.freeGroup);
  /** What the change takes out of use here: the free map, or with none chosen every other one. Signed out, nothing. */
  let pauses = $derived.by(() => {
    if ($session === null) return null;
    const others = $regionLimit.groupsOnPhone.filter((g) => g !== group);
    if (free === null) return others.length ? 'Your other maps' : null;
    return others.includes(free) ? `The ${groupName(free).replace(/^the /, '')} map` : null;
  });

  let asking = $state(false);
  let busy = $state(false);
  let problem = $state('');

  let dialog = $state<HTMLDialogElement>();
  let title = $state<HTMLElement>();
  onMount(() => {
    const d = dialog!;
    const opener = document.activeElement;
    if (typeof d.showModal === 'function') d.showModal();
    else d.setAttribute('open', '');
    title?.focus();
    const off = closeOnBack(back);
    return () => {
      off();
      if (typeof d.close === 'function' && d.open) d.close();
      // By hand: the browser gives the focus back only from a dialog still on the page, and by now this one may not be.
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  });

  async function ask(on: boolean): Promise<void> {
    asking = on;
    problem = '';
    await tick();
    title?.focus();
  }
  function back(): void {
    if (busy) return;
    if (asking) void ask(false);
    else onclose();
  }
  async function change(): Promise<void> {
    if (busy) return;
    busy = true;
    problem = '';
    const said = await makeFreeGroup(group);
    busy = false;
    if (said.result === 'ok' || (said.result === 'refused' && said.freeGroup === group)) onfree();
    // Another was chosen since, perhaps on another phone: the first page now says which, and until when.
    else if (said.result === 'refused') await ask(false);
    else problem = "Couldn't change your free map. Try again with signal.";
  }
</script>

<dialog bind:this={dialog} class="sheet" aria-labelledby="fm-title" oncancel={(e) => { e.preventDefault(); back(); }}>
  {#if asking}
    <h2 id="fm-title" tabindex="-1" bind:this={title}>Change your free map</h2>
    <p>{changeFree(name, pauses, day(new Date(now + CHANGE_AFTER_MS).toISOString(), now))}</p>
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}
    <button type="button" class="ks-btn ks-btn-primary ks-btn-wide" disabled={busy} onclick={() => void change()}>{busy ? 'Changing…' : 'Change'}</button>
    <button type="button" class="ks-btn ks-btn-quiet ks-btn-wide" disabled={busy} onclick={back}>Cancel</button>
  {:else}
    <h2 id="fm-title" tabindex="-1" bind:this={title}>More offline maps</h2>
    <p>{secondRegion(free === null ? null : groupName(free))}</p>
    <a class="ks-btn ks-btn-primary ks-btn-wide" href="{base}/premium">See Premium</a>
    {#if $regionLimit.changeFrom}
      <p>You can change your free map after {day($regionLimit.changeFrom, now)}.</p>
    {:else}
      <button type="button" class="ks-btn ks-btn-wide" onclick={() => void ask(true)}>Make {name} my free map</button>
    {/if}
    <button type="button" class="ks-btn ks-btn-quiet ks-btn-wide" onclick={onclose}>Not now</button>
  {/if}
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
  .error { color: var(--ks-error); }
</style>
