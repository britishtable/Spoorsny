<script lang="ts">
  import { untrack } from 'svelte';
  import { base } from '$app/paths';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { activeHike, ownTitle } from '../journal/store';
  import { clock, forgotten, sayStillOn } from '../journal/forgotten';
  import { hikeSession, pausedWords, savedHikeId, type finishAnyHike } from '../hike/session.svelte';
  import { hikeOnRecorder, recordingPaused } from '../hike/recording';
  import { hikeSummaryHref, summariseFinished } from '../hike/summary-view';
  import { emergencyOpen } from '../map/emergency';
  import EndHikeSheet from './EndHikeSheet.svelte';
  import LiveFigures from './LiveFigures.svelte';

  // A hike in hiking mode: the banner is the way back to it, except on its own screen. After a
  // restart the session is only saved on the phone, until the way back opens it again.
  let backTo = $derived(
    $hikeSession?.hikeId ?? ($activeHike && savedHikeId() === $activeHike.id ? $activeHike.id : null)
  );
  let onHikePage = $derived(backTo !== null && page.url?.searchParams.get('hike') === backTo);

  // On the map the record button says how far and how long too: where there is no room to say it twice, it does.
  let brief = $derived(page.url?.pathname === `${base}/` && $activeHike !== null && !$forgotten && $hikeOnRecorder === $activeHike.id);

  // A hike started and never finished ($forgotten) is asked about after a while, never ended by itself:
  // a multi-day hike must not be cut short, and a forgotten one must not count as walked.

  const p = (n: number) => String(n).padStart(2, '0');
  /** An instant as a datetime-local input's value, in the phone's own time. */
  const localInput = (t: number) => {
    const d = new Date(t);
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  // One in the place of the other, with room kept for both: the banner over the map is the same height either way.
  let [going, other] = $derived($recordingPaused ? ['Recording paused', 'Hike in progress'] : ['Hike in progress', 'Recording paused']);
  let startedMs = $derived($activeHike?.startedAt ? Date.parse($activeHike.startedAt) : 0);
  // A first guess the hiker corrects: four hours after the start, never later than now.
  // Guessed once each time the question comes up, never again while it is open: the clock ticks
  // every minute, and must not overwrite a time the hiker has set.
  let endedAt = $state('');
  let guessedFor: string | null = null;
  $effect(() => {
    const id = $forgotten ? $activeHike?.id ?? null : null;
    if (id === guessedFor) return;
    guessedFor = id;
    if (id) endedAt = localInput(Math.min(startedMs + 4 * 3600_000, Date.parse(untrack(() => $clock))));
  });
  let error = $state('');
  const startedWords = $derived(startedMs
    ? new Date(startedMs).toLocaleString('en-ZA', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
    : '');

  /** The hike being finished or discarded, kept while it is: it stops being the one under way before the sheet has closed. */
  let ending = $state<{ id: string; at?: string; start?: 'discard' } | null>(null);
  // The banner is on every page, so its sheet would stay open over the page a link on it (Sign in) went to.
  let path = $derived(page.url?.pathname);
  $effect(() => {
    void path;
    untrack(() => (ending = null));
  });
  async function onfinished(id: string, done: Awaited<ReturnType<typeof finishAnyHike>>): Promise<void> {
    ending = null;
    void summariseFinished(id, done);
    await goto(hikeSummaryHref(base, id));
  }

  function finish(): void {
    if (!$activeHike) return;
    error = '';
    const t = Date.parse(endedAt); // a datetime-local value parses as local time
    if (Number.isNaN(t) || t < startedMs || t > Date.parse($clock)) {
      error = 'Pick a time after the start and not later than now.';
      return;
    }
    ending = { id: $activeHike.id, at: new Date(t).toISOString() };
  }
  function stillOn(): void {
    if (!$activeHike) return;
    sayStillOn($activeHike.id);
  }
</script>

{#snippet figures()}
  {#if $activeHike && !$forgotten}<LiveFigures hike={$activeHike} {path} {brief} />{/if}
{/snippet}

{#if backTo !== null && !onHikePage}
  <div class="banner" class:brief role="status">
    <span><a class="back" href="{base}/?hike={encodeURIComponent(backTo)}">Back to your hike{#if $pausedWords}{' '}<span class="paused">{$pausedWords}</span>{/if}</a></span>
    {#if $activeHike}<button type="button" class="end" onclick={() => (ending = { id: $activeHike!.id })}>End hike</button>{/if}
    {@render figures()}
    <button type="button" class="sos" onclick={() => emergencyOpen.set(true)}>Emergency</button>
  </div>
{:else if $activeHike && !onHikePage}
  <div class="banner" class:brief role="status">
    {#if $activeHike.routeId === null}
      <span class="going" data-other="{other}: {ownTitle($activeHike)}"><b>{going}: {ownTitle($activeHike)}</b></span>
    {:else}
      <span class="going" data-other={other}><b>{going}</b></span>
      <a href="{base}/route/{$activeHike.routeId}">Open</a>
    {/if}
    <button type="button" class="end" onclick={() => (ending = { id: $activeHike!.id })}>End hike</button>
    {@render figures()}
    <button type="button" class="sos" onclick={() => emergencyOpen.set(true)}>Emergency</button>
  </div>
{/if}
{#if $activeHike}
  {#if $forgotten}
    <div class="ask" role="group" aria-labelledby="ahb-ask">
      <p id="ahb-ask"><strong>Still on this hike?</strong> You started it {startedWords} and haven't ended it.</p>
      <label>It ended at
        <input type="datetime-local" bind:value={endedAt} min={localInput(startedMs)} max={localInput(Date.parse($clock))} />
      </label>
      <div class="row">
        <button type="button" class="primary" onclick={finish}>End the hike</button>
        <button type="button" onclick={stillOn}>I'm still on it</button>
        <button type="button" class="discard" onclick={() => (ending = { id: $activeHike!.id, start: 'discard' })}>Discard it</button>
      </div>
      {#if error}<p class="err" role="alert">{error}</p>{/if}
    </div>
  {/if}
{/if}
{#if ending}
  <EndHikeSheet hikeId={ending.id} at={ending.at} start={ending.start ?? 'finish'} onfinished={(id, done) => void onfinished(id, done)}
    ondiscarded={() => (ending = null)} onclose={() => (ending = null)} />
{/if}

<style>
  .banner {
    display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 0 0.75rem;
    padding: 0 1rem; min-height: 48px; background: var(--ks-accent-fill); color: #fff; font-weight: 600;
  }
  a {
    color: inherit; min-height: 48px; min-width: 48px; display: inline-flex;
    align-items: center; justify-content: center; text-decoration: underline;
  }
  .end {
    min-height: 48px; min-width: 48px; padding: 0; border: 0; background: none; color: inherit;
    font: inherit; font-weight: 600; text-decoration: underline; cursor: pointer;
  }
  a:focus-visible, .end:focus-visible, .sos:focus-visible { outline: 3px solid #fff; outline-offset: -3px; }
  span { flex: 1; }
  .going { display: grid; }
  .going b, .going::after { grid-area: 1 / 1; font-weight: inherit; align-self: center; }
  .going::after { content: attr(data-other); visibility: hidden; }
  /* A small phone with large text: how high goes beside Emergency on its row, so the map loses nothing to it. */
  .banner { container-type: inline-size; }
  @container (max-width: 17.5em) { .banner.brief > span { flex-basis: 45%; } }
  /* A phone's width: Emergency stays whole and on the screen, on a row of its own where large text needs it. */
  @media (max-width: 26rem) {
    .banner { padding: 0 0.5rem; column-gap: 0.4rem; }
    .end { width: min-content; line-height: 1.2; }
  }
  .back { justify-content: flex-start; flex-wrap: wrap; align-content: center; column-gap: 0.4rem; }
  .paused { display: block; flex: 1 0 100%; font-size: var(--ks-text-sm); line-height: 1.2; }
  .sos {
    min-height: 44px; padding: 0 0.9rem; border: 0; border-radius: 999px; font: inherit; font-weight: 650;
    background: #fdecea; color: #8c1d18; cursor: pointer;
  }
  .ask { display: grid; gap: 0.5rem; padding: 0.75rem 1rem; background: var(--ks-page-tonal); color: var(--ks-page-ink); }
  .ask p { margin: 0; }
  .ask label { display: grid; gap: 0.25rem; font-weight: 600; }
  .ask input { min-height: 44px; font: inherit; }
  .row { display: flex; gap: 0.5rem; flex-wrap: wrap; }
  .row button {
    min-height: 48px; padding: 0 1rem; border: 0; border-radius: 999px; font: inherit; cursor: pointer;
    background: var(--ks-page); color: inherit;
  }
  .row .primary { background: var(--ks-accent-fill); color: #fff; font-weight: 600; }
  .row .discard { color: var(--ks-error); }
  .row button:focus-visible { outline: 3px solid var(--ks-focus); outline-offset: 2px; }
  .err { color: var(--ks-error); }
</style>
