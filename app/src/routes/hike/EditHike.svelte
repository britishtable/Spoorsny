<script lang="ts">
  /** Changes a hike's title, words and day. Only what the hiker changed is saved: another phone may have changed the rest. */
  import { onMount, untrack } from 'svelte';
  import { base } from '$app/paths';
  import type { Hike } from '$lib/data/types';
  import { saDate } from '$lib/journal/sa-date';
  import { HIKE_DESCRIPTION_MAX, HIKE_TITLE_MAX, updateHike } from '$lib/journal/store';

  let { hike, onclose }: { hike: Hike; onclose: () => void } = $props();

  const was = untrack(() => ({ title: hike.title, description: hike.description, date: hike.date }));
  let title = $state(was.title);
  let description = $state(was.description);
  let day = $state(was.date ?? '');
  // A walk done is not of a day to come. One planned for such a day keeps it.
  const today = saDate(Date.now());
  const last = was.date !== null && was.date > today ? was.date : today;
  // The account takes no hike with neither a route, a line nor a title.
  let unnamed = $derived(hike.routeId === null && hike.trackId === null && title.trim() === '');
  let titleField = $state<HTMLInputElement>();
  $effect(() => titleField?.setCustomValidity(unnamed ? 'Give the hike a title.' : ''));
  onMount(() => titleField?.focus());

  let saving = $state(false);
  let problem = $state<string | null>(null);
  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (saving) return;
    saving = true;
    problem = null;
    const change = {
      ...(title.trim() === was.title ? {} : { title: title.trim() }),
      ...(description === was.description ? {} : { description }),
      ...(day === (was.date ?? '') ? {} : { date: day })
    };
    try {
      if (Object.keys(change).length) await updateHike(hike.id, change);
      onclose();
    } catch {
      problem = "Couldn't save the hike. Try again.";
    } finally {
      saving = false;
    }
  }
</script>

<form onsubmit={save}>
  <div class="field"><label for="eh-title">Title</label>
    <input id="eh-title" bind:this={titleField} class="ks-input" bind:value={title} maxlength={HIKE_TITLE_MAX} aria-describedby={hike.routeId === null ? undefined : 'eh-title-note'} />
    {#if hike.routeId !== null}<p id="eh-title-note">Friends see this title. Your own pages go by the route's name.</p>{/if}
  </div>
  <div class="field"><label for="eh-description">Description</label>
    <textarea id="eh-description" class="ks-input" bind:value={description} maxlength={HIKE_DESCRIPTION_MAX} rows="4"></textarea></div>
  <div class="field"><label for="eh-day">Day</label>
    <input id="eh-day" class="ks-input" type="date" required={was.date !== null} min="1950-01-01" max={last} bind:value={day} /></div>
  {#if hike.routeId !== null}<p>Your notes and review are on <a href="{base}/route/{hike.routeId}">the route's page</a>.</p>{/if}
  {#if problem}<p class="error" role="alert">{problem}</p>{/if}
  <div class="pair">
    <button type="button" class="ks-btn ks-btn-quiet" disabled={saving} onclick={onclose}>Cancel</button>
    <button type="submit" class="ks-btn ks-btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save hike'}</button>
  </div>
</form>

<style>
  form { display: grid; gap: 1.1rem; margin: 0.5rem 0; }
  .field { display: grid; gap: 0.3rem; justify-items: start; }
  label { font-weight: 600; }
  textarea { resize: vertical; line-height: 1.4; padding-top: 0.6rem; }
  p { margin: 0; font-size: var(--ks-text-sm); line-height: 1.4; color: var(--ks-page-muted); }
  .error { font-size: inherit; color: var(--ks-error); }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; }
</style>
