<script lang="ts">
  import { MAX_SCORE, verdict } from '../engine/rules';
  import { dailyRound, linesOf, pageOf, regionLabel, today } from '../lib/content';
  import { dayPoints, daysRunning, progress } from '../lib/progress';
  import { distanceWords, metres } from '../lib/words';
  import Marks from './Marks.svelte';

  /** Today's round once it is played: the score, and the five routes to go and look at. */
  let { onshare, copied }: { onshare: () => void; copied: boolean } = $props();
  const points = $derived(dayPoints($progress, today));
  const score = $derived(points.reduce((a, b) => a + b, 0));
  const run = $derived(daysRunning($progress, today));
  const round = dailyRound(today);
  const routes = Promise.all(round.map(async (q) => (await linesOf(q))[q.answer]));
</script>

<main>
  <p class="muted">Daily round {today}</p>
  <h1><span class="num">{score}</span> of {MAX_SCORE}</h1>
  <p class="lead">{verdict(score)}.{#if run > 1} <span class="nb">{run} days running.</span>{/if}</p>
  <p class="marks"><Marks {points} /></p>

  <h2>Today's routes</h2>
  {#await routes then list}
    <ul>
      {#each list as r, i}
        <li><a href={pageOf(r)} target="_blank" rel="noopener">
          <span><b>{r.title}</b><span class="muted">{regionLabel(round[i].region)}. {distanceWords(r)}, {metres(r.up)} up</span></span>
          <span class="open">Open</span>
        </a></li>
      {/each}
    </ul>
    {#if list.some((r) => r.mm)}<p class="muted small">Mountain Meanders routes: {#each list.filter((r) => r.mm) as r, i}{i ? ', ' : ''}<a href={r.mm} target="_blank" rel="noopener">{r.title}</a>{/each}. CC BY-SA 2.5 ZA.</p>{/if}
  {:catch}
    <p class="muted">The routes could not be fetched. Check your connection and open this page again.</p>
  {/await}
  <div class="bar">
    <a class="btn" href="#/">Home</a>
    <button class="btn btn-primary" onclick={onshare}>{copied ? 'Copied' : 'Share your score'}</button>
  </div>
</main>

<style>
  main { max-width: 620px; margin: 0 auto; padding: 26px 20px 96px; }
  h1 { font-size: 3rem; font-weight: 800; color: var(--green); letter-spacing: -0.03em; }
  .lead { font-size: 1.15rem; margin-top: 4px; }
  .nb { white-space: nowrap; }
  .marks { margin: 14px 0 26px; }
  h2 { font-size: 1.3rem; }
  ul { list-style: none; margin: 4px 0 12px; padding: 0; }
  li a { display: flex; justify-content: space-between; align-items: center; gap: 12px; min-height: 64px; padding: 8px 0; border-bottom: 1px solid var(--line); color: var(--ink); text-decoration: none; }
  li a > span:first-child { display: grid; min-width: 0; }
  li b { line-height: 1.25; overflow-wrap: anywhere; }
  li .muted { font-size: 0.88rem; }
  .open { color: var(--green); font-weight: 600; text-decoration: underline; }
  .small { font-size: 0.84rem; }
  .bar { position: fixed; left: 0; right: 0; bottom: 0; background: var(--paper); border-top: 1px solid var(--line); padding: 10px 16px max(10px, env(safe-area-inset-bottom)); display: flex; gap: 8px; justify-content: center; }
  .bar .btn-primary { flex: 1; max-width: 420px; }
</style>
