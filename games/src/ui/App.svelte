<script lang="ts">
  import { route, go } from '../lib/route';
  import { courseById, holeById, dailyHole, dayNumber, regionLabel } from '../lib/content';
  import { progress, recordDaily, DAILY_TRIES } from '../lib/progress';
  import { shareText } from '../lib/share';
  import Home from './Home.svelte';
  import CourseCard from './CourseCard.svelte';
  import HowTo from './HowTo.svelte';

  // The map is most of the download, so it is fetched when a hole is opened, not for the home page.
  const onHole = $derived($route.page === 'play' || $route.page === 'daily');
  const playModule = $derived(onHole ? import('./Play.svelte') : null);

  const day = dayNumber();
  const today = dailyHole(day);
  const COACH = [
    'Tap the map to place a pin: your line bends through it. A pin on a path turns yellow, and between two yellow pins you follow the path.',
    'Paths are fast and open ground is slow, steep ground slowest. Where the contour lines crowd together it is steep.',
    'Red hatching is too steep to cross on open ground. Go round it, or find a path through: paths cross anything.'
  ];

  const course = $derived($route.page === 'play' || $route.page === 'course' ? courseById($route.course) : undefined);
  const playing = $derived($route.page === 'play' && course ? holeById(course.holes[$route.index]) : undefined);
  const todays = $derived($progress.daily[day]);
  const i = $derived($route.page === 'play' ? $route.index : 0);

  let copied = $state(false);
  async function share() {
    const text = shareText(day, today, $progress.daily[day]);
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ text });
      else { await navigator.clipboard.writeText(text); copied = true; setTimeout(() => (copied = false), 2000); }
    } catch { /* the share sheet was closed */ }
  }
  // An address that leads nowhere goes home.
  $effect(() => { if (($route.page === 'play' && !playing) || ($route.page === 'course' && !course)) go('/'); });
</script>

{#if onHole && playModule}
{#await playModule}
  <p class="wait">Getting the map…</p>
{:then { default: Play }}
{#if $route.page === 'daily'}
  {#key 'daily'}
    <Play hole={today} label="Daily hole {day}, {regionLabel(today.region)}" triesAllowed={DAILY_TRIES} triesUsed={todays?.tries.length ?? 0}
      onwalk={(min, grade) => recordDaily(day, min, grade)} nextLabel="Done" onnext={() => go('/')} onback={() => go('/')}>
      {#snippet extra()}<button class="btn" onclick={share}>{copied ? 'Copied' : 'Share'}</button>{/snippet}
    </Play>
  {/key}
{:else if $route.page === 'play' && course && playing}
  {#key playing.id}
    <Play hole={playing} label="Hole {i + 1} of {course.holes.length}" coach={course.tutorial ? COACH[i] : undefined}
      nextLabel={i + 1 < course.holes.length ? 'Next hole' : 'See the scorecard'}
      onnext={() => go(i + 1 < course.holes.length ? `/course/${course.id}/${i + 2}` : `/course/${course.id}`)}
      onback={() => go(`/course/${course.id}`)} />
  {/key}
{/if}
{:catch}
  <p class="wait">The map did not load. Check your connection and <a href={location.href} onclick={() => location.reload()}>try again</a>.</p>
{/await}
{:else if $route.page === 'course' && course}
  <CourseCard {course} />
{:else if $route.page === 'how'}
  <HowTo />
{:else}
  <Home {day} {today} onshare={share} {copied} />
{/if}

<style>
  .wait { padding: 30vh 24px 0; text-align: center; color: var(--muted); }
</style>
