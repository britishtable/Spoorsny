<script lang="ts">
  import { content, loadView } from '../lib/content';
  import { metres, ROUND, spoorsnyLink, total, type Mark, type Question } from '../engine/rules';
  import { progress, run } from '../lib/progress';
  import Share from './Share.svelte';

  let { day, marks, questions }: { day: number; marks: Mark[]; questions: Question[] } = $props();
  const WORD = ['Missed', 'With the map', 'Named'], sum = $derived(total(marks));
  const said = $derived(sum === 10 ? 'You know your mountains.' : sum >= 7 ? 'A good eye.' : sum >= 4 ? 'You will know them next time.' : 'Now you have met five mountains.');
  const days = $derived(run($progress, day));
</script>

<main>
  <p><a class="back" href="#/">Back</a></p>
  <p class="muted">Round {day}</p>
  <h1><span class="num">{sum}</span> of {ROUND * 2} points</h1>
  <p class="said">{said}{#if days > 1}&nbsp;That is {days} days running.{/if}</p>
  <ol>
    {#each questions as q, i}
      <li>
        {#await loadView(q.id) then v}
          <span class="what"><b>{v.peaks[v.answer].name}</b><span class="muted small">{metres(v.peaks[v.answer].ele)}, from {v.from.name}</span></span>
          <span class="mark m{marks[i]}">{WORD[marks[i]]}</span>
          {#if !content.sample}<a class="see" href={spoorsnyLink(v.area)} target="_blank" rel="noopener" aria-label="{v.peaks[v.answer].name} on Spoorsny">See</a>{/if}
        {:catch}<span class="muted">This view did not load.</span>{/await}
      </li>
    {/each}
  </ol>
  <div class="row"><Share {day} {marks} primary /><a class="btn" href="#/">Practise a region</a></div>
  <p class="muted small">A new round comes at midnight.</p>
</main>

<style>
  main { max-width: 560px; margin: 0 auto; padding: 0 20px 48px; display: grid; gap: 10px; }
  .back { display: inline-flex; align-items: center; min-height: 48px; }
  h1 { font-size: 2rem; } h1 .num { font-size: 3.2rem; color: var(--green); letter-spacing: -0.03em; }
  .said { font-size: 1.08rem; }
  ol { list-style: none; margin: 8px 0; padding: 0; border-top: 2px solid var(--ink); }
  li { display: flex; align-items: center; gap: 12px; min-height: 64px; border-bottom: 1px solid var(--line); }
  .what { flex: 1; display: grid; line-height: 1.3; }
  .mark { font-size: 0.86rem; font-weight: 600; }
  .m2 { color: var(--green); } .m0 { color: var(--stop); }
  .see { min-width: 48px; min-height: 48px; display: grid; place-items: center; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; }
</style>
