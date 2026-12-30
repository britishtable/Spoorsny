<script lang="ts">
  /** Choosing who one of the reader's own hikes is shared with. Saved on the device, and sent when there is signal. */
  import { onMount, untrack } from 'svelte';
  import { session } from '$lib/account/session';
  import { isToCome, whoSees } from '$lib/friends/own-hikes';
  import { byHand, LockedHikeError, SHARE_WITH, visibilityOf } from '$lib/journal/store';
  import type { Hike, Visibility } from '$lib/data/types';
  import { changeHike } from '$lib/hike/change-hike';
  import { EndsChoice } from '$lib/hike/ends-choice.svelte';
  import HideEndsSwitch from './HideEndsSwitch.svelte';
  import RouteFirstSwitch from './RouteFirstSwitch.svelte';

  let { hike, onclose }: { hike: Hike; onclose: () => void } = $props();

  let now = $derived(visibilityOf(hike));
  // A private hike is opened here to be shared: it starts on Friends, the smaller step.
  let choice = $state<Visibility>(untrack(() => (now === 'PRIVATE' ? 'FRIENDS' : now)));
  let leads = $derived(hike.routeFirst ?? false);
  let routeFirst = $state(untrack(() => leads));
  const ends = new EndsChoice(() => hike.hideEnds);
  let change = $derived({
    ...(choice === now ? {} : { visibility: choice }),
    ...(hike.trackId !== null && choice !== 'PRIVATE' && routeFirst !== leads ? { routeFirst } : {}),
    ...(hike.trackId !== null && choice !== 'PRIVATE' ? ends.patch : {})
  });
  let unchanged = $derived(Object.keys(change).length === 0);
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
      if (!unchanged) await changeHike(hike, change);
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
    {#if now !== 'PRIVATE'}<p>Nobody else will see this hike or what was said on it. That is kept, and shows again if you share the hike again.</p>{/if}
  {:else}
    <p>{whoSees(choice, { byHand: byHand(hike), from: isToCome(hike) ? hike.date : null, signedOut: !$session })}{' '}Your notes stay private.</p>
    {#if hike.trackId !== null}<HideEndsSwitch bind:checked={ends.hidden} {hike} /><RouteFirstSwitch bind:checked={routeFirst} />{/if}
  {/if}
  {#if problem}<p class="error" role="alert">{problem}</p>{/if}
  <div class="pair">
    <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={onclose}>Cancel</button>
    <button type="submit" class="ks-btn ks-btn-small ks-btn-primary" disabled={saving || unchanged}>{saving ? 'Saving…' : 'Save'}</button>
  </div>
</form>

<style>
  .sharing { display: grid; gap: 0.6rem; justify-items: start; }
  p { margin: 0; line-height: 1.4; font-size: var(--ks-text-md); }
  .error { color: var(--ks-error); }
  .pair { display: flex; gap: 0.6rem; justify-self: end; }
</style>
