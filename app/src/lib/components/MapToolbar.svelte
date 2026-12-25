<script lang="ts">
  /**
   * The map's one bar: a menu, the region as a chip, search, and the way to Friends in the corner
   * with Layers beneath it. It replaces the page header on the map, so the map keeps the screen.
   */
  import { base } from '$app/paths';
  import { onDestroy, tick, untrack } from 'svelte';
  import { get } from 'svelte/store';
  import EmptyState from './EmptyState.svelte';
  import WeatherCredit from './WeatherCredit.svelte';
  import { REGIONS, currentRegion, regionById } from '$lib/map/region';
  import { goto } from '$app/navigation';
  import { areaState } from '$lib/map/area-state';
  import { purposeState } from '$lib/map/purpose-state';
  import { FULL_RANGE, homeHref, purposeRows, type PurposeState } from '$lib/data/purposes';
  import { setSelected, clearSelection } from '$lib/map/selection';
  import { placeRequest } from '$lib/map/place-request';
  import FriendsCorner from './FriendsCorner.svelte';
  import LayersSheet from './LayersSheet.svelte';
  import SearchBox from './SearchBox.svelte';
  import { routeAndAreaSources, searchCatalog } from '$lib/data/search-sources';
  import { noticeState } from '$lib/data/notices';
  import type { SearchResult } from '$lib/data/search';
  import { guideStripAside, guideStripHeight, mapButtonsTop } from '$lib/map/guidance';
  import { emergencyOpen } from '$lib/map/emergency';
  import { batterySaver, batteryBaseline, drainPerHour } from '$lib/map/power';
  import { sunset, hhmm } from '$lib/map/sun';
  import { livePosition } from '$lib/position/live';
  import { trackState } from '$lib/track/recorder';
  import { startFreeWalk } from '$lib/hike/free-walk';
  import { hikeSession } from '$lib/hike/session.svelte';
  import type { Landmark } from '$lib/map/landmarks';
  import { session } from '$lib/account/session';
  import { incomingCount } from '$lib/friends/friends';
  import { acceptedCount, acceptedWords, newsCount } from '$lib/friends/news';
  import { NATIVE } from '$lib/native/flag';
  import { forecast, loadSavedForecast, updateForecast, shouldAutoRefresh, connectionType, ageText, upcoming, regionForecastKey, heightText } from '$lib/map/forecast';

  /** Whether the way to Friends may be in the corner. Without it Layers has the corner. */
  let { social = true }: { social?: boolean } = $props();

  // Nothing social while a hike is under way, whatever the map is showing.
  let corner = $derived(social && !$hikeSession);

  // Where Layers goes, so that it never meets the map's bottom right buttons (Mark, Record and
  // Locate: they stay put). Under the corner if the map is tall enough; else beside it, if the row
  // has room; else nowhere, until the map has room again (the sheet lowered). Taken out, not only
  // hidden, so its list closes and it cannot be reached. With no corner button it has the corner.
  let bar = $state<HTMLElement>();
  let barWidth = $state(0);
  let leftWidth = $state(0);
  const CORNER = 48, LAYERS = 44, BAR = 44, GAP = 8;
  // The bar hangs below the status bar, whose height reaches the page after the map is up (the app
  // asks for it as it starts) and changes as the phone turns: the bar is measured again then.
  let statusBar = $state(0);
  let barTop = $derived.by(() => {
    void statusBar;
    return bar?.offsetTop ?? GAP;
  });
  let underTop = $derived(barTop + CORNER + GAP);
  // 2 px to spare: a row squeezed to fit has none, and then the region's name is short of room.
  let rowHasRoom = $derived(barWidth - leftWidth - (GAP + LAYERS + GAP + CORNER) >= 2);
  let place = $derived(
    !corner ? 'corner' : underTop + LAYERS + GAP <= $mapButtonsTop ? 'under' : rowHasRoom ? 'beside' : 'none'
  );

  // Under the corner, Layers goes below the guidance strip. Where the map is too short for that, or
  // for the strip itself above the buttons, the strip leaves the right edge free. It grows as it
  // narrows, so what did not fit still does not, and the two never alternate.
  let strip = $derived($guideStripHeight);
  let rightEdgeEnd = $derived(place === 'under' ? underTop + strip + GAP + LAYERS : barTop + BAR + GAP + strip);
  let aside = $derived(strip > 0 && rightEdgeEnd + GAP > $mapButtonsTop);
  let belowStrip = $derived(place === 'under' && strip > 0 && !aside ? strip + GAP : 0);
  $effect(() => guideStripAside.set(aside));
  onDestroy(() => guideStripAside.set(false));

  // The saved forecast for the region on screen; refreshed by itself only on Wi-Fi when stale.
  let updating = $state(false);
  let failed = $state(false);
  // Runs on a region change only: it must not read the forecast it writes, or a saved forecast
  // (a new object on every load) would reload forever.
  $effect(() => {
    const r = $currentRegion;
    untrack(() => {
      loadSavedForecast(r.id);
      const f = get(forecast);
      failed = false;
      // Not while the page is off screen: nothing is fetched then, and it is no failure.
      if (document.visibilityState === 'visible' && shouldAutoRefresh(f?.fetchedAt ?? null, Date.now(), connectionType())) void refresh();
    });
  });
  async function refresh() {
    updating = true;
    failed = !(await updateForecast($currentRegion));
    updating = false;
  }
  const dayName = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' });

  // The saved or fetched forecast, only if it is this region's; past days left out.
  let shown = $derived($forecast?.key === regionForecastKey($currentRegion) ? $forecast : null);
  let days = $derived(shown ? upcoming(shown.days) : []);

  // Today's sunset where the hiker is, or at the region's centre.
  let sunsetText = $derived.by(() => {
    const f = $livePosition.fix;
    const b = $currentRegion.focus ?? $currentRegion.bbox;
    const t = sunset(new Date(), f?.lat ?? (b.south + b.north) / 2, f?.lon ?? (b.west + b.east) / 2);
    return t ? `Sunset ${hhmm(t)}` : null;
  });

  // Battery, where the WebView offers it: the level now, and the use per hour since recording
  // began. The starting reading is taken when recording starts and kept on the phone, so it
  // survives the app being closed; a power-bank charge starts it again.
  const BASE_KEY = 'kaapspoor.batteryBaseline';
  let battery = $state<{ level: number; perHour: number | null } | null>(null);
  function savedBase(): { level: number; at: number } | null {
    try {
      return JSON.parse(localStorage.getItem(BASE_KEY) ?? 'null');
    } catch {
      return null;
    }
  }
  async function readBattery() {
    const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number }> };
    if (!nav.getBattery) return;
    try {
      const b = await nav.getBattery();
      const now = { level: b.level, at: Date.now() };
      const base = batteryBaseline(savedBase(), $trackState.recording, now);
      try {
        if (base) localStorage.setItem(BASE_KEY, JSON.stringify(base));
        else localStorage.removeItem(BASE_KEY);
      } catch {
        /* measured from now on */
      }
      battery = { level: b.level, perHour: base ? drainPerHour(base, now) : null };
    } catch {
      battery = null;
    }
  }
  // A reading the moment recording starts or stops, not only when the menu opens.
  $effect(() => {
    void $trackState.recording;
    untrack(() => void readBattery());
  });
  $effect(() => {
    if (menu) void readBattery();
  });

  let menu = $state(false);
  let regions = $state(false);

  // Hiking mode with no route: only ever started from here, never by default.
  let walkStarting = $state(false);
  let walkError = $state('');
  async function regionLandmarks(regionId: string): Promise<Landmark[]> {
    const ctl = new AbortController();
    // Weak signal must not hold up the start.
    const timer = setTimeout(() => ctl.abort(), 3000);
    try {
      const res = await fetch(`${base}/data/landmarks-${regionId}.json`, { signal: ctl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return ((await res.json()) as { landmarks: Landmark[] }).landmarks;
    } finally {
      clearTimeout(timer);
    }
  }
  async function freeWalk() {
    if (walkStarting) return;
    walkStarting = true;
    walkError = '';
    try {
      const got = await startFreeWalk(regionLandmarks);
      if ('error' in got) {
        walkError = got.error;
        return;
      }
      menu = false;
      await goto(`${base}/?hike=${encodeURIComponent(got.hikeId)}`);
    } finally {
      walkStarting = false;
    }
  }

  // Search takes the bar while it is open: one thing to look at.
  let searching = $state(false);
  let sources = $derived(routeAndAreaSources($searchCatalog.entries, $searchCatalog.areas, $noticeState.file.notices));
  // A pick goes there, in whichever region it is: the same actions the chip, a route row,
  // an area row and a tap on a landmark take.
  async function pick(result: SearchResult) {
    // Search ignores the purpose; picking a route the purpose would hide turns it off. An area,
    // a place or a region keeps it.
    const purpose = get(purposeState);
    const entry = result.kind === 'route' ? get(searchCatalog).entries.find((e) => e.id === result.id) : undefined;
    const next: PurposeState = entry && purposeRows([entry], purpose).length === 0 ? { id: null, grades: FULL_RANGE } : purpose;
    // Whether the address already carries `next`.
    let addressed = next === purpose;
    if (result.regionId !== get(currentRegion).id) {
      // Leave this region's area and route first, while its map is still the one shown: an
      // area of the old region left entered would keep its panel, and send the camera back
      // to it over the new region's map when the old preview closes.
      if (get(areaState).areaId !== null) {
        await goto(homeHref(base, { area: null, purpose: next }), { noScroll: true, keepFocus: true, state: { areaFrom: get(areaState).areaId } });
        addressed = true;
      }
      clearSelection();
      await tick();
      currentRegion.set(regionById(result.regionId));
      // The map drops the old region's selection as it switches; pick after it has.
      await tick();
    }
    if (result.kind === 'route') {
      if (!addressed) {
        const areaId = get(areaState).areaId;
        // Pushes, with `areaFrom`: leaving the purpose for this route is a step Back undoes, and the
        // area's back link still steps back out of the area rather than pushing.
        await goto(homeHref(base, { area: areaId, purpose: next }), { noScroll: true, keepFocus: true, state: { areaFrom: areaId } });
      }
      setSelected(result.id);
    } else if (result.kind === 'area') {
      clearSelection();
      // Already there: nothing to go to, and no second Back step to undo it.
      if (get(areaState).areaId === result.id) return;
      void goto(homeHref(base, { area: result.id, purpose: next }), { noScroll: true, keepFocus: true, state: { areaFrom: get(areaState).areaId } });
    } else if (result.kind === 'place') {
      placeRequest.set({ name: result.name, kind: result.placeKind, lon: result.lon, lat: result.lat, ele: result.ele, regionId: result.regionId, park: result.park });
    }
  }
</script>

<div class="bar" bind:this={bar} bind:clientWidth={barWidth}>
  <div class="status-bar" bind:clientHeight={statusBar}></div>
  <div class="left" class:searching bind:clientWidth={leftWidth}>
    {#if !searching}
    <div class="wrap">
      <button type="button" class="round ks-control ks-hit" aria-label="Menu" aria-expanded={menu} onclick={() => { menu = !menu; regions = false; walkError = ''; }}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
      </button>
      {#if menu}
        <div class="pop menu" role="menu">
          <button type="button" role="menuitem" class="sos" onclick={() => { emergencyOpen.set(true); menu = false; }}>Emergency</button>
          <section class="fc" aria-label="Forecast">
            <h2 class="fch">Forecast</h2>
            <!-- The height the shown numbers were asked at; the key holds it, so it is the region's. -->
            <p class="fcat">{$currentRegion.label}, at about {heightText(shown ? shown.altitudeM : $currentRegion.forecastHeightM)}</p>
            {#if shown && days.length}
              <table>
                <thead><tr><th scope="col">Day</th><th scope="col">Temp</th><th scope="col">Rain</th><th scope="col">Wind</th></tr></thead>
                <tbody>
                  {#each days as d (d.date)}
                    <tr>
                      <th scope="row">{dayName(d.date)}</th>
                      <td>{Math.round(d.minC)}–{Math.round(d.maxC)}°</td>
                      <td>{Math.round(d.rainMm * 10) / 10}</td>
                      <td>{Math.round(d.maxWindKmh)}</td>
                    </tr>
                  {/each}
                </tbody>
              </table>
              <p class="info">Rain in mm, wind in km/h. Updated {ageText(shown.fetchedAt, Date.now())}</p>
              <p class="info credit"><WeatherCredit /></p>
              {#if failed}<p class="info">No signal: showing the saved one.</p>{/if}
              <button type="button" class="upd" onclick={() => void refresh()} disabled={updating}>{updating ? 'Updating…' : 'Update forecast'}</button>
            {:else}
              <div class="none">
                <EmptyState text={failed ? 'No signal: no forecast saved yet.' : 'No forecast saved yet.'}
                  action={{ label: updating ? 'Updating…' : 'Update forecast', run: () => { if (!updating) void refresh(); } }} />
              </div>
            {/if}
          </section>
          {#if battery || sunsetText}
            <p class="now">
              {#if sunsetText}<span>{sunsetText}</span>{/if}
              {#if battery}<span>Battery {Math.round(battery.level * 100)}%{battery.perHour != null ? `, about ${battery.perHour}%/h recording` : ''}</span>{/if}
            </p>
          {/if}
          <button type="button" class="ks-row" role="menuitemcheckbox" aria-checked={$batterySaver} onclick={() => batterySaver.update((v) => !v)}>
            Battery saver <span class="tog" class:on={$batterySaver} aria-hidden="true"></span>
          </button>
          {#if !$hikeSession}
            <button type="button" class="ks-row" role="menuitem" aria-busy={walkStarting} onclick={() => void freeWalk()}>Free walk in hiking mode</button>
            {#if walkError}<p class="info" role="alert">{walkError}</p>{/if}
          {/if}
          {#if $session}<a class="ks-row" role="menuitem" href="{base}/profile">Your profile</a>{/if}
          <a class="ks-row" role="menuitem" href="{base}/friends"
            aria-label={['Friends', ...($incomingCount > 0 ? [`${$incomingCount} new ${$incomingCount === 1 ? 'request' : 'requests'}`] : []),
              ...($acceptedCount > 0 ? [acceptedWords($acceptedCount)] : []),
              ...($newsCount > 0 ? [`news on ${$newsCount} ${$newsCount === 1 ? 'hike' : 'hikes'}`] : [])].join(', ')}>
            Friends{#if $incomingCount > 0 || $acceptedCount > 0 || $newsCount > 0}<span class="dot" aria-hidden="true"></span>{/if}
          </a>
          <a class="ks-row" role="menuitem" href="{base}/tracks">My tracks</a>
          <a class="ks-row" role="menuitem" href="{base}/been">Places you've been</a>
          <a class="ks-row" role="menuitem" href="{base}/settings">Settings</a>
          <a class="ks-row" role="menuitem" href="{base}/account">Account</a>
          <!-- A bonus on the website, not part of the app: the game needs signal and lives beside
               the site, so the Android build leaves the row out. rel="external" keeps the router
               and the prerender crawl away from an address the game's own build serves. -->
          {#if !NATIVE}
            <a class="ks-row extra" role="menuitem" rel="external" href="{base}/games/contourgolf/">Contour Golf <span class="sub">a map-reading game</span></a>
          {/if}
        </div>
      {/if}
    </div>
    <div class="wrap">
      <button type="button" class="chip ks-control ks-hit" aria-label="Region: {$currentRegion.label}" aria-expanded={regions} onclick={() => { regions = !regions; menu = false; }}>
        <svg class="peak" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M2 19 9 7l4 6 3-4 6 10z" fill="currentColor" opacity="0.85" /></svg>
        <span class="rn">{$currentRegion.label}</span>
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" /></svg>
      </button>
      {#if regions}
        <div class="pop" role="menu" aria-label="Region">
          {#each REGIONS as r (r.id)}
            <button type="button" class="ks-row" role="menuitemradio" aria-checked={$currentRegion.id === r.id}
              onclick={() => { currentRegion.set(r); regions = false; }}>{r.label}</button>
          {/each}
        </div>
      {/if}
    </div>
    {/if}
    <SearchBox {sources} openRegionId={$currentRegion.id} onpick={(r) => void pick(r)}
      onopenchange={(open) => { searching = open; menu = false; regions = false; }} />
  </div>
  {#if !searching}
  <div class="right" class:under={place === 'under'} class:beside={place === 'beside'} style:--below-strip="{belowStrip}px">
    {#if corner}<FriendsCorner />{/if}
    {#if place !== 'none'}<LayersSheet />{/if}
  </div>
  {/if}
</div>

<style>
  .bar {
    position: absolute; top: calc(8px + env(safe-area-inset-top, 0px)); left: 8px; right: 8px; z-index: 3;
    display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; pointer-events: none;
    container-type: inline-size;
  }
  .left { display: flex; gap: 8px; align-items: flex-start; pointer-events: auto; }
  /* Nothing to see: as tall as the status bar, to be measured. */
  .status-bar { position: absolute; width: 0; height: env(safe-area-inset-top, 0px); }
  .left.searching { flex: 1; min-width: 0; }
  /* Over Layers beneath the corner: the open menu reaches it on a phone. */
  .left { min-width: 0; position: relative; z-index: 1; }
  .wrap { position: relative; min-width: 0; }
  /* Only the region's name gives way when the row is short: the round buttons keep their size. */
  .wrap:has(> .round) { flex: none; }
  .round { flex: none; }
  /* A column on the right edge, so the Layers list (anchored to its button's right) stays on screen.
     Only its buttons take a tap: a strip can lie between them. */
  .right {
    flex: none; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; pointer-events: none;
    /* How far Layers is below the bar's top, for its list to end inside the screen. */
    --strip-gap: 0px; --layers-down: 0px;
  }
  .right.under { --layers-down: calc(48px + 8px + var(--strip-gap)); }
  /* Layers at the corner's left, its list still at the screen's edge. */
  .right.beside { flex-direction: row-reverse; align-items: flex-start; --layers-list-right: calc(-1 * (48px + 8px)); }
  .right > :global(*) { pointer-events: auto; }
  .right > :global(.layers) { margin-top: var(--strip-gap); }
  /* On a wide map the strip (30rem, centred) ends short of Layers, which then stays put. */
  @container (max-width: calc(32rem + 112px)) { .right { --strip-gap: var(--below-strip); } }
  .round { height: var(--ks-bar-h); }
  .round { width: var(--ks-bar-h); border-radius: 50%; display: grid; place-items: center; }
  .round[aria-expanded='true'], .chip[aria-expanded='true'] { background: var(--ks-ink, #1b2420); color: #fff; }
  .chip {
    /* Top, not baseline: a name on two lines stays level with the buttons beside it. */
    display: inline-flex; vertical-align: top; align-items: center; gap: 0.4rem; min-height: var(--ks-bar-h); padding: 0 0.8rem 0 0.75rem;
    border-radius: calc(var(--ks-bar-h) / 2); text-align: left; font-size: var(--ks-text-sm); font-weight: 600; max-width: 100%;
  }
  .chip svg { flex: none; }
  /* The whole name, never cut: a long one, or a large text size, takes two lines. */
  .rn { min-width: 0; line-height: 1.1; overflow-wrap: break-word; }
  /* Room for the region's name on a phone: from the mark and the gaps. */
  @media (max-width: 26rem) {
    .bar, .left { gap: 6px; }
    .chip { padding: 0 0.65rem; }
    .peak { display: none; }
  }
  @media (max-width: 23rem) {
    .bar { left: 6px; right: 6px; }
    .bar, .left { gap: 4px; }
    .chip { padding: 0 0.5rem; gap: 0.2rem; font-size: var(--ks-text-sm); }
  }
  .pop {
    position: absolute; top: calc(var(--ks-bar-h) + 8px); left: 0; min-width: 11rem; max-width: calc(100vw - 16px); width: max-content; padding: 0.35rem;
    max-height: calc(100dvh - 72px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px)); overflow-y: auto;
    /* Its own ink, always: the paper is light in either scheme, and text left to inherit the page's
       came out near-white on it on a phone in dark mode. */
    display: flex; flex-direction: column; background: var(--ks-surface, #fafaf7); color: var(--ks-ink, #1b2420);
    border-radius: var(--ks-radius-pop); box-shadow: var(--ks-shadow-pop);
  }
  .pop a, .pop button {
    display: flex; align-items: center; min-height: 44px; padding: 0 0.8rem; border: 0; border-radius: var(--ks-radius-row);
    background: none; color: var(--ks-ink, #1b2420); font: inherit; font-size: var(--ks-text-md); text-align: left; text-decoration: none;
  }
  .pop.menu { width: min(21rem, calc(100vw - 16px)); box-sizing: border-box; padding: 0.6rem; }
  .pop .sos { justify-content: center; min-height: 48px; border-radius: 999px; background: var(--ks-danger-fill); color: #fff; font-weight: 700; cursor: pointer; }
  .pop .sos:hover, .pop .sos:active { background: var(--ks-danger-ink); }
  .fc { margin: 0.6rem 0 0.2rem; padding: 0.75rem 0.8rem 0.8rem; border-radius: var(--ks-radius-row); background: var(--ks-chip, #e9ece6); }
  .fch { margin: 0; font-size: var(--ks-text-md); font-weight: 700; line-height: 1.25; }
  .fcat { margin: 0.1rem 0 0.4rem; font-size: var(--ks-text-sm); color: var(--ks-muted, #5d6862); }
  .fc table { width: 100%; border-collapse: collapse; font-size: var(--ks-text-sm); font-variant-numeric: tabular-nums; }
  .fc th, .fc td { padding: 0.3rem 0 0.3rem 0.4rem; text-align: right; white-space: nowrap; }
  .fc tr > :first-child { padding-left: 0; text-align: left; }
  .fc thead th { padding-top: 0; font-size: var(--ks-text-xs); font-weight: 500; color: var(--ks-muted, #5d6862); }
  .fc tbody tr { border-top: 1px solid color-mix(in srgb, var(--ks-ink) 12%, transparent); }
  .fc tbody th { font-weight: 650; }
  .fc .info { padding: 0.35rem 0 0; }
  .pop .credit :global(a) { display: inline; min-height: 0; padding: 0; border-radius: 0; font-size: inherit; color: inherit; text-decoration: underline; }
  .none { padding-top: 0.2rem; }
  /* The menu's paper is light in either scheme, so not the page's muted tone. */
  .none :global(.empty p) { font-size: var(--ks-text-sm); color: var(--ks-muted); }
  /* The empty state's button, against the menu's own row styling above. */
  .pop .none :global(.ks-btn) { min-height: 44px; padding: 0 1rem; border-radius: 999px; background: var(--ks-accent-fill); color: var(--ks-surface); font-size: var(--ks-text-sm); cursor: pointer; }
  .now { display: flex; flex-wrap: wrap; gap: 0 1.25rem; margin: 0; padding: 0.6rem 0.8rem; font-size: var(--ks-text-sm); border-bottom: 1px solid var(--ks-line); }
  .pop .upd { min-height: 44px; margin: 0.6rem 0 0; padding: 0 1rem; justify-content: center; border-radius: 999px; background: var(--ks-surface, #fafaf7); cursor: pointer; font-size: var(--ks-text-sm); font-weight: 600; }
  .pop .upd:hover:not(:disabled), .pop .upd:active:not(:disabled) { background: var(--ks-chip-strong); }
  .pop .upd:disabled { color: var(--ks-muted, #5d6862); }
  .info { margin: 0; padding: 0.35rem 0.8rem; font-size: var(--ks-text-sm); color: var(--ks-muted, #5d6862); }
  .tog { width: 30px; height: 18px; border-radius: 999px; background: #d3d9d1; position: relative; margin-left: auto; flex: none; }
  .tog::after { content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: left 150ms; }
  @media (prefers-reduced-motion: reduce) { .tog::after { transition: none; } }
  .tog.on { background: #2f7d4f; }
  .tog.on::after { left: 14px; }
  /* A friend request is waiting, or something new was said on a hike: the waymark yellow, as on the trail. */
  .dot { width: 10px; height: 10px; margin-left: auto; border-radius: 50%; background: var(--ks-mark); flex: none; }
  /* The game: set apart from the app's own rows by a line, with its description in the quiet tone. */
  .pop .extra { border-top: 1px solid var(--ks-line); }
  .extra .sub { margin-left: auto; padding-left: 0.75rem; font-size: var(--ks-text-sm); font-weight: 400; color: var(--ks-muted, #5d6862); }
  .pop [aria-checked='true'] { font-weight: 650; background: var(--ks-chip, #e9ece6); }
</style>
