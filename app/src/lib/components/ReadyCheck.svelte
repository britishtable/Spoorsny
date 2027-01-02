<script lang="ts">
  /**
   * Above Start hike: is the phone ready to go where there is no signal. It never holds up the
   * start; each thing that is not ready says so, with a button where the app can put it right.
   */
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { readyLines, routeTop } from '$lib/hike/readiness';
  import { fetchForecast, forecastKey, onForecastSaved, savedForecast, type Forecast } from '$lib/map/forecast';
  import type { Point3 } from '$lib/map/profile';
  import { regionContaining } from '$lib/map/region';
  import { downloadRegionPack, manifest, regionPacks } from '$lib/map/region-packs';
  import { NATIVE } from '$lib/native/flag';
  import { livePosition } from '$lib/position/live';
  import { groupOfId, mayDownload, regionLimit } from '$lib/premium/region-limit';
  import type { PositionProblem } from '$lib/position/source';
  import type { RecordingHealth } from '$lib/track/health';

  let { coords = null, line = [] }: {
    coords?: { lat: number; lon: number } | null;
    /** The route's drawn line; its highest point is where the forecast is for. */
    line?: Point3[];
  } = $props();

  let region = $derived(coords ? regionContaining(coords.lon, coords.lat) : null);
  let top = $derived(routeTop(line));

  let now = $state(Date.now());
  let forecast = $state<Forecast | null | undefined>(undefined);
  let permission = $state<PositionProblem | 'prompt' | null | undefined>(undefined);
  let health = $state<RecordingHealth | null>(null);
  let battery = $state<number | null>(null);

  function readForecast(): void {
    now = Date.now();
    forecast = top ? savedForecast(forecastKey(top.lat, top.lon, top.altM)) : undefined;
  }
  $effect(readForecast);

  // The phone's own readers are imported behind NATIVE only, so the website's bundle drops them.
  // The test is the build's own constant, never a prop, and no import sits inside a try.
  async function phoneLocation(): Promise<PositionProblem | 'prompt' | null> {
    const { Geolocation } = await import('@capacitor/geolocation');
    const s = await Geolocation.checkPermissions();
    if (s.location === 'granted') return null;
    if (s.coarseLocation === 'granted') return 'approximate';
    // 'prompt' or 'prompt-with-rationale': nothing has been refused.
    return s.location === 'denied' ? 'denied' : 'prompt';
  }

  /** A browser can say it refused; whether a fix would be precise it cannot say. */
  async function browserLocation(): Promise<'denied' | undefined> {
    const p = await navigator.permissions?.query({ name: 'geolocation' });
    return p?.state === 'denied' ? 'denied' : undefined;
  }

  // Chosen outside the try below: Rollup keeps whatever stands inside one.
  const readLocation = NATIVE ? phoneLocation : browserLocation;

  /** Whether location is allowed, without asking for it or starting the GPS. */
  async function location(): Promise<PositionProblem | 'prompt' | null | undefined> {
    try {
      return await readLocation();
    } catch (e) {
      const code = (e as { code?: string } | null)?.code;
      return code === 'OS-PLUG-GLOC-0007' || code === 'OS-PLUG-GLOC-0009' ? 'off' : undefined;
    }
  }

  function readPhone(): void {
    void import('$lib/native/track-health')
      .then((m) => m.trackHealth())
      .then((h) => (health = h), () => (health = null));
    void import('$lib/native/track-recorder-plugin')
      .then((m) => m.TrackRecorder.battery())
      .then((b) => (battery = b.level), () => (battery = null));
  }

  async function openSettings(): Promise<void> {
    await (await import('$lib/native/track-health')).openAppSettings();
  }

  async function allowNotifications(): Promise<void> {
    const m = await import('$lib/native/track-health');
    await m.askNotifications().catch(() => {});
    // Android stops asking after two refusals: then the switch is on Spoorsny's settings page.
    const h = await m.trackHealth().catch(() => null);
    if (h && !h.notifications) await m.openAppSettings().catch(() => {});
    read();
  }

  /** Reads the phone again. A thing that cannot be read is left out. */
  function read(): void {
    readForecast();
    void location().then((p) => (permission = p));
    if (NATIVE) readPhone();
  }
  onMount(read);
  // The route's page fetches the same forecast for its conditions.
  onMount(() => onForecastSaved(readForecast));
  // The hiker may have changed a setting, or charged the phone, and come back.
  const back = () => {
    if (document.visibilityState === 'visible') read();
  };

  // A running watch knows more than the permission does.
  let position = $derived(
    $livePosition.problem ?? ($livePosition.on && $livePosition.fix ? null : permission)
  );

  let lines = $derived(
    readyLines({
      native: NATIVE,
      pack: region ? ($regionPacks[region.id] ?? null) : null,
      packBytes: region ? (manifest().regions.find((r) => r.id === region.id)?.bytes ?? null) : null,
      beyondFree: region !== null && mayDownload(groupOfId(region.id), $regionLimit) === 'sheet',
      // The app carries every route, line and write-up inside it.
      routeSaved: true,
      forecast,
      now,
      position,
      health,
      battery,
      fixes: {
        download: region ? async () => void (await downloadRegionPack(region.id)) : undefined,
        updateForecast: top
          ? async () => {
              await fetchForecast(top.lat, top.lon, top.altM);
              readForecast();
            }
          : undefined,
        settings: NATIVE ? openSettings : undefined,
        allow: NATIVE ? allowNotifications : undefined
      }
    }).filter((l) => l.id !== 'map' || region !== null)
  );
</script>

<svelte:document onvisibilitychange={back} />
<svelte:window onfocus={back} />

{#if lines.length}
  <ul class="ready" aria-label="Ready for no signal">
    {#each lines as l (l.id)}
      <li class:warn={!l.ok}>
        <span class="mark" aria-hidden="true">{l.ok ? '✓' : '!'}</span>
        <span class="text">{l.text}{#if l.premium}{' '}<a href="{base}/premium">See Premium</a>{/if}</span>
        <span class="sr">{l.ok ? '(ready)' : '(check)'}</span>
        {#if l.fix}
          <button type="button" onclick={() => l.fix?.run()}>{l.fix.label}</button>
        {/if}
      </li>
    {/each}
  </ul>
{/if}

<style>
  .ready { list-style: none; margin: 0; padding: 0; }
  li {
    display: flex; align-items: center; gap: 0.6rem; padding: 0.3rem 0;
    border-top: 1px solid var(--ks-page-line); font-size: var(--ks-text-md); line-height: 1.4;
  }
  li:first-child { border-top: 0; }
  .mark { flex: none; width: 1rem; text-align: center; font-weight: 700; color: var(--ks-accent-text); }
  .warn .mark { color: var(--ks-caveat); }
  .text { flex: 1; min-width: 0; }
  a { color: var(--ks-accent-text); text-underline-offset: 2px; }
  button {
    flex: none; min-height: 48px; padding: 0 1rem; font: inherit; font-size: var(--ks-text-md); cursor: pointer;
    border: 1px solid var(--ks-page-outline); border-radius: 999px; background: transparent; color: inherit;
  }
  button:focus-visible { outline: 3px solid var(--ks-focus); outline-offset: 2px; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
</style>
