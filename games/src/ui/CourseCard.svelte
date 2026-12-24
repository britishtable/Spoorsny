<script lang="ts">
  import type { Course } from '../content/types';
  import { holeById, regionLabel } from '../lib/content';
  import { progress } from '../lib/progress';
  import { fmtTime } from '../lib/geo';
  import { starsOf, GRADE_NAME } from '../engine/golf';
  import HoleArt from './HoleArt.svelte';
  import Stars from './Stars.svelte';

  let { course }: { course: Course } = $props();
  const holes = $derived(course.holes.map((id) => holeById(id)!));
  const played = $derived(holes.filter((h) => $progress.best[h.id]));
  const total = $derived(played.reduce((n, h) => n + Math.round($progress.best[h.id].min), 0));
  const parSoFar = $derived(played.reduce((n, h) => n + h.par, 0));
  const stars = $derived(played.reduce((n, h) => n + starsOf($progress.best[h.id].grade), 0));
  const next = $derived(Math.max(0, holes.findIndex((h) => !$progress.best[h.id])));
  const TYPE = { classic: 'Fastest line', energy: 'Limited energy', beacons: 'Two beacons' };
</script>

<main>
  <p><a href="#/">All courses</a></p>
  <h1>{course.title}</h1>
  <p class="muted">{course.tutorial ? `Three short holes on ${regionLabel(course.region)} that teach the game.` : `${holes.length} holes. Three stars a hole for beating the course setter.`}</p>

  <div class="sum">
    <span><b class="num">{stars}</b> of {holes.length * 3} stars</span>
    {#if played.length}
      <span><b class="num">{fmtTime(total)}</b> over {played.length} {played.length === 1 ? 'hole' : 'holes'}, par {fmtTime(parSoFar)}</span>
    {/if}
    <a class="btn btn-primary" href="#/course/{course.id}/{next + 1}">{played.length === 0 ? 'Start the course' : played.length < holes.length ? `Play hole ${next + 1}` : 'Play it again'}</a>
  </div>

  <ol>
    {#each holes as h, i}
      <li>
        <a href="#/course/{course.id}/{i + 1}">
          <span class="n num">{i + 1}</span>
          <span class="thumb"><HoleArt hole={h} /></span>
          <span class="what">
            <b>{h.title}</b>
            <span class="muted">{TYPE[h.type]}, par {fmtTime(h.par)}</span>
          </span>
          <span class="score">
            {#if $progress.best[h.id]}<Stars n={starsOf($progress.best[h.id].grade)} /><span class="muted">{fmtTime($progress.best[h.id].min)}, {GRADE_NAME[$progress.best[h.id].grade].toLowerCase()}</span>
            {:else}<span class="muted">Not played</span>{/if}
          </span>
        </a>
      </li>
    {/each}
  </ol>
  <p class="muted foot">Like the look of these mountains? <a href="https://spoorsny.app/">Spoorsny</a> has the real routes on them.</p>
</main>

<style>
  main { max-width: 760px; margin: 0 auto; padding: 18px 20px 48px; }
  h1 { font-size: clamp(1.8rem, 7vw, 2.4rem); margin: 10px 0 6px; }
  .sum { display: flex; align-items: center; gap: 8px 18px; flex-wrap: wrap; margin: 16px 0 6px; padding: 12px 0; border-top: 2px solid var(--ink); border-bottom: 2px solid var(--ink); }
  .sum b { font-size: 1.15rem; }
  .sum .btn { margin-left: auto; }
  ol { list-style: none; margin: 0; padding: 0; }
  li a { display: flex; align-items: center; gap: 12px; padding: 10px 0; min-height: 80px; border-bottom: 1px solid var(--line); text-decoration: none; color: var(--ink); }
  li a:hover b { text-decoration: underline; }
  .n { width: 1.4rem; font-size: 1.25rem; color: var(--green); text-align: center; }
  .thumb { flex: none; width: 84px; height: 60px; border-radius: 8px; overflow: hidden; background: #efeee7; }
  .what { flex: 1; min-width: 0; display: grid; }
  .what b { font-size: 1.08rem; line-height: 1.2; }
  .what .muted, .score .muted { font-size: 0.86rem; }
  .score { display: grid; justify-items: end; text-align: right; font-size: 1.1rem; }
  .foot { margin-top: 22px; }
</style>
