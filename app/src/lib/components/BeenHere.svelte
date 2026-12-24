<script lang="ts">
  /**
   * "I've been here" on a landmark's card: a button until the place is ticked, then a quiet line
   * and one row for each visit, a hike's or the hiker's own. Only the hiker sees any of it.
   */
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { hikes } from '$lib/journal/store';
  import { hikeSummaryHref } from '$lib/hike/summary-view';
  import { loadVisits, untick, visitsOf, type Visit } from '$lib/visits/store';
  import { newestFirst, visitDate, visitWhen } from '$lib/visits/wording';
  import VisitForm from './VisitForm.svelte';

  let { landmarkId }: { landmarkId: string } = $props();

  let all = $derived(visitsOf(landmarkId));
  let rows = $derived(
    [...$all].sort((a, b) => newestFirst(visitDate(a, hikeOf(a)), visitDate(b, hikeOf(b))) || (a.hikeId === null ? -1 : 1)),
  );
  let own = $derived($all.find((v) => v.hikeId === null) ?? null);

  /** The form: 'new' to tick the place, or the id of the by-hand visit being changed. */
  let form = $state<string | null>(null);
  let confirming = $state<string | null>(null);
  let problem = $state<string | null>(null);

  const hikeOf = (v: Visit) => (v.hikeId === null ? null : ($hikes.get(v.hikeId) ?? null));

  onMount(() => {
    void loadVisits().catch(() => {});
  });

  async function remove(v: Visit): Promise<void> {
    problem = null;
    try {
      await untick(v.id);
      if (form === v.id) form = null;
    } catch (e) {
      problem = e instanceof Error && e.message ? e.message : "Couldn't remove this. Try again.";
    }
    confirming = null;
  }
</script>

<section class="been" aria-label="Been here">
  {#if rows.length}
    <p class="line">
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" /></svg>
      <span>Been here</span>
    </p>
    <ul>
      {#each rows as v (v.id)}
        <li>
          {#if v.hikeId !== null}
            <a class="when" href={hikeSummaryHref(base, v.hikeId)}>{visitWhen(v, hikeOf(v))}</a>
          {:else}
            <span class="when">{visitWhen(v)}</span>
            {#if v.description}<span class="words">{v.description}</span>{/if}
          {/if}
          {#if v.syncError}<span class="words err">Couldn't sync: {v.syncError}</span>{/if}
          {#if confirming === v.id}
            <div class="ask" role="alertdialog" aria-labelledby="untick-q-{v.id}">
              <p id="untick-q-{v.id}">{v.hikeId === null ? 'Remove this tick? Its photos are removed too.' : "Remove this tick? Your hike isn't changed."}</p>
              <div class="btns">
                <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={() => (confirming = null)}>Keep</button>
                <button type="button" class="ks-btn ks-btn-small ks-btn-danger" onclick={() => void remove(v)}>Remove tick</button>
              </div>
            </div>
          {:else}
            <div class="btns">
              {#if v.hikeId === null}
                <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" disabled={form !== null} onclick={() => (form = v.id)}>Edit</button>
              {/if}
              <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={() => (confirming = v.id)}>Remove</button>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
    {#if !own && form === null}
      <button type="button" class="add" onclick={() => (form = 'new')}>Add your own visit</button>
    {/if}
  {:else if form === null}
    <button type="button" class="ks-btn ks-btn-small" onclick={() => (form = 'new')}>I've been here</button>
  {/if}
  {#if problem}<p class="err" role="alert">{problem}</p>{/if}
  {#if form !== null}
    {@const editing = form === 'new' ? undefined : $all.find((v) => v.id === form)}
    {#key form}
      <VisitForm {landmarkId} visit={editing} onclose={() => (form = null)} />
    {/key}
  {/if}
</section>

<style>
  .been { margin-top: 0.75rem; }
  .line { display: flex; align-items: center; gap: 0.4rem; margin: 0; font-size: var(--ks-text-sm); font-weight: 600; }
  .line svg { flex: none; color: var(--ks-accent); }
  ul { list-style: none; margin: 0.25rem 0 0; padding: 0; }
  li { display: flex; flex-wrap: wrap; align-items: center; column-gap: 0.75rem; padding: 0.15rem 0; font-size: var(--ks-text-sm); line-height: 1.4; }
  li + li { border-top: 1px solid var(--ks-page-line); }
  .when { flex: 1 1 10rem; min-width: 0; padding: 0.5rem 0; color: inherit; }
  a.when { text-underline-offset: 2px; }
  .words { order: 3; flex-basis: 100%; padding-bottom: 0.5rem; color: var(--ks-page-muted); overflow-wrap: anywhere; white-space: pre-line; }
  .btns { display: flex; gap: 0.25rem; margin-left: auto; }
  .ask { flex-basis: 100%; display: flex; flex-wrap: wrap; align-items: center; gap: 0.25rem 0.75rem; }
  .ask p { flex: 1 1 12rem; margin: 0; }
  .add {
    min-height: 44px; padding: 0; border: 0; background: none; color: var(--ks-page-muted);
    font: inherit; font-size: var(--ks-text-sm); text-decoration: underline; text-underline-offset: 2px; cursor: pointer;
  }
  .err { margin: 0.25rem 0 0; font-size: var(--ks-text-sm); color: var(--ks-error); }
</style>
