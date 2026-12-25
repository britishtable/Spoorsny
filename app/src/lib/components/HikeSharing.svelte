<script lang="ts">
  /** Choosing who one of the reader's own hikes is shared with. Saved on the device, and sent when there is signal. */
  import { onMount, untrack } from 'svelte';
  import { LockedHikeError, SHARE_WITH, updateHike } from '$lib/journal/store';
  import type { Hike, Visibility } from '$lib/data/types';

  let { hike, onclose }: { hike: Hike; onclose: () => void } = $props();

  // A private hike is opened here to be shared: it starts on Friends, the smaller step.
  let choice = $state<Visibility>(untrack(() => (hike.visibility === 'PRIVATE' ? 'FRIENDS' : hike.visibility)));
  let saving = $state(false);
  let problem = $state<string | null>(null);
  let form = $state<HTMLFormElement>();
  onMount(() => form?.querySelector<HTMLInputElement>('input:checked')?.focus());

  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (saving) return;
    saving = true;
    problem = null;
    try {
      if (choice !== hike.visibility) await updateHike(hike.id, { visibility: choice });
      onclose();
    } catch (err) {
      problem = err instanceof LockedHikeError ? err.message : "Couldn't save that on this device. Try again.";
    } finally {
      saving = false;
    }
  }
</script>

<form class="sharing" bind:this={form} onsubmit={save}>
  <div class="ks-choice" role="radiogroup" aria-label="Share with">
    {#each Object.entries(SHARE_WITH) as [v, label] (v)}
      <label><input type="radio" name="hike-sharing" value={v} bind:group={choice} />{label}</label>
    {/each}
  </div>
  {#if choice === 'PRIVATE'}
    {#if hike.visibility !== 'PRIVATE'}<p>Nobody else will see this hike or what was said on it. That is kept, and shows again if you share the hike again.</p>{/if}
  {:else}
    <p>{choice === 'PUBLIC' ? 'Anyone signed in can see this hike. Only your friends can say something on it, and see what was said.'
      : 'Your friends can see this hike and say something on it.'}{' '}Your notes stay private.</p>
    {#if !hike.hideEnds && hike.trackId !== null}<p>Everyone you share this hike with will see exactly where it starts and ends, even if your other hikes hide that place.</p>{/if}
  {/if}
  {#if problem}<p class="error" role="alert">{problem}</p>{/if}
  <div class="pair">
    <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={onclose}>Cancel</button>
    <button type="submit" class="ks-btn ks-btn-small ks-btn-primary" disabled={saving || choice === hike.visibility}>{saving ? 'Saving…' : 'Save'}</button>
  </div>
</form>

<style>
  .sharing { display: grid; gap: 0.6rem; justify-items: start; }
  p { margin: 0; line-height: 1.4; font-size: var(--ks-text-md); }
  .error { color: var(--ks-error); }
  .pair { display: flex; gap: 0.6rem; justify-self: end; }
</style>
