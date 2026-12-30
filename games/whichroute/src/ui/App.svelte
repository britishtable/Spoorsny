<script lang="ts">
  import { get } from 'svelte/store';
  import { isDone, nextPractice, pointsFor, QUESTIONS } from '../engine/rules';
  import { ANYWHERE, dailyRound, linesOf, practiceIds, question, regionLabel, today } from '../lib/content';
  import { dayPoints, progress, recordDaily, recordPractice } from '../lib/progress';
  import { go, route } from '../lib/route';
  import { shareText } from '../lib/share';
  import Home from './Home.svelte';
  import HowTo from './HowTo.svelte';
  import Result from './Result.svelte';

  const round = dailyRound(today);
  const reached = () => dayPoints(get(progress), today).length;

  /** The question on the table, and how it is played: the daily round's next, or one to practise. */
  type Table = { id: string; label: string; daily: number | null; before: number[] };
  let table = $state.raw<Table | null>(null);
  function deal() {
    const r = get(route);
    if (r.page === 'daily') {
      const i = reached();
      if (i >= QUESTIONS) { go('#/result'); return; }
      table = { id: round[i].id, label: `Daily round ${today}, ${i + 1} of ${QUESTIONS}`, daily: i, before: get(progress).daily[today]?.[i] ?? [] };
    } else if (r.page === 'practice') {
      const id = nextPractice(practiceIds(r.region), Object.keys(get(progress).practice));
      if (!id) { go('#/'); return; }
      table = { id, label: r.region === ANYWHERE ? 'Practice, anywhere' : 'Practice', daily: null, before: [] };
    } else {
      table = null;
      // A result to look at only once there is one.
      if (r.page === 'result' && reached() < QUESTIONS) go('#/');
    }
    tries = 0;
  }
  let tries = $state(0);
  $effect(() => { void $route; deal(); });

  // The map is most of the download, so it is fetched when a question is opened, not for the home page.
  const load = $derived.by(() => { void tries; return table && Promise.all([import('./Play.svelte'), linesOf(question(table.id))]); });

  function picked(t: Table, picks: number[]) {
    const q = question(t.id);
    if (t.daily !== null) recordDaily(today, t.daily, picks);
    else if (isDone(picks, q.answer)) recordPractice(q.id, pointsFor(picks, q.answer));
  }

  let copied = $state(false);
  async function share() {
    const text = shareText(today, dayPoints(get(progress), today));
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); copied = true; setTimeout(() => (copied = false), 2000); }
    } catch { /* the share sheet was closed */ }
  }
</script>

{#if table && load}
  {#key table}
    {#await load}
      <p class="wait">Unfolding the map…</p>
    {:then [play, lines]}
      <play.default q={question(table.id)} {lines} label={table.label} before={table.before} onpick={(p) => picked(table!, p)}
        nextLabel={table.daily === null || table.daily + 1 < QUESTIONS ? 'Next profile' : 'See your score'} onnext={deal} />
    {:catch}
      <div class="wait"><p>This profile could not be fetched. Check your connection.</p><p><button class="btn btn-primary" onclick={() => tries++}>Try again</button> <a class="btn" href="#/">Home</a></p></div>
    {/await}
  {/key}
{:else if $route.page === 'how'}<HowTo />
{:else if $route.page === 'result'}<Result onshare={share} {copied} />
{:else}<Home onshare={share} {copied} />{/if}

<style>
  .wait { padding: 30vh 24px 0; text-align: center; color: var(--muted); display: grid; gap: 14px; }
</style>
