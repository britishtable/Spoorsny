<script lang="ts">
  import { content, loadView } from '../lib/content';
  import { progress, run } from '../lib/progress';
  import { ROUND, total, type Mark, type Question } from '../engine/rules';
  import Skyline from './Skyline.svelte';
  import Share from './Share.svelte';

  let { day, today, marks }: { day: number; today: Question[]; marks: Mark[] } = $props();
  const days = $derived(run($progress, day)), done = $derived(marks.length >= ROUND);
  const list = $derived(content.regions.map((r) => {
    const all = content.views.filter((v) => v.region === r.id);
    return { ...r, of: all.length, met: all.filter((v) => $progress.seen[v.id] > 0).length };
  }));
</script>

<main>
  <section class="hero">
    {#await loadView(today[0].id) then v}<div class="art"><Skyline view={v} mode="bare" /></div>{:catch}{''}{/await}
    <div class="over">
      <p class="brand">A game from <a href="https://spoorsny.app/">Spoorsny</a></p>
      <h1>Skyline</h1>
    </div>
  </section>

  <section class="daily">
    <p class="pitch">A mountain skyline, drawn as it is seen from a real lookout. Which peak is that?</p>
    <div class="head">
      <div>
        <h2>Today's five</h2>
        <p class="muted">{done ? `You scored ${total(marks)} of ${ROUND * 2}. A new round comes at midnight.` : `Round ${day}, the same for everyone. Easy first.`}</p>
      </div>
      {#if days > 1}<p class="run"><b class="num">{days}</b> days running</p>{/if}
    </div>
    <div class="row">
      <a class={['btn', !done && 'btn-primary']} href="#/daily">{done ? 'See your round' : marks.length ? `Carry on from ${marks.length + 1} of ${ROUND}` : 'Play'}</a>
      {#if done}<Share {day} {marks} primary />{:else}<a class="btn" href="#/how">How to play</a>{/if}
    </div>
  </section>

  <section class="regions">
    <h2>Practise a region</h2>
    <ul>
      {#each list as r}
        <li><a href="#/practice/{r.id}"><b>{r.label}</b><span class="muted small">{r.met ? `${r.met} of ${r.of} named` : `${r.of} views`}</span></a></li>
      {/each}
    </ul>
  </section>

  <footer>
    {#if done}<p><a href="#/how">How to play</a></p>{/if}
    <p class="muted">The drawings are worked out from the shape of the ground, so what stands in front of what is right. Trees and buildings are left out. Find walks on these mountains in <a href="https://spoorsny.app/">Spoorsny</a>, the hiking app for South Africa.</p>
    <p class="muted small">Names © OpenStreetMap contributors. Elevation data from Copernicus DEM.</p>
  </footer>
</main>

<style>
  main { max-width: 620px; margin: 0 auto; padding-bottom: 48px; }
  .hero { position: relative; aspect-ratio: 2000 / 1500; background: var(--sheet); overflow: hidden; }
  .art { position: absolute; inset: auto 0 0; }
  .hero::after { content: ''; position: absolute; inset: auto 0 0; height: 26%; background: linear-gradient(to top, var(--paper), rgb(246 246 242 / 0)); }
  .over { position: absolute; left: 20px; top: 16px; z-index: 1; }
  .brand { font-size: 0.9rem; color: var(--muted); }
  h1 { font-size: clamp(2.5rem, 11vw, 3.4rem); letter-spacing: -0.03em; font-weight: 800; color: var(--green); line-height: 1; margin-top: 2px; }
  section.daily, section.regions, footer { padding: 0 20px; }
  .daily { display: grid; gap: 14px; margin-top: 4px; }
  .pitch { font-size: 1.12rem; max-width: 34ch; }
  .head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
  h2 { font-size: 1.4rem; margin-bottom: 2px; }
  .run { flex: none; background: var(--mark); border-radius: 999px; padding: 4px 12px; font-size: 0.86rem; }
  .run b { font-size: 1rem; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; } .row .btn-primary { flex: 1; max-width: 260px; }
  .regions { margin-top: 30px; }
  ul { list-style: none; margin: 0; padding: 0; }
  li a { display: flex; align-items: center; justify-content: space-between; gap: 14px; min-height: 54px; border-bottom: 1px solid var(--line); text-decoration: none; color: var(--ink); }
  li a:hover b { text-decoration: underline; }
  footer { margin-top: 26px; display: grid; gap: 10px; font-size: 0.92rem; }
</style>
