<script lang="ts">
  /**
   * The map's one bar: a menu, the region as a chip, search, and the way to Friends in the corner
   * with Layers beneath it. It replaces the page header on the map, so the map keeps the screen.
   */
  import { base } from '$app/paths';
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { get } from 'svelte/store';
  import { REGIONS, currentRegion, regionById } from '$lib/map/region';
  import { goto } from '$app/navigation';
  import { areaState } from '$lib/map/area-state';
  import { purposeState } from '$lib/map/purpose-state';
  import { FULL_RANGE, homeHref, purposeRows, type PurposeState } from '$lib/data/purposes';
  import { setSelected, clearSelection } from '$lib/map/selection';
  import { placeRequest } from '$lib/map/place-request';
  import ForecastPanel from './ForecastPanel.svelte';
  import FriendsCorner from './FriendsCorner.svelte';
  import LayersSheet from './LayersSheet.svelte';
  import SearchBox from './SearchBox.svelte';
  import { routeAndAreaSources, searchCatalog } from '$lib/data/search-sources';
  import { noticeState } from '$lib/data/notices';
  import type { SearchResult } from '$lib/data/search';
  import { guideStripAside, guideStripHeight, hikeBarHeight, hikeStripBottom, layersLeft, mapBarBottom, mapButtonsTop } from '$lib/map/guidance';
  import { emergencyOpen } from '$lib/map/emergency';
  import { batterySaver, batteryBaseline, drainPerHour } from '$lib/map/power';
  import { sunset, hhmm } from '$lib/map/sun';
  import { livePosition } from '$lib/position/live';
  import { trackState } from '$lib/track/recorder';
  import { startFreeWalk } from '$lib/hike/free-walk';
  import UnsavedTrack from './UnsavedTrack.svelte';
  import { hikeSession } from '$lib/hike/session.svelte';
  import { activeHike } from '$lib/journal/store';
  import { ownRoutes, walkedOwnHikes } from '$lib/library/store';
  import { beenIds, loadVisits } from '$lib/visits/store';
  import type { Landmark } from '$lib/map/landmarks';
  import { NATIVE } from '$lib/native/flag';
  import { closeOnBack } from '$lib/native/back';
  import { forecast, forecastRow, forecastUpdate, loadSavedForecast, updateForecast, shouldAutoRefresh, connectionType, regionForecastKey, type Weather } from '$lib/map/forecast';

  /** Whether the way to Friends is in the corner: not in hiking mode, nor over its whole map. Without it Layers has the corner. */
  let { social = true }: { social?: boolean } = $props();

  // The page is written in advance, for any address: until it runs, a hike in hiking mode may be what it opens,
  // so the button's place is kept, and empty.
  let running = $state(false);
  onMount(() => { running = true; });

  // Where Layers goes, so that it never meets the map's bottom right buttons (Mark, Record and
  // Locate: they stay put). Under the corner if the map is tall enough; else beside it, if the row
  // has room; else nowhere, until the map has room again (the sheet lowered). Taken out, not only
  // hidden, so its list closes and it cannot be reached. With no corner button it has the corner.
  // On a hike it is never out of reach: with nowhere at the right it goes under the menu, at the left.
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
  $effect(() => mapBarBottom.set(barTop + BAR));
  onDestroy(() => mapBarBottom.set(0));
  // 2 px to spare: a row squeezed to fit has none, and then the region's name is short of room.
  let rowHasRoom = $derived(barWidth - leftWidth - (GAP + LAYERS + GAP + CORNER) >= 2);
  let place = $derived(
    !social ? 'corner' : underTop + LAYERS + GAP <= $mapButtonsTop ? 'under' : rowHasRoom ? 'beside'
      : ($activeHike !== null || $hikeSession !== null) && $guideStripHeight === 0 ? 'left' : 'none'
  );
  $effect(() => layersLeft.set(place === 'left'));
  onDestroy(() => layersLeft.set(false));

  // Layers about to go with the focus on it, or in its list: the focus goes to the menu's button.
  let right = $state<HTMLElement>();
  $effect.pre(() => {
    if (place === 'none' && right?.querySelector('.layers')?.contains(document.activeElement)) menuButton?.focus();
  });

  // Under the corner, Layers goes below the guidance strip. Where the map is too short for that, or
  // for the strip itself above the buttons, the strip leaves the right edge free. It grows as it
  // narrows, so what did not fit still does not, and the two never alternate.
  let strip = $derived($guideStripHeight);
  let rightEdgeEnd = $derived(place === 'under' ? underTop + strip + GAP + LAYERS : barTop + BAR + GAP + strip);
  let aside = $derived(strip > 0 && rightEdgeEnd + GAP > $mapButtonsTop);
  let belowStrip = $derived(place === 'under' && strip > 0 && !aside ? strip + GAP : 0);
  $effect(() => guideStripAside.set(aside));
  onDestroy(() => guideStripAside.set(false));

  // With the whole map shown on a hike, the Layers list goes between hiking mode's strip and its bar.
  let listDown = $derived($hikeStripBottom > 0 ? Math.max(0, $hikeStripBottom - (barTop + BAR)) : 0);
  let listFoot = $derived($hikeBarHeight > 0 ? $hikeBarHeight + GAP : 0);

  // What stands over the map (a hike's banner): the list ends on the screen all the same. Read again as the map's height changes.
  let above = $derived.by(() => {
    void $mapButtonsTop;
    return bar ? Math.max(0, Math.round(bar.getBoundingClientRect().top - bar.offsetTop)) : 0;
  });

  // The saved forecast for the region on screen; refreshed by itself only on Wi-Fi when stale.
  // Runs on a region change only: it must not read the forecast it writes, or a saved forecast
  // (a new object on every load) would reload forever.
  $effect(() => {
    const r = $currentRegion;
    untrack(() => {
      loadSavedForecast(r.id);
      const f = get(forecast);
      // Not while the page is off screen: nothing is fetched then, and it is no failure.
      if (document.visibilityState === 'visible' && shouldAutoRefresh(f?.fetchedAt ?? null, Date.now(), connectionType())) void updateForecast(r);
    });
  });
  // Only if it is this region's.
  let regionForecast = $derived($forecast?.key === regionForecastKey($currentRegion) ? $forecast : null);

  // The day's weather, drawn as the choices' icons are (PurposeCards): sun and cloud where there is
  // neither a strong wind nor rain to tell of.
  const WEATHER: Record<Weather, string> = {
    fair: 'M10 3.5v1.7M4.7 5.7l1.2 1.2M2.5 11h1.7M15.3 5.7l-1.2 1.2M6.3 12.6a4 4 0 1 1 7.5-2.4M10 20h7.5a3.4 3.4 0 0 0 .5-6.8 4.9 4.9 0 0 0-9.3 1.1A2.9 2.9 0 0 0 10 20Z',
    rain: 'M7.5 15h9.3a4 4 0 0 0 .6-7.9 5.8 5.8 0 0 0-11 1.3A3.4 3.4 0 0 0 7.5 15ZM8.5 18l-1 2.5M12.7 18l-1 2.5M16.9 18l-1 2.5',
    wind: 'M3 9h10.2a2.7 2.7 0 1 0-2.6-3.5M3 13h15.2a2.7 2.7 0 1 1-2.6 3.5M3 17h7.2a2.2 2.2 0 1 1-2.1 2.8'
  };

  // Where they need two lines they break after a comma, never between a figure and its unit.
  const breakAtCommas = (text: string) => text.split(', ').map((part) => part.replaceAll(' ', '\u00a0')).join(', ');

  // The forecast in full, opened from its line in the menu; closed, the menu's button has the focus.
  let forecastOpen = $state(false);
  let menuButton = $state<HTMLElement>();
  async function closeForecast() {
    forecastOpen = false;
    await tick();
    menuButton?.focus();
  }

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
  // The places ticked are read from the phone as the menu opens; the hikes already have been.
  $effect(() => {
    if (menu) void loadVisits().catch(() => {});
  });

  let menu = $state(false);
  // The phone's Back closes the menu, back to its button.
  $effect(() => {
    if (!menu) return;
    return closeOnBack(() => {
      menu = false;
      menuButton?.focus();
    });
  });
  let regions = $state(false);
  let regionButton = $state<HTMLElement>();
  // And the region list, back to its chip.
  $effect(() => {
    if (!regions) return;
    return closeOnBack(() => {
      regions = false;
      regionButton?.focus();
    });
  });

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
  /** A track of the hiker's own is to be saved or cleared before the walk starts. */
  let unsaved = $state(false);
  async function freeWalk() {
    if (walkStarting) return;
    walkStarting = true;
    walkError = '';
    try {
      const got = await startFreeWalk(regionLandmarks);
      if ('unsaved' in got) {
        unsaved = true;
        return;
      }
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

<!-- A row that says how many this phone holds; nothing where it holds none. Read out as "Hikes, 12". -->
{#snippet counted(name: string, href: string, count: number)}
  <a class="ks-row" role="menuitem" {href} aria-label={count ? `${name}, ${count}` : undefined}>{name}{#if count}<span class="hint">{count}</span>{/if}</a>
{/snippet}

<div class="bar" class:over={$hikeStripBottom > 0} bind:this={bar} bind:clientWidth={barWidth}>
  <div class="status-bar" bind:clientHeight={statusBar}></div>
  <div class="left" class:searching bind:clientWidth={leftWidth}>
    {#if !searching}
    <div class="wrap">
      <button type="button" bind:this={menuButton} class="round ks-control ks-hit" aria-label="Menu" aria-expanded={menu} onclick={() => { menu = !menu; regions = false; walkError = ''; }}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>
      </button>
      {#if menu}
        <!-- Worked out as the menu opens, so that "Today" is today. -->
        {@const row = forecastRow(regionForecast, $forecastUpdate)}
        <div class="pop menu" role="menu">
          <button type="button" role="menuitem" class="sos" onclick={() => { emergencyOpen.set(true); menu = false; }}>Emergency</button>
          <button type="button" class="ks-row forecast" role="menuitem" aria-label={row.name} onclick={() => { menu = false; forecastOpen = true; }}>
            <svg class="weather" class:none={!row.weather} viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d={WEATHER[row.weather ?? 'fair']} fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" /></svg>
            <span class="what">Forecast{#if row.day}<span class="day" class:noted={row.note && row.day === 'today'}>, {row.day}</span>{/if}{#if row.note}, {row.note}{/if}</span>
            <span class="more">{row.days ?? ''}<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="m9 6 6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" /></svg></span>
            <span class="figures"><span>{breakAtCommas(row.figures)}</span></span>
          </button>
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
          <div class="record" role="group" aria-labelledby="record-h">
            <p class="record-h" id="record-h">Your record</p>
            {@render counted('Hikes', `${base}/hikes`, $walkedOwnHikes.length)}
            {@render counted("Places you've been", `${base}/been`, $beenIds.size)}
          </div>
          <div class="record" role="group" aria-labelledby="planning-h">
            <p class="record-h" id="planning-h">Planning</p>
            {@render counted('Routes to follow', `${base}/routes`, $ownRoutes.length)}
          </div>
          <a class="ks-row" role="menuitem" href="{base}/settings">Settings</a>
          <a class="ks-row" role="menuitem" href="{base}/account">Account</a>
          <!-- A bonus on the website, not part of the app: the game needs signal and lives beside
               the site, so the Android build leaves the row out. rel="external" keeps the router
               and the prerender crawl away from an address the game's own build serves. -->
          {#if !NATIVE}
            <a class="ks-row" role="menuitem" rel="external" href="{base}/games/contourgolf/">Contour Golf <span class="hint">a map-reading game</span></a>
          {/if}
        </div>
      {/if}
    </div>
    <div class="wrap">
      <button type="button" bind:this={regionButton} class="chip ks-control ks-hit" aria-label="Region: {$currentRegion.label}" aria-expanded={regions} onclick={() => { regions = !regions; menu = false; }}>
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
  <div class="right" bind:this={right} class:under={place === 'under'} class:beside={place === 'beside'} class:left-side={place === 'left'} style:--below-strip="{belowStrip}px"
    style:--list-down="{listDown}px" style:--list-foot="{listFoot}px" style:--above-map="{above}px">
    {#if social && running}<FriendsCorner />{:else if social}<div class="kept"></div>{/if}
    {#if place !== 'none'}<LayersSheet />{/if}
  </div>
  {/if}
</div>
<!-- Outside the bar, which lets taps through to the map. -->
{#if forecastOpen}<ForecastPanel onclose={() => void closeForecast()} />{/if}
{#if unsaved}<UnsavedTrack onready={() => { unsaved = false; void freeWalk(); }} oncancel={() => (unsaved = false)} />{/if}

<style>
  .bar {
    position: absolute; top: calc(8px + env(safe-area-inset-top, 0px)); left: 8px; right: 8px; z-index: 3;
    display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; pointer-events: none;
    container-type: inline-size;
  }
  /* What it opens is over hiking mode's strip, notice and bar, which come later in the page. */
  .bar.over { z-index: 4; }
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
  /* Layers is 4 px narrower than the corner: in 2 px, on its centre line, its list where it was. */
  .right.under { --layers-down: calc(48px + 8px + var(--strip-gap)); --layers-list-right: -2px; }
  .right.under > :global(.layers) { margin-right: 2px; }
  /* Layers at the corner's left, its list still at the screen's edge. */
  .right.beside { flex-direction: row-reverse; align-items: flex-start; --layers-list-right: calc(-1 * (48px + 8px)); }
  .right.left-side { --layers-down: calc(var(--ks-bar-h) + 8px); --layers-list-right: auto; --layers-list-left: 0px; }
  .right.left-side > :global(.layers) { position: absolute; left: 0; top: calc(var(--ks-bar-h) + 8px); }
  .right > :global(*) { pointer-events: auto; }
  .right > .kept { width: 48px; height: 48px; pointer-events: none; }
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
    display: flex; align-items: center; min-height: var(--row-h, 44px); padding: 0 0.8rem; border: 0; border-radius: var(--ks-radius-row);
    background: none; color: var(--ks-ink, #1b2420); font: inherit; font-size: var(--ks-text-md); text-align: left; text-decoration: none;
  }
  .pop.menu { width: min(21rem, calc(100vw - 16px)); box-sizing: border-box; padding: 0.6rem; --row-h: 48px; }
  /* Too tall for the screen, it scrolls: no row gives up its height. */
  .pop.menu > :global(*) { flex: none; }
  .pop .sos { justify-content: center; border-radius: 999px; background: var(--ks-danger-fill); color: #fff; font-weight: 700; cursor: pointer; }
  .pop .sos:hover, .pop .sos:active { background: var(--ks-danger-ink); }
  /* The weather, then what it is and how many days there are over the day's figures. */
  .pop .forecast {
    display: grid; grid-template-columns: auto minmax(0, 1fr) auto; column-gap: 0.6rem; min-height: 56px; margin-top: 0.4rem;
    padding-block: 0.35rem; line-height: 1.3; font-variant-numeric: tabular-nums;
  }
  .weather { color: var(--ks-accent-fill); }
  .weather.none { color: var(--ks-muted); }
  .what, .more { font-size: var(--ks-text-xs); color: var(--ks-muted); }
  /* Where the longest does not fit beside the days, a note stands in for "today" (another day is always named). */
  .what { container-type: inline-size; }
  @container (max-width: 11.8em) { .day.noted { display: none; } }
  .more { display: flex; align-items: center; gap: 0.1rem; white-space: nowrap; }
  .more svg { flex: none; margin-right: -0.25rem; }
  /* One line, up to the row's right edge. Its em is the usual size's, so where the longest figures do not
     fit at that size, with Larger text on a phone, they are a size smaller. */
  .figures { grid-column: 1 / 4; margin-right: -0.5rem; container-type: inline-size; font-size: var(--ks-text-sm); }
  @container (max-width: 17.5em) { .figures span { font-size: var(--ks-text-xs); } }
  .now { display: flex; flex-wrap: wrap; gap: 0 1.25rem; margin: 0; padding: 0.6rem 0.8rem; font-size: var(--ks-text-sm); }
  .info { margin: 0; padding: 0.35rem 0.8rem; font-size: var(--ks-text-sm); color: var(--ks-muted, #5d6862); }
  .tog { width: 30px; height: 18px; border-radius: 999px; background: #d3d9d1; position: relative; margin-left: auto; flex: none; }
  .tog::after { content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: left 150ms; }
  @media (prefers-reduced-motion: reduce) { .tog::after { transition: none; } }
  .tog.on { background: #2f7d4f; }
  .tog.on::after { left: 14px; }
  /* What the hiker has walked, then what they plan to: each a group set apart by the space around it, under its
     name. The heading is the pages' .ks-group-title, in the ink of what lies over the map. */
  .record { display: flex; flex-direction: column; margin: 0.75rem 0; }
  .record-h {
    margin: 0; padding: 0 0.8rem 0.25rem; font-size: var(--ks-text-xs); font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em;
    color: var(--ks-muted);
  }
  /* A little of what is behind a row, at its end. */
  .hint { margin-left: auto; padding-left: 0.75rem; font-size: var(--ks-text-sm); color: var(--ks-muted); font-variant-numeric: tabular-nums; }
  .pop [aria-checked='true'] { font-weight: 650; background: var(--ks-chip, #e9ece6); }
</style>
