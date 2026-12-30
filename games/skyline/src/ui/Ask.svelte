<script lang="ts">
  import type { View } from '../content/types';
  import { content, regionLabel } from '../lib/content';
  import { km, mark, metres, spoorsnyLink, wind, type Kind, type Mark } from '../engine/rules';
  import Skyline from './Skyline.svelte';
  import Where from './Where.svelte';

  /** One question: the drawing, the map, the choices, and then the answer. */
  let { v, kind, last, onanswer, onnext }: { v: View; kind: Kind; last: boolean; onanswer: (m: Mark) => void; onnext: () => void } = $props();
  let picked = $state<number | null>(null), helped = $state(false), panel = $state<HTMLElement>();
  const LETTER = 'ABCD';
  // While the next view loads, this one is still on the page with the next question's kind: it may have no summits to tap.
  const finding = $derived(kind === 'find' && !!v.find);
  const done = $derived(picked !== null), a = $derived(v.peaks[v.answer]), options = $derived(finding ? v.find! : v.choices);
  function answer(i: number) {
    if (picked !== null) return;
    picked = i;
    onanswer(mark(i === v.answer, helped));
    // What was right is said at the top of the panel: move there, for a screen reader.
    requestAnimationFrame(() => panel?.focus({ preventScroll: true }));
  }
  /** Where the peak they chose is. */
  function about(i: number): string {
    const p = v.peaks[i];
    if (p.at) return `${p.name} is further ${p.at[0] < a.at![0] ? 'left' : 'right'}, ${km(p.km)} away.`;
    return `${p.name} is not in this view: it lies ${km(p.km)} to the ${wind(p.bearing)}.`;
  }
</script>

  <div class="stage">
    <Skyline view={v} mode={done ? 'names' : finding ? 'letters' : 'mark'} {picked} onpick={(i) => answer(i)} />
  </div>
  <main>
    <div class="ask">
      <div class="say" bind:this={panel} tabindex="-1" aria-live="polite">
        {#if !done}
          <h1>{finding ? `Which one is ${a.name}?` : 'Which peak is this?'}</h1>
          <p>From <b>{v.from.name}</b>, {metres(v.from.ele)}, looking {wind(v.bearing)}.</p>
          {#if helped}
            <p class="muted small">The names are on the map. The yellow wedge is what you see.</p>
          {:else}
            <button class="btn help" onclick={() => (helped = true)}>Name them on the map</button>
            <p class="muted small">1 point instead of 2</p>
          {/if}
        {:else}
          <h1>{picked === v.answer ? (helped ? 'Yes, 1 point' : 'Yes, 2 points') : 'Not this time'}</h1>
          <p>{picked === v.answer ? 'It is' : 'This is'} <b>{a.name}</b>, {metres(a.ele)}, {km(a.km)} to the {wind(a.bearing)} of {v.from.name}.</p>
          {#if picked !== null && picked !== v.answer}<p class="muted small">{about(picked)}</p>{/if}
        {/if}
      </div>
      <div class="where"><Where view={v} places={options} named={helped || done} answer={done ? v.answer : null} /></div>
    </div>

    {#if !done}
      <div class={['choices', finding && 'letters']}>
        {#each options as i, k}
          <button class="choice" onclick={() => answer(i)}>{finding ? LETTER[k] : v.peaks[i].name}</button>
        {/each}
      </div>
    {:else}
      <p class="muted small facts">Bearing {Math.round(v.bearing)}°, {v.fov}° wide{v.tall > 1 ? `. Heights are drawn ${v.tall} times too tall` : ''}. {regionLabel(v.region)}.</p>
      <div class="after">
        {#if content.sample}
          <a class="btn" href={spoorsnyLink()} target="_blank" rel="noopener">Open Spoorsny</a>
        {:else}
          <a class="btn" href={spoorsnyLink(v.area)} target="_blank" rel="noopener">{v.area ? 'See this place on Spoorsny' : 'Find it on Spoorsny'}</a>
        {/if}
        <button class="btn btn-primary" onclick={onnext}>{last ? 'Finish' : 'Next'}</button>
      </div>
    {/if}
  </main>

<style>
  main { flex: 1; display: flex; flex-direction: column; justify-content: space-between; gap: 12px; padding: 14px 16px max(14px, env(safe-area-inset-bottom)); }
  .ask { display: grid; grid-template-columns: minmax(0, 1fr) clamp(150px, 53%, 230px); gap: 14px; align-items: start; }
  .say { display: grid; gap: 7px; justify-items: start; outline: none; }
  .say p { font-size: 0.96rem; line-height: 1.35; }
  .say .small { font-size: 0.86rem; }
  h1 { font-size: 1.36rem; }
  .help { padding: 6px 14px; font-size: 0.92rem; border-radius: 14px; margin-top: 3px; }
  .choices { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .choices.letters { grid-auto-flow: column; grid-template-columns: none; grid-auto-columns: 1fr; }
  .choice { min-height: 54px; padding: 6px 10px; border-radius: 12px; border: 1.5px solid color-mix(in srgb, var(--ink) 45%, transparent); background: #fff; font-weight: 650; line-height: 1.18; cursor: pointer; overflow-wrap: anywhere; }
  .choice:hover { border-color: var(--ink); background: var(--raised); }
  .letters .choice { font-size: 1.15rem; font-weight: 700; }
  .after { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr); gap: 8px; }
  .after .btn { padding-inline: 12px; font-size: 0.96rem; }
  .facts { margin-top: auto; }
  .stage { border-block: 1px solid var(--line); }
  @media (max-height: 700px) {
    main { gap: 8px; padding-block: 10px; }
    .ask { grid-template-columns: minmax(0, 1fr) 150px; }
    .choice { min-height: 48px; }
  }
  @media (min-width: 860px) {
    .stage { border: 1px solid var(--line); border-radius: 14px; overflow: hidden; }
    main { padding: 0; justify-content: flex-start; }
    .ask { grid-template-columns: 1fr; }
    .where { width: min(100%, 290px); }
    .facts { margin-top: 0; }
  }
</style>
