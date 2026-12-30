<script lang="ts">
  import { untrack } from 'svelte';
  import { loadView } from '../lib/content';
  import { total, type Mark, type Question } from '../engine/rules';
  import Ask from './Ask.svelte';

  /** Asks the questions one after another. `marks` are those already given, for a round taken up again. */
  let { title, questions, marks: before = [], daily = false, onmark, ondone }:
    { title: string; questions: Question[]; marks?: Mark[]; daily?: boolean; onmark: (id: string, m: Mark) => void; ondone: () => void } = $props();

  let marks = $state<Mark[]>(untrack(() => [...before]));
  let n = $state(untrack(() => before.length));
  const q = $derived(questions[n]);
  const load = $derived(q ? loadView(q.id) : null);
  $effect(() => { const next = questions[n + 1]; if (next) void loadView(next.id).catch(() => {}); });
  $effect(() => { if (!q) ondone(); });

  function next() { n++; scrollTo(0, 0); }
</script>

<div class="round">
  <header>
    <a class="back" href="#/" aria-label="Back to the start"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg></a>
    <b>{title}</b>
    <span class="tally">
      {#if daily}
        {#each questions as _, i}<i class={{ now: i === n, full: marks[i] === 2, half: marks[i] === 1, none: marks[i] === 0 }}></i>{/each}
        <span class="sr">Question {Math.min(n + 1, questions.length)} of {questions.length}.</span>
      {/if}
      <span class="num">{total(marks)}</span> <span class="muted small">of {marks.length * 2}</span>
    </span>
  </header>

  {#if q && load}
    {#await load}
      <div class="wait muted">Drawing the view…</div>
    {:then v}
      {#key v.id}<Ask {v} kind={q.kind} last={n + 1 >= questions.length} onanswer={(m) => { marks.push(m); onmark(v.id, m); }} onnext={next} />{/key}
    {:catch}
      <div class="wait"><p>The view did not load. Check your connection.</p><button class="btn" onclick={() => location.reload()}>Try again</button></div>
    {/await}
  {/if}
</div>

<style>
  .round { min-height: 100dvh; display: flex; flex-direction: column; max-width: 1080px; margin: 0 auto; }
  header { display: flex; align-items: center; gap: 4px; padding-right: 16px; min-height: 48px; }
  header b { flex: 1; font-size: 0.98rem; line-height: 1.2; }
  .back { width: 48px; height: 48px; display: grid; place-items: center; }
  .back svg { width: 24px; fill: none; stroke: var(--ink); stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
  .tally { display: flex; align-items: center; gap: 5px; }
  /* Right is filled, right with help is half filled, wrong is empty with a bar: told apart without colour. */
  .tally i { width: 12px; height: 12px; border-radius: 50%; border: 1.5px solid var(--line); }
  .tally i.now { border-color: var(--ink); border-width: 2px; }
  .tally i.full { background: var(--green); border-color: var(--green); }
  .tally i.half { background: linear-gradient(90deg, var(--green) 50%, transparent 50%); border-color: var(--green); }
  .tally i.none { border-color: var(--stop); background: linear-gradient(transparent 38%, var(--stop) 38% 62%, transparent 62%); }
  .tally i:last-of-type { margin-right: 6px; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .wait { flex: 1; display: grid; place-content: center; gap: 12px; text-align: center; padding: 24px; }
  @media (min-width: 860px) {
    .round { display: grid; grid-template-columns: minmax(0, 1.75fr) minmax(300px, 1fr); grid-template-rows: auto auto; padding: 12px 16px; column-gap: 20px; align-content: start; }
    header { grid-column: 1 / -1; padding-right: 0; }
    .wait { grid-column: 1 / -1; min-height: 50vh; }
  }
</style>
