<script lang="ts">
  /**
   * The open region's forecast in full, from its line in the map's menu: the days to come, how old
   * the numbers are, and a new one on a tap. A modal dialog; whoever opened it puts focus back.
   */
  import { onMount, tick } from 'svelte';
  import EmptyState from './EmptyState.svelte';
  import WeatherCredit from './WeatherCredit.svelte';
  import { currentRegion } from '$lib/map/region';
  import { ageText, dayFigures, forecast, forecastUpdate, heightText, regionForecastKey, upcoming, updateForecast } from '$lib/map/forecast';

  let { onclose }: { onclose: () => void } = $props();

  // The saved or fetched forecast, only if it is this region's; past days left out.
  let shown = $derived($forecast?.key === regionForecastKey($currentRegion) ? $forecast : null);
  let days = $derived(shown ? upcoming(shown.days) : []);
  let updating = $derived($forecastUpdate.updating);
  let failed = $derived($forecastUpdate.failed);

  let dialog = $state<HTMLDialogElement>();
  onMount(() => {
    const d = dialog;
    if (!d) return;
    // A browser without <dialog> modal support still shows it, just not as a modal.
    if (typeof d.showModal === 'function') d.showModal();
    else d.setAttribute('open', '');
    // The panel itself, so it is read from its top.
    d.focus();
    return () => { if (typeof d.close === 'function' && d.open) d.close(); };
  });

  // The phone's Back closes the panel. Taken before anything else hears it: a card open under the
  // panel is for the next press.
  $effect(() => {
    const back = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      onclose();
    };
    window.addEventListener('kaapspoor:back', back, { capture: true });
    return () => window.removeEventListener('kaapspoor:back', back, { capture: true });
  });

  async function refresh() {
    if (updating) return;
    await updateForecast($currentRegion);
    await tick();
    // The first forecast takes the place of the button that asked for it.
    if (dialog && !dialog.contains(document.activeElement)) dialog.focus();
  }

  const dayName = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' });

  function onkeydown(e: KeyboardEvent) {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    onclose();
  }
</script>

<dialog bind:this={dialog} class="forecast" aria-label="Forecast" tabindex="-1" {onkeydown} oncancel={(e) => { e.preventDefault(); onclose(); }}>
  <h2>Forecast</h2>
  <!-- The height the shown numbers were asked at; the key holds it, so it is the region's. -->
  <p class="where">{$currentRegion.label}, at about {heightText(shown ? shown.altitudeM : $currentRegion.forecastHeightM)}</p>
  {#if shown && days.length}
    <table>
      <thead><tr><th scope="col">Day</th><th scope="col">Temp</th><th scope="col">Rain</th><th scope="col">Wind</th></tr></thead>
      <tbody>
        {#each days as d (d.date)}
          {@const f = dayFigures(d)}
          <tr>
            <th scope="row">{dayName(d.date)}</th>
            <td>{f.temp}</td>
            <td>{f.rain}</td>
            <td>{f.wind}</td>
          </tr>
        {/each}
      </tbody>
    </table>
    <p class="info">Rain in mm, wind in km/h. Updated {ageText(shown.fetchedAt, Date.now())}</p>
    <p class="info"><WeatherCredit /></p>
    <div role="status">{#if failed}<p class="info">No signal: showing the saved one.</p>{/if}</div>
  {:else}
    <div class="none" role="status">
      <EmptyState text={failed ? 'No signal: no forecast saved yet.' : 'No forecast saved yet.'}
        action={{ label: updating ? 'Updating…' : 'Update forecast', run: () => void refresh() }} />
    </div>
  {/if}
  <div class="acts">
    {#if shown && days.length}
      <!-- Not disabled while it updates: that would drop the keyboard's place. -->
      <button type="button" class="ks-btn" aria-disabled={updating} onclick={() => void refresh()}>{updating ? 'Updating…' : 'Update forecast'}</button>
    {/if}
    <button type="button" class="ks-btn" class:ks-btn-primary={shown && days.length} onclick={onclose}>Done</button>
  </div>
</dialog>

<style>
  .forecast {
    width: calc(100vw - 2rem); max-width: 26rem; max-height: calc(100dvh - 2rem); overflow-y: auto; box-sizing: border-box;
    padding: 1.1rem 1rem; border: 0; border-radius: var(--ks-radius-card); background: var(--ks-surface); color: var(--ks-ink);
    box-shadow: var(--ks-shadow-pop);
    /* The page vocabulary on the chrome, which stays light in either scheme. */
    --ks-page-muted: var(--ks-muted);
    --ks-page-tonal: color-mix(in srgb, var(--ks-ink) 9%, transparent);
    --ks-page-tonal-strong: color-mix(in srgb, var(--ks-ink) 16%, transparent);
  }
  .forecast:focus { outline: none; }
  .forecast::backdrop { background: rgb(12 20 16 / 0.5); }
  h2 { margin: 0; font-size: var(--ks-text-lg); line-height: 1.25; }
  .where { margin: 0.1rem 0 0.6rem; font-size: var(--ks-text-sm); color: var(--ks-muted); }
  table { width: 100%; border-collapse: collapse; font-size: var(--ks-text-sm); font-variant-numeric: tabular-nums; }
  th, td { padding: 0.4rem 0 0.4rem 0.4rem; text-align: right; white-space: nowrap; }
  tr > :first-child { padding-left: 0; text-align: left; }
  thead th { padding-top: 0; font-size: var(--ks-text-xs); font-weight: 500; color: var(--ks-muted); }
  tbody tr { border-top: 1px solid var(--ks-line); }
  tbody th { font-weight: 650; }
  .info { margin: 0; padding-top: 0.35rem; font-size: var(--ks-text-sm); color: var(--ks-muted); }
  .info :global(a) { color: inherit; }
  .acts { display: flex; flex-wrap: wrap; gap: 0.6rem; justify-content: flex-end; margin-top: 1rem; }
  .acts [aria-disabled='true'] { opacity: 0.5; }
</style>
