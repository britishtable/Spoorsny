<script lang="ts">
  /** Deletes one of the reader's own hikes, once they have said so. Works offline: the account hears of it later. */
  import { tick } from 'svelte';
  import { deleteHike, isLocked, viewer } from '$lib/journal/store';
  import type { Hike } from '$lib/data/types';

  let { hike, small = false, ondeleted }: { hike: Hike; /** Among a row's other buttons. */ small?: boolean; ondeleted?: () => void } = $props();

  let asking = $state(false);
  let busy = $state(false);
  let problem = $state('');
  let opener = $state<HTMLButtonElement>();
  let keep = $state<HTMLButtonElement>();

  async function ask(): Promise<void> {
    problem = '';
    asking = true;
    await tick();
    keep?.focus();
  }
  async function cancel(): Promise<void> {
    asking = false;
    await tick();
    opener?.focus();
  }
  async function remove(): Promise<void> {
    if (busy) return;
    busy = true;
    problem = '';
    try {
      await deleteHike(hike.id);
      ondeleted?.();
    } catch {
      problem = "Couldn't delete that on this device. Try again.";
    } finally {
      busy = false;
    }
  }
</script>

{#if isLocked(hike, $viewer)}
  <!-- Saved to an account not signed in to: anyone may hold the phone. -->
{:else if asking}
  <div class="ask" role="group" aria-labelledby="dh-ask-{hike.id}">
    <p id="dh-ask-{hike.id}"><strong>Delete this hike?</strong></p>
    <p>Its photos, your notes and review, and what friends said on it go too. You can't undo this.{#if hike.trackId !== null}{' '}Its track stays in My tracks.{/if}</p>
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}
    <div class="pair">
      <button bind:this={keep} type="button" class="ks-btn ks-btn-small" onclick={() => void cancel()}>Keep</button>
      <button type="button" class="ks-btn ks-btn-small sure" disabled={busy} onclick={() => void remove()}>Delete</button>
    </div>
  </div>
{:else}
  <button bind:this={opener} type="button" class="ks-btn ks-btn-small ks-btn-danger" class:ks-btn-quiet={!small} onclick={() => void ask()}>{small ? 'Delete' : 'Delete this hike'}</button>
{/if}

<style>
  .ask { display: grid; gap: 0.5rem; flex-basis: 100%; }
  p { margin: 0; line-height: 1.4; }
  .error { color: var(--ks-error); }
  .pair { display: flex; gap: 0.6rem; justify-content: flex-end; }
  .sure, .sure:hover:not(:disabled), .sure:active:not(:disabled) { background: var(--ks-danger-fill); color: #fff; }
</style>
