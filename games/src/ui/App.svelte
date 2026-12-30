<script lang="ts">
  import { route, go } from '../lib/route';
  import { content, courseById, holeById, dailyHole, dayNumber, regionLabel } from '../lib/content';
  import { progress, recordDaily, recordWeekly, DAILY_TRIES } from '../lib/progress';
  import { shareText, weeklyShareText, shareOrCopy } from '../lib/share';
  import { weekNumber, weeklyCourse, daysToNextWeek } from '../lib/weekly';
  import { unpackPins } from '../lib/challenge';
  import Home from './Home.svelte';
  import CourseCard from './CourseCard.svelte';
  import HowTo from './HowTo.svelte';

  // The map is most of the download, so it is fetched when a hole is opened, not for the home page.
  const onHole = $derived($route.page === 'play' || $route.page === 'daily' || $route.page === 'weekplay' || $route.page === 'challenge');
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

  // The week's course: six holes for everyone, with scores of their own for the week.
  const week = weekNumber(day);
  const tutorial = new Set(content.courses.filter((c) => c.tutorial).flatMap((c) => c.holes));
  const weekly = weeklyCourse(week, content.holes, tutorial);
  const weekHoles = weekly.holes.map((id) => holeById(id)!);
  const weekScores = $derived($progress.weekly[week] ?? {});
  const wi = $derived($route.page === 'weekplay' ? $route.index : 0);
  const weekPlaying = $derived($route.page === 'weekplay' ? weekHoles[$route.index] : undefined);
  const nextWeek = daysToNextWeek(day);

  // A friend's line to beat, from the address.
  const dared = $derived($route.page === 'challenge' ? holeById($route.hole) : undefined);
  const daredPins = $derived(dared && $route.page === 'challenge' ? unpackPins(dared, $route.pins) : null);

  let copied = $state<'' | 'daily' | 'weekly'>('');
  async function share(what: 'daily' | 'weekly') {
    const text = what === 'daily' ? shareText(day, today, $progress.daily[day]) : weeklyShareText(week, weekHoles, weekScores);
    if (await shareOrCopy(text)) { copied = what; setTimeout(() => (copied = ''), 2000); }
  }
  // An address that leads nowhere goes home.
  $effect(() => {
    if (($route.page === 'play' && !playing) || ($route.page === 'course' && !course) || ($route.page === 'weekplay' && !weekPlaying) || ($route.page === 'challenge' && !(dared && daredPins))) go('/');
  });
</script>

{#if onHole && playModule}
{#await playModule}
  <p class="wait">Getting the map…</p>
{:then { default: Play }}
{#if $route.page === 'daily'}
  {#key 'daily'}
    <Play hole={today} label="Daily hole {day}, {regionLabel(today.region)}" triesAllowed={DAILY_TRIES} triesUsed={todays?.tries.length ?? 0}
      onwalk={(min, grade) => recordDaily(day, min, grade)} nextLabel="Done" onnext={() => go('/')} onback={() => go('/')}>
      {#snippet extra()}<button class="btn" onclick={() => share('daily')}>{copied === 'daily' ? 'Copied' : 'Share'}</button>{/snippet}
    </Play>
  {/key}
{:else if $route.page === 'weekplay' && weekPlaying}
  {#key `week-${weekPlaying.id}`}
    <Play hole={weekPlaying} label="Weekly course {week}, hole {wi + 1} of {weekHoles.length}"
      onwalk={(min, grade) => recordWeekly(week, weekPlaying.id, min, grade)}
      nextLabel={wi + 1 < weekHoles.length ? 'Next hole' : 'See the scorecard'}
      onnext={() => go(wi + 1 < weekHoles.length ? `/weekly/${wi + 2}` : '/weekly')} onback={() => go('/weekly')} />
  {/key}
{:else if $route.page === 'challenge' && dared && daredPins}
  {#key `dare-${$route.hole}-${$route.pins}`}
    <Play hole={dared} label="A friend's line to beat, {regionLabel(dared.region)}" rival={daredPins}
      nextLabel="More holes" onnext={() => go('/')} onback={() => go('/')} />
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
{:else if $route.page === 'weekly'}
  <CourseCard course={weekly} scores={weekScores} at="#/weekly"
    intro="Six holes across the mountains, the same for everyone this week. {nextWeek === 1 ? 'A new course comes tomorrow.' : `A new course comes on Monday, in ${nextWeek} days.`}"
    onshare={() => share('weekly')} copied={copied === 'weekly'} />
{:else if $route.page === 'how'}
  <HowTo />
{:else}
  <Home {day} {today} onshare={() => share('daily')} copied={copied === 'daily'} {weekly} {weekScores} />
{/if}

<style>
  .wait { padding: 30vh 24px 0; text-align: center; color: var(--muted); }
</style>
