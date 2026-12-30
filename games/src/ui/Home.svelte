<script lang="ts">
  import type { Hole, Course } from '../content/types';
  import { content, regionLabel, holeById } from '../lib/content';
  import { progress, streak, DAILY_TRIES, type WeekBest } from '../lib/progress';
  import { fmtTime, fmtPar } from '../lib/geo';
  import { starsOf } from '../engine/golf';
  import HoleArt from './HoleArt.svelte';
  import Stars from './Stars.svelte';

  interface Props { day: number; today: Hole; onshare: () => void; copied: boolean; weekly: Course; weekScores: Record<string, WeekBest | undefined> }
  let { day, today, onshare, copied, weekly, weekScores }: Props = $props();
  const weekStars = $derived(weekly.holes.reduce((n, id) => n + (weekScores[id] ? starsOf(weekScores[id]!.grade) : 0), 0));
  const d = $derived($progress.daily[day]);
  const run = $derived.by(() => { void $progress; return streak(day); });
  const bestTry = $derived(d?.tries.filter((t) => t.min !== null).sort((p, q) => p.min! - q.min!)[0]);
  const left = $derived(DAILY_TRIES - (d?.tries.length ?? 0));
  const isNew = $derived(!Object.keys($progress.best).length);
  const earned = (ids: string[]) => ids.reduce((n, id) => n + ($progress.best[id] ? starsOf($progress.best[id].grade) : 0), 0);
</script>

<main>
  <section class="hero">
    <div class="art"><HoleArt hole={today} /></div>
    <div class="over">
      <p class="brand">A game from <a href="https://spoorsny.app/">Spoorsny</a></p>
      <h1>Contour Golf</h1>
      <p class="pitch">Real mountains, a start and a flag. Find the fastest line on foot.</p>
    </div>
  </section>

  <section class="daily">
    <div class="head">
      <div>
        <p class="muted">Daily hole {day}, {regionLabel(today.region)}</p>
        <h2>{today.title}</h2>
        <p class="muted">{today.about}. Par <b class="num">{fmtTime(today.par)}</b>.</p>
      </div>
      {#if run > 1}<p class="run"><b class="num">{run}</b> days running</p>{/if}
    </div>
    {#if bestTry?.grade}
      <p class="mine"><Stars n={starsOf(bestTry.grade)} /> <span><b class="num">{fmtTime(bestTry.min!)}</b>, {fmtPar(bestTry.min!, today.par)}</span></p>
    {/if}
    <div class="row">
      {#if left > 0}
        <a class="btn btn-primary" href="#/daily">{d?.tries.length ? `Walk it again, ${left} left` : "Play today's hole"}</a>
      {:else}
        <a class="btn" href="#/daily">Look at it again</a>
      {/if}
      {#if d?.tries.length}<button class="btn" onclick={onshare}>{copied ? 'Copied' : 'Share'}</button>{/if}
      {#if isNew}<a class="btn" href="#/course/first-steps/1">Learn in three holes</a>{/if}
    </div>
    {#if left <= 0}<p class="muted small">Three walks a day. A new hole comes at midnight.</p>{/if}
  </section>

  <section class="courses">
    <h2>Courses</h2>
    <ul>
      <li>
        <a href="#/weekly">
          <span class="thumb"><HoleArt hole={holeById(weekly.holes[weekly.holes.length - 1])!} /></span>
          <span class="what">
            <b>This week's course</b>
            <span class="muted">Six holes, new every Monday</span>
          </span>
          <span class="score"><b class="num">{weekStars}</b> <span class="muted">of {weekly.holes.length * 3} stars</span></span>
        </a>
      </li>
      {#each content.courses as c}
        <li>
          <a href="#/course/{c.id}">
            <span class="thumb"><HoleArt hole={holeById(c.holes[0])!} /></span>
            <span class="what">
              <b>{c.title}</b>
              <span class="muted">{c.tutorial ? 'Three short holes that teach the game' : `${c.holes.length} holes`}</span>
            </span>
            <span class="score"><b class="num">{earned(c.holes)}</b> <span class="muted">of {c.holes.length * 3} stars</span></span>
          </a>
        </li>
      {/each}
    </ul>
  </section>

  <footer>
    <p><a href="#/how">How to play</a></p>
    <p class="muted">The mountains are real: these are the maps in <a href="https://spoorsny.app/">Spoorsny</a>, the hiking app for South Africa, with the routes to walk them. The game's walking times are a model, not advice for the hill.</p>
    <p class="muted small">Map data © OpenStreetMap contributors. Elevation from Copernicus DEM.</p>
    <label class="muted"><input type="checkbox" bind:checked={$progress.sound} /> Sounds</label>
  </footer>
</main>

<style>
  main { max-width: 760px; margin: 0 auto; padding-bottom: 48px; }
  .hero { position: relative; height: min(46vh, 380px); min-height: 250px; background: #efeee7; overflow: hidden; }
  @media (min-width: 760px) { .hero { border-radius: 0 0 22px 22px; } }
  .art { position: absolute; inset: 0; }
  .over { position: absolute; left: 0; right: 0; bottom: 0; padding: 60px 20px 18px; background: linear-gradient(to top, var(--paper) 30%, rgb(246 246 242 / 0)); }
  .brand { font-size: 0.9rem; color: var(--muted); }
  .hero h1 { font-size: clamp(2.5rem, 11vw, 3.6rem); letter-spacing: -0.03em; font-weight: 800; color: var(--green); line-height: 1; margin: 2px 0 8px; }
  .pitch { font-size: 1.08rem; max-width: 30ch; }
  section.daily, section.courses, footer { padding: 0 20px; }
  .daily { margin-top: 18px; display: grid; gap: 12px; padding-bottom: 22px !important; border-bottom: 2px solid var(--ink); }
  .head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
  .daily h2 { font-size: 1.75rem; margin: 2px 0; }
  .daily b.num { color: var(--ink); }
  .run { flex: none; background: var(--mark); border-radius: 999px; padding: 4px 12px; font-size: 0.86rem; }
  .run b { font-size: 1rem; }
  .mine { font-size: 1rem; display: flex; align-items: center; gap: 8px; }
  .mine :global(.stars) { font-size: 1.3rem; }
  .row { display: flex; gap: 8px; flex-wrap: wrap; }
  .small { font-size: 0.84rem; }
  .courses { margin-top: 22px; }
  .courses h2 { font-size: 1.3rem; margin-bottom: 4px; }
  ul { list-style: none; margin: 0; padding: 0; }
  li a { display: flex; align-items: center; gap: 14px; padding: 10px 0; min-height: 76px; border-bottom: 1px solid var(--line); text-decoration: none; color: var(--ink); }
  li a:hover b { text-decoration: underline; }
  .thumb { flex: none; width: 84px; height: 60px; border-radius: 8px; overflow: hidden; background: #efeee7; }
  .what { flex: 1; display: grid; }
  .what b { font-size: 1.08rem; line-height: 1.2; }
  .what .muted, .score .muted { font-size: 0.86rem; }
  .score { text-align: right; white-space: nowrap; }
  .score b { font-size: 1.1rem; }
  footer { margin-top: 26px; display: grid; gap: 10px; font-size: 0.92rem; max-width: 62ch; }
  footer label { display: flex; gap: 8px; align-items: center; min-height: 32px; }
  footer input { width: 18px; height: 18px; accent-color: var(--green); }
</style>
