<script lang="ts">
  /**
   * The conditions at a route's highest point, in plain words, from the saved or the fetched
   * forecast. Each line names its day and the forecast's age. `short` says the first line only.
   */
  import { conditionLines, type Exposure, type Hour } from '$lib/conditions/words';
  import { ageText, routeForecast } from '$lib/map/forecast';
  import { isInRegion, regionById } from '$lib/map/region';
  import EmptyState from './EmptyState.svelte';
  import WeatherCredit from './WeatherCredit.svelte';

  let { lat, lon, topM, exposure, day, short = false }: {
    lat: number; lon: number; topM: number; exposure?: Exposure;
    /** 'YYYY-MM-DD' in South Africa; today when not given. */
    day?: string;
    short?: boolean;
  } = $props();

  // Primitives, so that the same point handed down again does not start the forecast over.
  let at = $derived({ lat, lon });
  let y = $derived(at.lat);
  let x = $derived(at.lon);
  let height = $derived(topM);
  let saved = $derived(routeForecast(y, x, height));
  // Cape Town's winds have names (the south-easter, the north-wester); everywhere else says the compass point.
  let localWindNames = $derived(isInRegion({ lat: y, lon: x }, regionById('cape-town')));

  let now = $state(Date.now());
  // Through an effect: the fetch starts while the template is reading the forecast.
  let asking = $state(false);
  $effect(() => saved.asking.subscribe((a) => (asking = a)));

  // South African time is UTC+2 all year.
  const dayOf = (ms: number) => new Date(ms + 2 * 3600_000).toISOString().slice(0, 10);
  const dated = new Intl.DateTimeFormat('en-ZA', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

  function dayName(date: string, at: number): string {
    if (date === dayOf(at)) return 'Today';
    if (date === dayOf(at + 86_400_000)) return 'Tomorrow';
    return dated.format(new Date(`${date}T00:00:00Z`));
  }

  /**
   * The lines for the day asked for, or for the next one the forecast has walking hours for: a day
   * with no data says nothing, never good weather. A day gone by is not said at all.
   */
  function firstDay(hours: Hour[], from: string): { date: string; lines: string[] } | null {
    const dates = [...new Set(hours.map((h) => dayOf(Date.parse(h.time))))].filter((d) => d >= from).sort();
    for (const date of dates) {
      const lines = conditionLines(hours, date, { exposure, topM, localWindNames });
      if (lines.length) return { date, lines };
    }
    return null;
  }

  let shown = $derived.by(() => {
    const f = $saved;
    if (!f) return null;
    // The age and today are as of when this is worked out, not of when the page was opened.
    const at = Math.max(now, Date.now());
    const today = dayOf(at);
    const found = firstDay(f.hours, day && day > today ? day : today);
    return {
      age: `from ${ageText(f.fetchedAt, at)}`,
      day: found ? dayName(found.date, at) : null,
      lines: found ? found.lines.slice(0, short ? 1 : undefined) : []
    };
  });
</script>

<!-- Back to the page after a while: the age and the day have moved on. -->
<svelte:document onvisibilitychange={() => (now = Date.now())} />

<div class="conditions">
  {#if shown}
    {#each shown.lines as line (line)}
      <p class="line">{shown.day}: {line} <span class="age">{shown.age}</span></p>
    {:else}
      <p class="age">Forecast {shown.age}</p>
    {/each}
    <p class="credit"><WeatherCredit /></p>
  {:else}
    <EmptyState text={asking ? 'Getting the forecast…' : 'No forecast saved yet.'} />
  {/if}
</div>

<style>
  .line { margin: 0 0 0.35rem; font-size: var(--ks-text-md); line-height: 1.45; }
  .age { font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
  p.age { margin: 0 0 0.35rem; }
  .credit { margin: 0; font-size: var(--ks-text-xs); color: var(--ks-page-muted); }
  .credit :global(a) { color: inherit; }
</style>
