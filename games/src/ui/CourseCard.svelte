<script lang="ts">
  import type { Course } from '../content/types';
  import { holeById, regionLabel } from '../lib/content';
  import { progress, type WeekBest } from '../lib/progress';
  import { fmtTime } from '../lib/geo';
  import { starsOf, GRADE_NAME } from '../engine/golf';
  import HoleArt from './HoleArt.svelte';
  import Stars from './Stars.svelte';

  interface Props {
    course: Course;
    /** The scores this card shows. Absent: each hole's best of all time. The weekly course keeps its own. */
    scores?: Record<string, WeekBest | undefined>;
    /** Where the card and its holes are: "#/course/cape-town" and "#/course/cape-town/3". */
    at?: string;
    /** The line under the title. */
    intro?: string;
    /** Given, a finished card offers to share its score. */
    onshare?: () => void;
    copied?: boolean;
  }
  let { course, scores, at = `#/course/${course.id}`, intro, onshare, copied = false }: Props = $props();
  const holes = $derived(course.holes.map((id) => holeById(id)!));
  const got = $derived<Record<string, WeekBest | undefined>>(scores ?? $progress.best);
  const played = $derived(holes.filter((h) => got[h.id]));
  const total = $derived(played.reduce((n, h) => n + Math.round(got[h.id]!.min), 0));
  const parSoFar = $derived(played.reduce((n, h) => n + h.par, 0));
  const stars = $derived(played.reduce((n, h) => n + starsOf(got[h.id]!.grade), 0));
  const next = $derived(Math.max(0, holes.findIndex((h) => !got[h.id])));
  // A course that goes to more than one region says where each hole is.
  const mixed = $derived(new Set(holes.map((h) => h.region)).size > 1);
  const TYPE = { classic: 'Fastest line', energy: 'Limited energy', beacons: 'Two beacons' };
</script>

<main>
  <p><a href="#/">All courses</a></p>
  <h1>{course.title}</h1>
  <p class="muted">{intro ?? (course.tutorial ? `Three short holes on ${regionLabel(course.region)} that teach the game.` : `${holes.length} holes. Three stars a hole for beating the course setter.`)}</p>

  <div class="sum">
    <span><b class="num">{stars}</b> of {holes.length * 3} stars</span>
    {#if played.length}
      <span><b class="num">{fmtTime(total)}</b> over {played.length} {played.length === 1 ? 'hole' : 'holes'}, par {fmtTime(parSoFar)}</span>
    {/if}
    <span class="go">
      {#if onshare && played.length === holes.length}<button class="btn" onclick={onshare}>{copied ? 'Copied' : 'Share'}</button>{/if}
      <a class="btn btn-primary" href="{at}/{next + 1}">{played.length === 0 ? 'Start the course' : played.length < holes.length ? `Play hole ${next + 1}` : 'Play it again'}</a>
    </span>
  </div>

  <ol>
    {#each holes as h, i}
      <li>
        <a href="{at}/{i + 1}">
          <span class="n num">{i + 1}</span>
          <span class="thumb"><HoleArt hole={h} /></span>
          <span class="what">
            <b>{h.title}</b>
            {#if mixed}<span class="muted">{regionLabel(h.region)}</span>{/if}
            <span class="muted">{TYPE[h.type]}, par {fmtTime(h.par)}</span>
          </span>
          <span class="score">
            {#if got[h.id]}<Stars n={starsOf(got[h.id]!.grade)} /><span class="muted">{fmtTime(got[h.id]!.min)}, {GRADE_NAME[got[h.id]!.grade].toLowerCase()}</span>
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
  .sum .go { margin-left: auto; display: flex; gap: 8px; flex-wrap: wrap; }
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
