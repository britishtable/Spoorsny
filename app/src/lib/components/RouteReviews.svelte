<script lang="ts">
  import { fetchRouteReviews, phrase, formatMonth, answerWords } from '../reviews/reviews';
  import type { PublicReview, RouteReviews as Loaded, Question } from '../reviews/reviews';
  import { tick } from 'svelte';
  import { base } from '$app/paths';
  import { session } from '../account/session';
  import { formatAsOf } from '../reports/age';
  import { hikes, isLocked, viewer } from '../journal/store';
  import ReportDialog from './ReportDialog.svelte';

  let { routeId }: { routeId: string } = $props();

  const SHOWN = 5;
  const QUESTIONS: { q: Question; title: (graded: boolean) => string }[] = [
    { q: 'difficulty', title: (g) => (g ? 'Compared with its grade' : 'How hard it was') },
    { q: 'enjoyment', title: () => 'Enjoyment' },
    { q: 'safety', title: () => 'Felt safe' },
    { q: 'navigation', title: () => 'Finding the way' },
    { q: 'water', title: () => 'Water' }
  ];

  let result = $state<(Loaded & { asOf?: string }) | 'offline' | 'unavailable' | null>(null);
  let all = $state(false);
  /** Reviews this reader has reported: gone from the list at once, whatever the server later says. */
  let reported = $state<Set<string>>(new Set());
  let reporting = $state<{ review: PublicReview; opener: HTMLElement } | null>(null);
  let heading = $state<HTMLElement>();

  /** Who is reading: the list leaves out the people they blocked, so signing in or out reads it again. */
  let reader = $derived($session?.id ?? null);

  // Client-side only: route pages are prerendered, and GitHub Pages has no API.
  $effect(() => {
    const id = routeId;
    void reader;
    result = null;
    all = false;
    reported = new Set();
    let abandoned = false;
    void fetchRouteReviews(id).then((r) => { if (!abandoned) result = r; });
    return () => { abandoned = true; };
  });

  let loaded = $derived(typeof result === 'object' && result !== null ? result : null);
  let reviews = $derived(loaded ? loaded.reviews.filter((r) => !reported.has(r.reviewId)) : []);
  let list = $derived(all ? reviews : reviews.slice(0, SHOWN));
  /** A review is your own when its id is a hike in your journal. */
  const isOwn = (r: PublicReview) => { const h = $hikes.get(r.reviewId); return !!h && !isLocked(h, $viewer); };

  async function closeReport() {
    const opener = reporting?.opener;
    reporting = null;
    await tick();
    // The reported review has left the list, and its link with it: focus goes to the section's heading.
    (opener?.isConnected ? opener : heading)?.focus();
  }
</script>

{#if result === 'offline'}
  <section class="reviews"><h2>Reviews</h2><p class="muted">Reviews need a connection.</p></section>
{:else if loaded}
  <section class="reviews">
    <h2 tabindex="-1" bind:this={heading}>Reviews</h2>
    {#if loaded.asOf}<p class="muted" role="note">No signal: reviews {formatAsOf(loaded.asOf, new Date())}.</p>{/if}
    {#if reviews.length === 0}
      <p class="muted">No reviews yet.</p>
    {:else}
      <p class="muted">{loaded.people === 1 ? '1 person has' : `${loaded.people} people have`} reviewed this route.</p>
      <dl class="summary">
        {#each QUESTIONS as { q, title } (q)}
          {@const counts = loaded.summary[q]}
          <div class="q">
            <dt>{title(loaded.graded)}</dt>
            {#if counts}
              {#each phrase(q, counts, loaded.graded) as line (line)}<dd>{line}</dd>{/each}
            {:else}
              <dd class="muted">Not enough reviews yet</dd>
            {/if}
          </div>
        {/each}
      </dl>
      <ul class="list">
        {#each list as r, i (i)}
          {@const when = formatMonth(r.month, r.dateRecorded)}
          {@const words = answerWords(r)}
          <li>
            <!-- Spaces are explicit {' '}: Svelte 5 trims whitespace at an element's edge. -->
            <p class="who"><strong>{#if $session && r.userId}<a href="{base}/profile?id={encodeURIComponent(r.userId)}">{r.displayName}</a>{:else}{r.displayName}{/if}</strong>{#if when}{' '}<span class="muted">{when}</span>{/if}</p>
            {#if words.length}<p class="ans">{words.join(', ')}</p>{/if}
            {#if r.safetyNote}<p class="text"><span class="muted">What happened:</span>{' '}{r.safetyNote}</p>{/if}
            {#if r.note}<p class="text">{r.note}</p>{/if}
            {#if $session && !isOwn(r)}
              <button type="button" class="report" aria-label="Report {r.displayName}'s review"
                onclick={(e) => (reporting = { review: r, opener: e.currentTarget })}>Report</button>
            {/if}
          </li>
        {/each}
      </ul>
      {#if !all && reviews.length > SHOWN}
        <button type="button" onclick={() => (all = true)}>Show {reviews.length - SHOWN} more</button>
      {/if}
    {/if}
  </section>
{/if}

{#if reporting}
  <ReportDialog target={{ type: 'HIKE', id: reporting.review.reviewId, label: `${reporting.review.displayName}'s review` }}
    onclose={() => void closeReport()} onsent={() => { if (reporting) reported = new Set([...reported, reporting.review.reviewId]); }} />
{/if}

<style>
  .reviews { margin-top: 1.5rem; display: grid; gap: 0.6rem; }
  h2 { margin: 1rem 0 0; }
  p { margin: 0; }
  .muted { opacity: 0.75; }
  .summary { margin: 0; display: grid; gap: 0.6rem; }
  .q { padding: 0.25rem 0.6rem; border-left: 3px solid var(--ks-accent-fill); display: grid; gap: 0.1rem; }
  dt { font-weight: 600; }
  dd { margin: 0; }
  .list { list-style: none; margin: 0.5rem 0 0; padding: 0; display: grid; gap: 0.9rem; }
  .list li { display: grid; gap: 0.2rem; }
  .who { overflow-wrap: anywhere; }
  .who a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
  .ans { font-weight: 600; }
  .text { overflow-wrap: anywhere; white-space: pre-wrap; max-width: 65ch; }
  button {
    min-height: 48px; padding: 0 1rem; font: inherit; cursor: pointer; box-sizing: border-box; width: 100%;
    border: 0; border-radius: 999px;
    background: var(--ks-page-tonal); color: inherit;
  }
  button.report {
    width: auto; min-height: 44px; padding: 0 0.5rem; justify-self: start; background: none; font-size: var(--ks-text-sm);
    text-decoration: underline; opacity: 0.8;
  }
  button:focus-visible { outline: 3px solid var(--ks-focus); outline-offset: 2px; }
</style>
