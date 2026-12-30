<script lang="ts">
  import { MAX_SCORE, QUESTIONS, at, heightRange, lengthOf } from '../engine/rules';
  import { ANYWHERE, content, dailyRound, linesOf, practiceIds, regionLabel, today } from '../lib/content';
  import { dayPoints, daysRunning, progress } from '../lib/progress';
  import Marks from './Marks.svelte';

  let { onshare, copied }: { onshare: () => void; copied: boolean } = $props();
  const points = $derived(dayPoints($progress, today));
  const started = $derived(!!$progress.daily[today]?.length);
  const over = $derived(points.length === QUESTIONS);
  const run = $derived(daysRunning($progress, today));
  const places = [ANYWHERE, ...content.regions.map((r) => r.id).filter((id) => content.practice[id])];
  const played = (id: string) => practiceIds(id).filter((q) => q in $progress.practice).length;

  /** Today's first profile, as the hills behind the name. */
  const first = dailyRound(today)[0];
  const hills = linesOf(first).then((lines) => {
    const path = lines[first.answer].path, [lo, hi] = heightRange(path), n = 90;
    return Array.from({ length: n + 1 }, (_, i) => [(i / n) * 400, 150 - ((at(path, (i / n) * lengthOf(path))[3] - lo) / (hi - lo || 1)) * 120]);
  });
  const ridge = (pts: number[][], drop: number, flip = false) => `M0 220${pts.map(([x], i) => `L${x} ${pts[flip ? pts.length - 1 - i : i][1] * (flip ? 0.7 : 1) + drop}`).join('')}L400 220Z`;
</script>

<main>
  <section class="hero">
    {#await hills then pts}
      <svg viewBox="0 0 400 220" preserveAspectRatio="none" aria-hidden="true">
        <path d={ridge(pts, 14, true)} fill="#cdd8cc" />
        <path d={ridge(pts, 40)} fill="var(--green)" />
        <path d={ridge(pts, 40).replace(/^M0 220L/, 'M').replace(/L400 220Z$/, '')} fill="none" stroke="var(--mark)" stroke-width="4" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
      </svg>
    {:catch}<span></span>{/await}
  </section>
  <section class="name">
    <p class="muted">A game from <a href="https://spoorsny.app/">Spoorsny</a></p>
    <h1>Which route is this?</h1>
    <p class="pitch">One walk seen from the side, four real routes on the map. Find the one it belongs to.</p>
  </section>

  <section class="daily">
    <div class="head">
      <div>
        <h2>Daily round {today}</h2>
        <p class="muted">Five profiles, easy to hard. The same for everyone.</p>
      </div>
      {#if run > 1}<p class="run"><b class="num">{run}</b> days running</p>{/if}
    </div>
    {#if started}<p class="mine"><Marks {points} /> {#if over}<span><b class="num">{points.reduce((a, b) => a + b, 0)}</b> of {MAX_SCORE}</span>{/if}</p>{/if}
    <div class="row">
      {#if over}
        <a class="btn" href="#/result">See today's routes</a>
        <button class="btn btn-primary" onclick={onshare}>{copied ? 'Copied' : 'Share'}</button>
      {:else}
        <a class="btn btn-primary" href="#/daily">{started ? 'Carry on' : "Play today's round"}</a>
        {#if !started}<a class="btn" href="#/how">How to play</a>{/if}
      {/if}
    </div>
    {#if over}<p class="muted small">A new round comes at midnight. Until then, practise.</p>{/if}
  </section>

  <section class="practice">
    <h2>Practice</h2>
    <p class="muted">As many as you like, easy first.</p>
    <ul>
      {#each places as id}
        <li><a href="#/practice/{id}">
          <b>{id === ANYWHERE ? 'Anywhere' : regionLabel(id)}</b>
          <span class="muted">{played(id) ? `${played(id)} of ${practiceIds(id).length} played` : `${practiceIds(id).length} profiles`}</span>
        </a></li>
      {/each}
    </ul>
  </section>

  <footer>
    <p><a href="#/how">How to play</a></p>
    <p class="muted">Every line is a route in <a href="https://spoorsny.app/">Spoorsny</a>, the hiking app for South Africa. Open one there before you walk it: this is a game, not a guide.</p>
    <p class="muted small">Many routes are from <a href="https://sites.google.com/site/mountainmeanderswiki/Home">Mountain Meanders</a>, CC BY-SA 2.5 ZA. Other routes and map data © OpenStreetMap contributors. Heights from Copernicus DEM.</p>
    <label class="muted"><input type="checkbox" bind:checked={$progress.sound} /> Sounds</label>
  </footer>
</main>

<style>
  main { max-width: 680px; margin: 0 auto; padding-bottom: 40px; }
  .hero { height: min(24vh, 200px); min-height: 120px; }
  .hero svg { width: 100%; height: 100%; display: block; }
  section:not(.hero), footer { padding: 0 20px; }
  .name { margin-top: 14px; }
  .name p:first-child { font-size: 0.9rem; }
  h1 { font-size: clamp(2.1rem, 9.4vw, 3.2rem); font-weight: 800; letter-spacing: -0.03em; color: var(--green); line-height: 1.02; margin: 2px 0 8px; }
  .pitch { font-size: 1.06rem; max-width: 34ch; }
  .daily { margin-top: 20px; display: grid; gap: 12px; padding-bottom: 22px !important; border-bottom: 2px solid var(--ink); }
  .head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
  h2 { font-size: 1.4rem; margin-bottom: 2px; }
  .run { flex: none; background: var(--mark); border-radius: 999px; padding: 4px 12px; font-size: 0.86rem; }
  .mine { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .mine b { font-size: 1.2rem; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; }
  .small { font-size: 0.84rem; }
  .practice { margin-top: 22px; }
  ul { list-style: none; margin: 6px 0 0; padding: 0; }
  li a { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 54px; border-bottom: 1px solid var(--line); text-decoration: none; color: var(--ink); }
  li a:hover b { text-decoration: underline; }
  li .muted { font-size: 0.88rem; }
  footer { margin-top: 24px; display: grid; gap: 10px; font-size: 0.92rem; }
  footer p:first-child a { display: inline-flex; min-height: 48px; align-items: center; }
  footer label { display: flex; gap: 10px; align-items: center; min-height: 48px; }
  footer input { width: 20px; height: 20px; accent-color: var(--green); }
</style>
