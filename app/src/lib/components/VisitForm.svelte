<script lang="ts">
  /**
   * Ticking a place by hand, or changing such a tick: when (as exactly as remembered), a few words,
   * who may see it, and, once it is saved, its photos. Works signed out and with no signal; the
   * tick is kept on the device and goes to the account when it can.
   */
  import { untrack } from 'svelte';
  import { get } from 'svelte/store';
  import { defaultHikeVisibility } from '$lib/account/session';
  import type { Visibility } from '$lib/data/types';
  import { localDate, SHARE_WITH } from '$lib/journal/store';
  import { tickByHand, updateVisit, validVisitedOn, VISIT_DESCRIPTION_MAX, type Visit } from '$lib/visits/store';
  import { MONTH_NAMES } from '$lib/visits/wording';
  import HikePhotos from './HikePhotos.svelte';

  let { landmarkId, visit, onclose }: {
    landmarkId: string;
    /** The by-hand visit to change; none to tick the place. */
    visit?: Visit;
    onclose: () => void;
  } = $props();

  type Precision = 'day' | 'month' | 'year' | 'none';
  const today = localDate();
  // The form starts from the visit it was opened on; it is keyed by that visit, so it never changes under it.
  const opened = untrack(() => visit);
  const was = opened?.visitedOn ?? null;

  // Once a new tick is saved the form stays, now with its photos.
  let saved = $state<Visit | null>(opened ?? null);
  let precision = $state<Precision>(opened ? (was === null ? 'none' : was.length === 10 ? 'day' : was.length === 7 ? 'month' : 'year') : 'day');
  let day = $state(was?.length === 10 ? was : '');
  let month = $state(was && was.length >= 7 ? was.slice(5, 7) : '');
  let year = $state(was ? was.slice(0, 4) : '');
  let description = $state(opened?.description ?? '');
  let visibility = $state<Visibility>(opened?.visibility ?? get(defaultHikeVisibility));
  let saving = $state(false);
  let problem = $state<string | null>(null);

  const fourDigits = (y: string) => /^\d{4}$/.test(String(y).trim());
  /** What the fields say: a date string, null for "I don't remember", or undefined while unfinished. */
  let value = $derived.by((): string | null | undefined => {
    if (precision === 'none') return null;
    if (precision === 'day') return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined;
    if (!fourDigits(year)) return undefined;
    const y = String(year).trim();
    if (precision === 'year') return y;
    return month ? `${y}-${month}` : undefined;
  });
  let future = $derived(typeof value === 'string' && value > today.slice(0, value.length));
  let tooEarly = $derived(typeof value === 'string' && !future && !validVisitedOn(value, today));
  let ready = $derived(value === null || (typeof value === 'string' && validVisitedOn(value, today)));

  async function save(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (!ready || saving || value === undefined) return;
    saving = true;
    problem = null;
    try {
      const fields = { visitedOn: value, description, visibility };
      if (saved) {
        await updateVisit(saved.id, fields);
        onclose();
      } else {
        saved = await tickByHand(landmarkId, fields);
      }
    } catch (err) {
      problem = err instanceof Error && err.message ? err.message : "Couldn't save this. Try again.";
    } finally {
      saving = false;
    }
  }

  const CHOICES: [Precision, string][] = [['day', 'A date'], ['month', 'A month'], ['year', 'Just a year'], ['none', "I don't remember"]];
</script>

<form class="visit" onsubmit={save} aria-label={saved ? 'Your visit' : "I've been here"}>
  <fieldset>
    <legend>When?</legend>
    <div class="choices">
      {#each CHOICES as [p, label] (p)}
        <label class="choice"><input type="radio" name="visit-when" value={p} bind:group={precision} /> <span>{label}</span></label>
      {/each}
    </div>
    {#if precision === 'day'}
      <input class="ks-input" type="date" aria-label="Date" min="1900-01-01" max={today} bind:value={day} />
    {:else if precision === 'month'}
      <div class="two">
        <select class="ks-input" aria-label="Month" bind:value={month}>
          <option value="">Month</option>
          {#each MONTH_NAMES as name, i (name)}<option value={String(i + 1).padStart(2, '0')}>{name}</option>{/each}
        </select>
        <input class="ks-input" type="text" inputmode="numeric" maxlength="4" aria-label="Year" placeholder="Year" bind:value={year} />
      </div>
    {:else if precision === 'year'}
      <input class="ks-input" type="text" inputmode="numeric" maxlength="4" aria-label="Year" placeholder="Year" bind:value={year} />
    {/if}
    {#if future}
      <p class="error" role="alert">That date hasn't happened yet.</p>
    {:else if tooEarly}
      <p class="error" role="alert">Choose a date from 1900 on.</p>
    {/if}
  </fieldset>
  <label class="field"><span>Say something about it (optional)</span>
    <textarea class="ks-input" rows="3" maxlength={VISIT_DESCRIPTION_MAX} bind:value={description}></textarea>
  </label>
  {#if description.length >= 450}<p class="counter">{description.length} of {VISIT_DESCRIPTION_MAX}</p>{/if}
  <label class="field"><span>Who can see this</span>
    <select class="ks-input" bind:value={visibility}>
      {#each Object.entries(SHARE_WITH) as [v, label] (v)}<option value={v}>{label}</option>{/each}
    </select>
  </label>
  <p class="hint">Nobody else sees your places yet.</p>
  {#if problem}<p class="error" role="alert">{problem}</p>{/if}
  <div class="pair">
    <button type="button" class="ks-btn ks-btn-quiet" onclick={onclose}>{saved && !opened ? 'Done' : 'Cancel'}</button>
    <button type="submit" class="ks-btn ks-btn-primary" disabled={!ready || saving}>{saving ? 'Saving…' : 'Save'}</button>
  </div>
  {#if saved}
    {#key saved.id}<HikePhotos visit={saved} track={null} editable={true} />{/key}
  {/if}
</form>

<style>
  .visit { display: grid; gap: 0.75rem; margin: 0.6rem 0 0; padding: 0.9rem 1rem; border-radius: var(--ks-radius-card); background: var(--ks-page-raised); }
  fieldset { display: grid; gap: 0.5rem; min-width: 0; margin: 0; padding: 0; border: 0; }
  legend, .field > span { padding: 0; font-size: var(--ks-text-sm); font-weight: 600; }
  .choices { display: flex; flex-wrap: wrap; gap: 0 1rem; }
  .choice { display: inline-flex; align-items: center; gap: 0.4rem; min-height: 44px; font-size: var(--ks-text-sm); cursor: pointer; }
  .choice input { width: 1.15rem; height: 1.15rem; margin: 0; accent-color: var(--ks-accent-fill); }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; }
  .field { display: grid; gap: 0.3rem; }
  .field textarea { resize: vertical; line-height: 1.4; padding-top: 0.6rem; }
  .counter, .hint { margin: -0.4rem 0 0; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
  .error { margin: 0; font-size: var(--ks-text-sm); color: var(--ks-error); }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; }
</style>
