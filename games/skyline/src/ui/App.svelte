<script lang="ts">
  import { content, regionLabel } from '../lib/content';
  import { route, go } from '../lib/route';
  import { progress, record } from '../lib/progress';
  import { dailyRound, dayNumber, practiceRound, ROUND } from '../engine/rules';
  import Home from './Home.svelte';
  import HowTo from './HowTo.svelte';
  import Round from './Round.svelte';
  import Result from './Result.svelte';
  import All from './All.svelte';

  // A page left open past midnight keeps the round it was opened on until it is loaded again.
  const day = dayNumber(), today = dailyRound(content.views, day);
  const marks = $derived($progress.days[day] ?? []);
  // The fifth answer completes the round, but its own page stays up until Finish is pressed.
  let again = $state(0), playing = $state(false);
  $effect(() => { if ($route.page !== 'daily') playing = false; });
  const known = $derived($route.page !== 'practice' || content.regions.some((r) => r.id === ($route as { region: string }).region));
  $effect(() => { if (!known) go('/'); });
</script>

{#if content.sample}<p class="sample">Sample views: this land is made up, not real.</p>{/if}
{#if $route.page === 'daily'}
  {#if marks.length >= ROUND && !playing}
    <Result {day} {marks} questions={today} />
  {:else}
    <Round title="Round {day}" questions={today} {marks} daily onmark={(id, m) => { playing = true; record(id, m, day); }} ondone={() => (playing = false)} />
  {/if}
{:else if $route.page === 'practice' && known}
  {#key `${$route.region} ${again}`}
    <Round title="Practice: {regionLabel($route.region)}" questions={practiceRound(content.views, $route.region, Date.now())} onmark={record} ondone={() => again++} />
  {/key}
{:else if $route.page === 'how'}
  <HowTo />
{:else if $route.page === 'all'}
  <All region={$route.region} />
{:else}
  <Home {day} {today} {marks} />
{/if}

<style>
  .sample { background: var(--ink); color: #fff; padding: 3px 12px; font-size: 0.8rem; line-height: 1.3; text-align: center; }
</style>
