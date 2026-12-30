<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { derived, get } from 'svelte/store';
  import { browser } from '$app/environment';
  import { base } from '$app/paths';
  import PageMeta from '$lib/components/PageMeta.svelte';
  import SiteCredit from '$lib/components/SiteCredit.svelte';
  import { HOME_TITLE, HOME_DESCRIPTION } from '$lib/seo/seo';
  import { NATIVE } from '$lib/native/flag';
  import { afterNavigate, goto } from '$app/navigation';
  import { page } from '$app/state';
  import { filterEntries, type FilterOptions } from '$lib/data/filter';
  import {
    areaIdOf, areasWithRoutes, isLoneRoute, faintRouteIds, isPastWashes, isFiltering, levelFor, offeredArea, pinEntries, routesLabel, routesInArea, trailColors, trailRouteIds, washIds,
    type AreaDef
  } from '$lib/data/area-map';
  import { doneRouteIds, hydrate } from '$lib/journal/store';
  import { guideStripHeight, layersLeft, layersOpen } from '$lib/map/guidance';
  import { layerVisibility } from '$lib/map/layer-groups';
  import AreaList from '$lib/components/AreaList.svelte';
  import AreaCard from '$lib/components/AreaCard.svelte';
  import AreaPanel from '$lib/components/AreaPanel.svelte';
  import RouteRow from '$lib/components/RouteRow.svelte';
  import { holdPageZoom } from '$lib/page-zoom';
  import FilterControl from '$lib/components/FilterControl.svelte';
  import { searchCatalog } from '$lib/data/search-sources';
  import MapView from '$lib/components/MapView.svelte';
  import BottomSheet from '$lib/components/BottomSheet.svelte';
  import RoutePreview from '$lib/components/RoutePreview.svelte';
  import { selection, clearSelection, setSelected } from '$lib/map/selection';
  import InfoCard from '$lib/components/InfoCard.svelte';
  import { closeCard, infoCard, showCard as showInfoCard } from '$lib/map/info-card';
  import { whatsHere } from '$lib/map/whats-here';
  import { areaState, enterArea, hoverArea, showCard, areaFromUrl } from '$lib/map/area-state';
  import { purposeState, resetPurposeState, setPurposeState } from '$lib/map/purpose-state';
  import {
    FULL_RANGE, PURPOSES, homeHref, purposeCount, purposeDef as defOf, purposeElsewhere, purposeFromUrl, purposePlaces, purposeRows, stepUp,
    type PurposeId, type PurposeState
  } from '$lib/data/purposes';
  import { areaPlaces, listedOnce, loadParks, loadWriteUps, parkRows, placesInShape, readAreaShapes, shapeCentre, type ListedPlace } from '$lib/data/explore';
  import type { Landmark } from '$lib/map/landmarks';
  import { placeRequest, placeFromUrl } from '$lib/map/place-request';
  import type { PlaceEntry } from '$lib/map/places';
  import { drawnByDay, hikeDays, openHike } from '$lib/map/multi-day-state';
  import PurposeControl from '$lib/components/PurposeControl.svelte';
  import PurposeCards from '$lib/components/PurposeCards.svelte';
  import { purposeOpen } from '$lib/components/purpose-cards';
  import PurposeOverview from '$lib/components/PurposeOverview.svelte';
  import { loadOverviews, type OverviewPick, type RegionOverviews } from '$lib/data/overviews';
  import PurposeChip from '$lib/components/PurposeChip.svelte';
  import { PURPOSE_VIEWS } from '$lib/components/purpose-views';
  import { areaFitMaxZoom, washMaxZoom } from '$lib/map/area-style';
  import { entriesInRegion, currentRegion, REGIONS, regionById, regionOfArea } from '$lib/map/region';
  import { cardPlacement } from '$lib/map/card-placement';
  import MapToolbar from '$lib/components/MapToolbar.svelte';
  import EmptyState from '$lib/components/EmptyState.svelte';
  import CardBody from '$lib/components/CardBody.svelte';
  import HikeStrip from '$lib/components/HikeStrip.svelte';
  import HikeNotice from '$lib/components/HikeNotice.svelte';
  import HikeBar from '$lib/components/HikeBar.svelte';
  import EndHikeSheet from '$lib/components/EndHikeSheet.svelte';
  import { type finishAnyHike, hikeSession, restoreHike, setPeek } from '$lib/hike/session.svelte';
  import { hikeSummaryHref, summariseFinished } from '$lib/hike/summary-view';
  import { feedHike } from '$lib/hike/feed';
  import { peekReturn } from '$lib/hike/peek';
  import { aheadCard } from '$lib/hike/ahead-card';
  import type { AheadItem } from '$lib/hike/ahead';
  import { emergencyOpen } from '$lib/map/emergency';
  import type { Card } from '$lib/map/info-card';
  import type { PageData } from './$types';
  import type { FeatureCollection, Polygon } from 'geojson';

  let { data }: { data: PageData } = $props();
  let opts = $state<FilterOptions>({ status: 'all', located: 'all' });
  let doneIds = $derived($doneRouteIds);
  // Only what this build can actually show. The camera is clamped to the region
  // and there is no basemap beyond it, so the other areas offered routes that
  // could never be reached — 51 of them, pinned over blank background.
  let regional = $derived(entriesInRegion(data.entries, $currentRegion));
  let shown = $derived(filterEntries(regional, opts, doneIds));
  // The union of every in-region route's named paths. Derived from `regional`,
  // NOT `shown`: filtering the list must not un-label the mountain underneath
  // it. See the MapView effect that consumes this.
  let pathVocabulary = $derived([...new Set(regional.flatMap((e) => e.mentionedPaths))]);

  // ---- Areas -------------------------------------------------------------

  let areas = $derived(data.areas);
  // The toolbar's search looks through every region's routes and areas, not only this one's.
  $effect(() => {
    searchCatalog.set({ entries: data.entries, areas: data.areas });
  });
  let byId = $derived(new Map(areas.map((a) => [a.id, a])));
  let known = $derived(new Set(areas.map((a) => a.id)));
  let areaColors = $derived(Object.fromEntries(areas.map((a) => [a.id, a.color])));
  let areaNames = $derived(Object.fromEntries(areas.map((a) => [a.id, a.short])));
  let titles = $derived(new Map(regional.map((e) => [e.id, e.title])));
  let trailNames = $derived(Object.fromEntries(titles));
  const titleOf = (id: string) => titles.get(id) ?? id;

  // The address is the source of the current area, so Back walks out one
  // level at a time and a shared link opens where it was shared. Browser only:
  // the page is prerendered, and SvelteKit throws if a prerender reads the
  // query string.
  // The purpose is read from the same address, and only from it: it is never stored, so
  // opening the app is always the open map.
  $effect(() => {
    if (!browser) return;
    const id = areaFromUrl(page.url, known);
    if (id !== get(areaState).areaId) {
      // A shared area link opens on the area's own map, whichever region was browsed last. Noted
      // as the region already, so the region-change effect below does not leave the area again.
      const here = get(currentRegion);
      const region = id === null ? null : regionOfArea(data.entries, id, here);
      if (region && region.id !== here.id) {
        regionWas = region.id;
        currentRegion.set(region);
      }
      enterArea(id);
    }
    setPurposeState(purposeFromUrl(page.url));
  });
  // A link from outside to a place on the map (?place, ?at: the games link each hole's flag): there,
  // in whichever region it is, with its card, as a search pick goes. Once for each such address, so
  // stepping Back to it later does not take the map away again.
  let placeLinkTaken = '';
  $effect(() => {
    if (!browser) return;
    const req = placeFromUrl(page.url);
    const key = page.url.search;
    untrack(() => {
      if (!req || placeLinkTaken === key) return;
      placeLinkTaken = key;
      if (req.regionId !== get(currentRegion).id) currentRegion.set(regionById(req.regionId));
      placeRequest.set(req);
    });
  });
  // The store outlives this page; the purpose must not. Leaving home (a route's page, say) and
  // coming back renders from the address again, never from what was on before.
  onDestroy(resetPurposeState);
  let purpose = $derived($purposeState);
  let purposeDef = $derived(defOf(purpose.id));
  // The purpose's matches, in its order: what the map pins and draws while it is on. The
  // unchanged `shown` when no purpose is on.
  let purposeShown = $derived(purposeRows(shown, purpose));

  // Primitives first, so everything derived below recomputes only when the
  // area or the selection really changes, not on every hover. An array that
  // is new on each hover would re-filter the map on each hover too.
  let areaId = $derived($areaState.areaId);
  let selectedId = $derived($selection.selectedId);
  let level = $derived(levelFor(areaId, areas));
  let zoom = $state(0);
  // The level's wash threshold: one value for the washes' zoom range and fade
  // (MapView) and for browsing below, so pins never show under full washes.
  let washZoom = $derived(washMaxZoom(level));
  // Only areas holding routes of this region: the area list is Cape Town's, and the Hex has none.
  // The areas that are this region's own: listed, washed, and what a route is filed under here.
  let areasHere = $derived(areasWithRoutes(areas, regional, data.entries));
  let topAreas = $derived(areasHere.filter((a) => a.parent === null));
  // Filtering pins every match, as before areas. Otherwise the
  // map is quiet until the reader zooms past the washes or enters an area:
  // then the routes in view draw as lines, whatever their source, and a pin
  // stands in for a route with no line. See area-map's pinEntries and trailRouteIds.
  // A purpose pins every match as a filter does.
  let filtering = $derived(isFiltering(opts) || purpose.id !== null);
  let pastWashes = $derived(isPastWashes({ zoom, washMaxZoom: washZoom, hasAreas: topAreas.length > 0 }));
  // Only this region's areas: two maps can overlap, and a neighbour's wash would be drawn and tappable here.
  let washes = $derived(washIds(level, areasHere));
  let pins = $derived(pinEntries({ level, shown: purposeShown, all: regional, filtering, pastWashes, selectedId }));
  // A multi-day hike open in the preview draws day by day (MapView's hike layers), so its one line
  // steps aside: only once the day lines have landed, so a hike whose lines cannot be read keeps its own.
  let hikeDrawn = $derived(drawnByDay($openHike, selectedId, $hikeDays, $currentRegion.id));
  let trailIds = $derived(trailRouteIds({ level, shown: purposeShown, pastWashes }).filter((id) => id !== hikeDrawn));
  // Under Multi-day hikes with none open, each listed hike draws whole and named from the opening zoom.
  let overviewHikes = $derived(
    purpose.id === 'multi-day' && hikeDrawn === null ? purposeShown.filter((e) => e.multiDay).map((e) => ({ id: e.id, title: e.title })) : []
  );
  // "All routes, faintly" (Layers): every other lined route, at any zoom.
  let faintIds = $derived(faintRouteIds({ on: $layerVisibility.allRoutes, shown: purposeShown, drawn: trailIds }));
  let routeColors = $derived(trailColors(regional, areaColors));
  // The area under the map's centre (MapView reports it). Zoomed in by hand,
  // the panel offers it in one row; nothing else in the panel follows the camera.
  let viewArea = $state<string | null>(null);
  let offeredId = $derived(
    offeredArea({ pastWashes, level, filtering, viewArea, areaId, routeCount: viewArea === null ? 0 : routesInArea(regional, viewArea).length })
  );
  let offered = $derived(offeredId === null ? null : (byId.get(offeredId) ?? null));
  let insideArea = $derived(level.kind === 'inside' ? (byId.get(level.areaId) ?? null) : null);
  // Routes outside every area: filed under the region itself, or in a guide area that has no wash.
  let definedAreas = $derived(new Set(areasHere.map((a) => a.id)));
  let lone = $derived(shown.filter((e) => isLoneRoute(e, $currentRegion.id, definedAreas)));
  let sides = $derived(areas.filter((a) => a.parent === 'table-mountain'));
  let tableMountain = $derived(byId.get('table-mountain') ?? null);
  // Table Mountain's routes that belong to no side (the Back Table).
  let sideless = $derived(routesInArea(shown, 'table-mountain').filter((e) => areaIdOf(e) === 'table-mountain'));

  // A pinch here zooms the map, never the page.
  onMount(() => holdPageZoom());

  // Hover on a computer, tap on a phone. Read on mount, not at prerender,
  // where there is no pointer to ask about.
  let canHover = $state(false);
  onMount(() => {
    canHover = typeof matchMedia === 'function' && matchMedia('(hover: hover)').matches;
  });

  // ---- The card ------------------------------------------------------------

  let mapView: MapView | undefined = $state();
  let paneWidth = $state(0);
  let paneHeight = $state(0);
  let cardHeight = $state(0);
  /** The hovered area's box on screen, in map-pane pixels, taken when it was pointed at. */
  let cardAt = $state<{ left: number; top: number; right: number; bottom: number } | null>(null);
  const CARD_WIDTH = 272;

  let floatingCard = $derived.by(() => {
    const id = $areaState.hoveredAreaId;
    if (!canHover || !id || !cardAt || selectedId || !washes.includes(id)) return null;
    return byId.get(id) ?? null;
  });
  let sheetCard = $derived.by(() => {
    const id = $areaState.cardAreaId;
    if (canHover || !id || !washes.includes(id)) return null;
    return byId.get(id) ?? null;
  });

  let cardStyle = $derived(
    cardAt ? cardPlacement(cardAt, CARD_WIDTH, cardHeight, paneWidth, paneHeight) : ''
  );

  function onAreaHover(id: string | null) {
    // On a phone a tap is a choice, made through the card; the synthetic
    // mousemove a tap fires must not stand in for hover.
    if (!canHover) return;
    hoverArea(id);
    cardAt = id ? (mapView?.areaBox(id) ?? null) : null;
  }

  function onRowHover(id: string | null) {
    hoverArea(id);
    cardAt = canHover && id ? (mapView?.areaBox(id) ?? null) : null;
  }

  // A row pointed at before the area shapes had arrived had no box to place its card by: take it
  // once they have (areaBox reads them), since the pointer will not move again to ask.
  $effect(() => {
    const id = $areaState.hoveredAreaId;
    if (!canHover || !id || cardAt) return;
    const box = mapView?.areaBox(id) ?? null;
    if (box) cardAt = box;
  });

  /** To the home page at an area and a purpose: the address is the source of both. */
  function go(at: { area: string | null; purpose: PurposeState }, opts: { replaceState?: boolean; state?: App.PageState } = {}) {
    return goto(homeHref(base, at), { noScroll: true, keepFocus: true, ...opts });
  }

  function enter(id: string | null) {
    // The entry remembers where it came from, so a back link can tell when
    // the level it wants is the one just behind it in history.
    void go({ area: id, purpose }, { state: { areaFrom: areaId } });
  }

  /**
   * Out one level. When the history entry behind this one is that level
   * (this page went in from it), step back to it rather than pushing a new
   * entry: pushing left the area just left one Back press away, so after
   * Atlantic -> back link -> Table Mountain, the browser's Back went into
   * Atlantic again. The spec has Back walk out one level at a time. Arrived
   * any other way (a shared link, a reload), push.
   */
  function leaveTo(parent: string | null) {
    const from = page.state.areaFrom;
    if (from !== undefined && from === parent) {
      // The step back lands on the entry as it was when the area was entered. A grade change made
      // in the area replaced only the area's own entry, so the one behind still has the old range:
      // once landed, that entry takes the purpose as it is now (see afterNavigate below). A replace
      // branch here instead would leave the old-range entry one Back away, and Back would no longer
      // leave the purpose in one step.
      landing = { area: parent, purpose };
      history.back();
    }
    // Came in from somewhere else in this visit (a search pick, the row for the area under
    // the map): the parent takes this entry's place, so Back does not go into the area again.
    else if (from !== undefined) void go({ area: parent, purpose }, { replaceState: true, state: { areaFrom: from } });
    else enter(parent);
  }

  // Where a back link's step back must end up: the level left to, with the purpose the reader had.
  let landing: { area: string | null; purpose: PurposeState } | null = null;
  afterNavigate((nav) => {
    if (landing === null || nav.type !== 'popstate') return;
    const want = landing;
    landing = null;
    const at = { area: areaFromUrl(page.url, known), purpose: purposeFromUrl(page.url) };
    // Only the purpose is put right; landing anywhere but the level asked for is left alone.
    if (at.area !== want.area || homeHref(base, at) === homeHref(base, want)) return;
    void go(want, { replaceState: true, state: page.state });
  });

  // An area belongs to its region: switching region (the chip, the "you're in ..." offer)
  // leaves it, or its panel would sit over the other region's map.
  let regionWas: string | undefined = undefined;
  $effect(() => {
    const id = $currentRegion.id;
    untrack(() => {
      if (regionWas !== undefined && id !== regionWas && areaId !== null) {
        void go({ area: null, purpose }, { replaceState: true });
      }
      regionWas = id;
    });
  });

  // ---- The purpose ---------------------------------------------------------

  // Choosing or leaving a purpose is a step Back undoes. It starts no area history of its own
  // (no `areaFrom`), so a back link afterwards pushes rather than stepping back into the old purpose.
  // The choice already on is no step at all: no entry to Back through, and the grades stay as set.
  function choosePurpose(id: PurposeId | null) {
    if (id === purpose.id) return;
    void go({ area: areaId, purpose: { id, grades: FULL_RANGE } });
  }
  // A change made with the purpose's own control (Scrambles' grades, Explore's kinds) takes the current
  // entry's place: Back leaves the purpose in one step, not once per toggle. It keeps the entry's state
  // as well: a replace without it drops `areaFrom`, and the back link in an entered area would then
  // push the region instead of stepping back out to it.
  function setPurpose(p: PurposeState) {
    void go({ area: areaId, purpose: p }, { replaceState: true, state: page.state });
  }
  /** The purpose's line for another region: switch to it, as the toolbar's region chip does, keeping the purpose. */
  // The region a purpose is being carried to: until the map is there, the purpose is not judged by
  // the region being left, where it has nothing (the reason it is being carried).
  let carryingTo: string | null = null;
  async function purposeRegion(regionId: string, id: PurposeId) {
    const want: PurposeState = purpose.id === id ? purpose : { id, grades: FULL_RANGE };
    carryingTo = regionId;
    // Out of this region's area first, so the region-change effect has nothing left to leave. Leaving
    // an area for another region takes its entry's place, as the toolbar's region change does: Back
    // would otherwise go into an area of a region no longer on the map.
    if (areaId !== null || purpose.id !== id) {
      await go({ area: null, purpose: want }, { replaceState: areaId !== null });
      await tick();
    }
    currentRegion.set(regionById(regionId));
  }

  // Every region's write-ups (landmarks-<region>.json), read once in the browser: Explore's places, and
  // its count in the picker, which leaves Explore out until they are here.
  let writeUps = $state.raw<Record<string, Landmark[]> | null>(null);
  onMount(() => {
    void loadWriteUps(fetch, base, REGIONS.map((r) => r.id)).then((w) => (writeUps = w));
  });
  // Every region's parks, forests and gardens (places-<region>.json): Explore's first group.
  let parks = $state.raw<Record<string, PlaceEntry[]>>({});
  onMount(() => {
    void loadParks(fetch, base, REGIONS.map((r) => r.id)).then((p) => (parks = p));
  });
  let parksHere = $derived(parkRows(parks[$currentRegion.id] ?? []));
  let placesHere = $derived(writeUps ? (writeUps[$currentRegion.id] ?? []) : null);

  let counts = $derived(
    Object.fromEntries(
      PURPOSES.flatMap((p) => (p.listsPlaces && placesHere === null ? [] : [[p.id, purposeCount(regional, p.id, placesHere ?? []) + (p.listsPlaces ? parksHere.length : 0)]]))
    ) as Partial<Record<PurposeId, number>>
  );
  // For a purpose with none here: the other region with the most.
  let elsewhere = $derived(
    purposeElsewhere(
      REGIONS.map((r) => ({ id: r.id, label: r.label, entries: entriesInRegion(data.entries, r), places: writeUps?.[r.id] ?? [] })),
      $currentRegion.id
    )
  );
  // The hardest scramble the reader has logged anywhere, not only in the open region.
  let stepUpRange = $derived(stepUp(data.entries.filter((e) => doneIds.has(e.id))));
  // Under a purpose an entered area narrows the list to its routes; Table Mountain (its sides
  // level) included, which `insideArea` leaves out.
  let purposeArea = $derived(level.kind === 'top' || areaId === null ? null : (byId.get(areaId) ?? null));
  let purposeList = $derived(purposeArea ? routesInArea(purposeShown, purposeArea.id) : purposeShown);
  // The same with the purpose's own control at its widest: its view tells "none here" from "none at
  // what was chosen" by it, and Day hikes counts the routes a chosen length leaves out.
  let purposeWidest = $derived.by(() => {
    if (purpose.id === null) return [];
    const widest = purposeRows(shown, { id: purpose.id, grades: FULL_RANGE });
    return purposeArea ? routesInArea(widest, purposeArea.id) : widest;
  });

  // An entered area narrows a purpose of places to those inside its shape: they are not filed under
  // areas as routes are. The shapes are read when first needed (the map has them in its cache).
  // Asked for twice; if both fail the list is the region's (areaPlaces), never a wait without end.
  let areaShapes = $state.raw<FeatureCollection<Polygon, { areaId: string }> | null>(null);
  let shapesFailed = $state(false);
  let shapesAsked = false;
  $effect(() => {
    if (!browser || !purposeDef?.listsPlaces || purposeArea === null || shapesAsked) return;
    shapesAsked = true;
    void readAreaShapes<FeatureCollection<Polygon, { areaId: string }>>(`${base}/data/areas.geojson`).then((shapes) => {
      areaShapes = shapes;
      shapesFailed = shapes === null;
    });
  });
  let areaRings = $derived(
    purposeArea && areaShapes
      ? areaShapes.features.filter((f) => f.properties.areaId === purposeArea!.id).map((f) => f.geometry.coordinates[0])
      : null
  );
  // The purpose's places before its own choice (Explore's kinds): the region's, or the area's; null while loading.
  let placesIn = $derived(areaPlaces(placesHere, purposeArea, areaRings, shapesFailed));
  let purposePlaceList = $derived(purposeDef?.listsPlaces ? placesIn.places : []);
  // The area the purpose's list is headed with: none when a purpose of places lists the region's instead.
  let listArea = $derived(purposeDef?.listsPlaces ? placesIn.area : purposeArea);
  // What the map draws for a purpose of places: the region's, its own choice applied. Null otherwise,
  // which leaves the base map's landmarks as the reader has them.
  let mapPlaces = $derived(purposeDef?.listsPlaces ? purposePlaces(placesHere ?? [], purpose) : null);
  // The parks, forests and gardens it lists with them; in an area, those whose centre is inside it.
  let purposeParks = $derived(!purposeDef?.listsPlaces ? [] : listArea && areaRings ? placesInShape(parksHere, areaRings) : parksHere);
  // How many the panel lists: the sheet's bar says it.
  let listedCount = $derived(
    purposeList.length + purposeParks.length + (purposePlaceList ? listedOnce(purposePlaces(purposePlaceList, purpose)).length : 0)
  );

  // Where "nearest" is measured from: fixed when the list is formed (a purpose chosen, the region
  // changed, an area entered or left), never as the map moves, so the list does not shift under a
  // finger. The area's middle inside one; else where the map is looking; else the region's opening frame.
  const regionMiddle = (r: typeof $currentRegion): [number, number] => {
    const b = r.focus ?? r.bbox;
    return [(b.west + b.east) / 2, (b.south + b.north) / 2];
  };
  let listCentre = $state<[number, number]>([0, 0]);
  $effect(() => {
    void `${purpose.id}|${$currentRegion.id}|${purposeArea?.id ?? ''}|${areaRings !== null}`;
    untrack(() => {
      listCentre = (areaRings && shapeCentre(areaRings)) || mapView?.centre() || regionMiddle($currentRegion);
    });
  });

  /** A place chosen in a purpose's list: there, with its card in the panel, as a search pick does. Back returns to the list, where it was. */
  function goToPlace(l: ListedPlace) {
    placeRequest.set({ name: l.name, kind: l.kind, lon: l.lon, lat: l.lat, regionId: $currentRegion.id, ...(l.park ? { park: l.park } : {}) });
  }

  // What each purpose is like in the open region and how to go about it, above the purpose's list.
  let overviews = $state.raw<{ regionId: string; of: RegionOverviews } | null>(null);
  $effect(() => {
    const id = $currentRegion.id;
    let left = false;
    void loadOverviews(fetch, base, id).then((of) => {
      if (!left) overviews = { regionId: id, of };
    });
    return () => (left = true);
  });
  // The region's, so not inside an area, and never the last region's while the next one's is read.
  let overview = $derived(
    purposeDef && !listArea && overviews?.regionId === $currentRegion.id ? (overviews.of[purposeDef.id] ?? null) : null
  );
  // Which purposes the open region has an overview of; empty until its overviews are read.
  let overviewsHere = $derived<Partial<Record<PurposeId, boolean>>>(
    overviews?.regionId === $currentRegion.id
      ? Object.fromEntries(PURPOSES.map((p) => [p.id, !!overviews!.of[p.id]]))
      : {}
  );
  // A purpose on with nothing to show in the region it is now in (moved there, or a link to it) is
  // cleared, as choosing it again would: its card is closed, and it would open an empty page. Only
  // once both its count and the region's overviews are known.
  $effect(() => {
    const id = purpose.id;
    if (id === null || overviews?.regionId !== $currentRegion.id) return;
    if (carryingTo !== null) {
      if (carryingTo !== $currentRegion.id) return;
      carryingTo = null;
    }
    if (purposeOpen(counts[id], !!overviewsHere[id]) === false) untrack(() => choosePurpose(null));
  });
  function openPick(pick: OverviewPick) {
    if (pick.route !== undefined) return setSelected(pick.route);
    const place = placesHere?.find((l) => l.name === pick.place);
    if (place) goToPlace(place);
  }

  /** One of the choices at the top of the panel: its page is what was asked for, so the phone's sheet opens on it. */
  function chooseCard(id: PurposeId) {
    choosePurpose(id);
    sheetFolded = false;
    void tick().then(() => sheet?.scrollTo(0));
  }
  // At the region's own level with nothing chosen or open. Elsewhere the pill does the choosing.
  let showCards = $derived(!purposeDef && !selectedId && !sheetCard && !$infoCard && level.kind === 'top');

  /** A wash clicked or a row chosen: going in on a computer, its card on a phone. */
  function choose(id: string) {
    if (canHover) enter(id);
    else showCard(id);
  }

  function dismissCard() {
    showCard(null);
    hoverArea(null);
  }

  // ---- The camera ----------------------------------------------------------

  let fitArea = $state<{ id: string | null; nonce: number; maxZoom?: number } | null>(null);
  let fitNonce = 0;

  /** A fit to an area, capped so the level it shows keeps its washes at full strength. */
  function fitTo(id: string | null) {
    fitArea = { id, nonce: ++fitNonce, maxZoom: areaFitMaxZoom(levelFor(id, areas)) };
  }
  // The area the camera was last sent to. Plain, so writing it re-runs nothing;
  // undefined until the first run, which only fits a non-opening area (the map
  // frames the opening view itself on mount).
  let fittedFor: string | null | undefined = undefined;

  $effect(() => {
    const id = areaId;
    untrack(() => {
      const first = fittedFor === undefined;
      if (!first && id === fittedFor) return;
      fittedFor = id;
      if (first && id === null) return;
      fitTo(id);
    });
  });

  // Leaving a route's preview below the top level returns the camera to the
  // area, which the selection had flown away from: inside an area, and at
  // Table Mountain's sides, whose popular picks and "On top" rows preview too.
  let lastSelected: string | null = null;
  $effect(() => {
    const id = selectedId;
    untrack(() => {
      if (lastSelected !== null && id === null && level.kind !== 'top') fitTo(areaId);
      lastSelected = id;
    });
  });

  // The phone's sheet starts folded, so the map has the screen; a wide screen never folds
  // (BottomSheet's CSS). It opens itself for what was just asked for: a route, an area's
  // card, an area entered.
  let sheetFolded = $state(true);
  $effect(() => {
    if (selectedId !== null || sheetCard !== null || areaId !== null) sheetFolded = false;
  });

  // What a tap on the map opened. It takes the panel's place, with a way back, except for a stretch of
  // the route that is open: that one sits on top of the route's own preview.
  let stretch = $derived($infoCard?.routeId !== undefined && $infoCard.routeId === selectedId);
  // "What's here?" (a tap that reached several things) takes the panel's place as a card does.
  let covered = $derived(($infoCard !== null && !stretch) || ($infoCard === null && $whatsHere !== null));

  // Opening a card opens the phone's sheet; closing it puts the panel back as it was, folded or
  // scrolled, unless the reader has gone somewhere else meanwhile.
  let sheet = $state<BottomSheet>();
  let before: { folded: boolean; top: number; selectedId: string | null; areaId: string | null; purposeId: PurposeId | null } | null = null;
  $effect.pre(() => {
    const card = $infoCard ?? $whatsHere;
    untrack(() => {
      if (card) {
        before ??= { folded: sheetFolded, top: sheet?.scrolled() ?? 0, selectedId, areaId, purposeId: purpose.id };
        sheetFolded = false;
        void tick().then(() => sheet?.scrollTo(0));
      } else if (before) {
        const was = before;
        before = null;
        if (was.selectedId !== selectedId || was.areaId !== areaId || was.purposeId !== purpose.id) return;
        sheetFolded = was.folded;
        void tick().then(() => sheet?.scrollTo(was.top));
      }
    });
  });
  // Going to a route, an area or a purpose leaves the card: it would hide what was just asked for.
  $effect(() => {
    void `${selectedId}|${areaId}|${purpose.id}`;
    untrack(() => {
      if ($infoCard && ($infoCard.routeId === undefined || $infoCard.routeId !== selectedId)) closeCard();
    });
  });

  // What the panel holds under any card: the phone's bar says it, and the card's way back names it.
  let panelLabel = $derived(
    selectedId ? titleOf(selectedId)
    : sheetCard ? sheetCard.name
    // Under a purpose the bar is the list's title (PurposeList hides its own heading in the sheet),
    // so an entered area is named in it; the region is the toolbar's chip just above.
    : purposeDef ? `${purposeDef.label}${listArea ? ` in ${listArea.name}` : ''} · ${listedCount}`
    : insideArea ? insideArea.name
    : level.kind === 'sides' ? 'Table Mountain'
    : topAreas.length ? 'Hiking areas' : 'Routes'
  );
  let sheetLabel = $derived(covered && $infoCard ? $infoCard.title : covered ? "What's here?" : panelLabel);

  let hoveredArea = $derived(canHover ? $areaState.hoveredAreaId : ($areaState.cardAreaId ?? $areaState.hoveredAreaId));

  // ---- Hiking mode -----------------------------------------------------------

  // Only ever asked for by the address (the Start sheet's Hiking mode): never the default.
  let hikeParam = $derived(browser ? page.url.searchParams.get('hike') : null);
  let hiking = $derived(hikeParam !== null && $hikeSession?.hikeId === hikeParam);
  let peeking = $derived(hiking && $hikeSession!.peek);

  /** The address without ?hike, in this entry's place. */
  function leaveHikeUrl() {
    const u = new URL(page.url);
    u.searchParams.delete('hike');
    return goto(`${u.pathname}${u.search}`, { replaceState: true, noScroll: true, keepFocus: true, state: page.state });
  }
  // A reload, or Android killing the page, comes back to the same walk; a hike not saved here is planning.
  let restoredFor: string | null = null;
  let destroyed = false;
  onDestroy(() => (destroyed = true));
  $effect(() => {
    const id = hikeParam;
    untrack(() => {
      if (id === restoredFor) return;
      restoredFor = id;
      if (id === null) return;
      // The journal first: a hike it says is finished is not walked again.
      void hydrate()
        .catch((e) => console.warn('hike: journal', e))
        .then(() => {
          if (!destroyed && restoredFor === id && !restoreHike(id)) void leaveHikeUrl();
        });
    });
  });
  // The session hears every fix, and the recorder's from while the screen was off.
  let sessionLive = $derived($hikeSession !== null);
  $effect(() => {
    if (sessionLive) return feedHike();
  });
  // The whole map, for a moment: back after 30 s without a touch, never while something tapped
  // on it is open (a card, a What's here list, a route's preview, Layers).
  const tappedOpen = derived([infoCard, whatsHere, selection, layersOpen], ([c, w, s, l]) => c !== null || w !== null || s.selectedId !== null || l);
  let peekTimer: ReturnType<typeof peekReturn> | null = null;
  $effect(() => {
    if (!peeking) return;
    const timer = peekReturn(() => setPeek(false));
    peekTimer = timer;
    // Layers is used to look at the map: closing it is a touch, and leaves the time to look. Heard before the next, which would go back at once.
    let listed = false;
    const offLayers = layersOpen.subscribe((open) => {
      if (listed && !open) timer.touch();
      listed = open;
    });
    const off = tappedOpen.subscribe((open) => timer.card(open));
    return () => {
      offLayers();
      off();
      timer.stop();
      peekTimer = null;
    };
  });
  // A route picked during the peek is the peek's: the hike's own screen lets it go.
  $effect(() => {
    if (hiking && !peeking) untrack(() => get(selection).selectedId !== null && clearSelection());
  });
  // What is coming up, tapped: its card, short, over the bar.
  let aheadShown = $state.raw<Card | null>(null);
  function openAhead(item: AheadItem) {
    aheadShown = aheadCard(item, Object.values(writeUps ?? {}).flat());
    showInfoCard(aheadShown);
  }
  /** The hike End hike was tapped for, while its sheet is open. */
  let endingId = $state<string | null>(null);
  // Finishing from here leaves by its own way; ended anywhere else (the banner), the page drops
  // ?hike, so that a reload does not ask for a hike that is over.
  let wasHiking = false;
  $effect(() => {
    const now = hiking;
    const live = $hikeSession !== null;
    untrack(() => {
      if (wasHiking && !now && !live && hikeParam !== null && endingId === null) void leaveHikeUrl();
      wasHiking = now;
    });
  });
  /** The hike finished here last: finished once, since a second time has no session left and would empty its summary. */
  let finishedHere: string | null = null;
  async function onHikeFinished(id: string, done: Awaited<ReturnType<typeof finishAnyHike>>) {
    if (finishedHere === id) return;
    finishedHere = id;
    try {
      await summariseFinished(id, done);
      closeCard();
      await goto(hikeSummaryHref(base, id), { replaceState: true });
    } finally {
      endingId = null;
    }
  }
  function onSheetClosed() {
    endingId = null;
    // Closed on a hike that turned out to be over: there is no hiking mode left to go back to.
    if (get(hikeSession) === null && hikeParam !== null) void leaveHikeUrl();
  }
  async function onHikeDiscarded() {
    closeCard();
    try {
      await leaveHikeUrl();
    } finally {
      endingId = null;
    }
  }
</script>

<PageMeta title={HOME_TITLE} description={HOME_DESCRIPTION} />

<h1 class="visually-hidden">Spoorsny</h1>

<div class="split" class:hiking>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="map-pane" bind:clientWidth={paneWidth} bind:clientHeight={paneHeight} onpointerdown={() => peekTimer?.touch()}>
    <!-- Pins follow the filters, so filtering the list filters the map too. -->
    <MapView
      bind:this={mapView}
      entries={pins}
      openingEntries={regional}
      {pathVocabulary}
      {washes}
      enteredArea={areaId}
      {hoveredArea}
      {areaColors}
      {areaNames}
      {fitArea}
      washMaxZoom={washZoom}
      onareahover={onAreaHover}
      onareaclick={choose}
      onzoom={(z) => (zoom = z)}
      onblankclick={() => {
        if (!canHover) dismissCard();
      }}
      {trailIds}
      trailColors={routeColors}
      {faintIds}
      onviewarea={(id) => (viewArea = id)}
      {trailNames}
      liftedId={$selection.hoveredId}
      dotColor={insideArea?.color ?? null}
      places={mapPlaces}
      quiet={purposeDef?.landmarks ?? null}
      hikes={overviewHikes}
      mode={hiking && !peeking ? 'hiking' : 'planning'}
    />
    {#if !hiking || peeking}<MapToolbar social={hikeParam === null} />{/if}
    <!-- On the map, not in the panel: the tuned map is never taken for the whole one, even
         with a route open or the phone's sheet folded. -->
    {#if purposeDef && !hiking}
      <!-- Navigate here's strip keeps the top left; while it is up, the chip sits under it. -->
      <div class="purpose-chip" style:--below-guide="{($guideStripHeight > 0 ? $guideStripHeight + 8 : 0) + ($layersLeft ? 52 : 0)}px">
        <PurposeChip label={purposeDef.label} onclear={() => choosePurpose(null)} />
      </div>
    {/if}
    {#if floatingCard}
      <!-- Beside the area, never over it (see cardPlacement). pointer-events:
           none as well, so even where it must overlap a neighbour it never takes
           the pointer off the wash it describes. -->
      <div class="floating" style={cardStyle} bind:clientHeight={cardHeight} data-testid="floating-card">
        <AreaCard area={floatingCard} entries={regional} {titleOf} explore={false} onexplore={() => {}} />
      </div>
    {/if}
    {#if hiking}
      <!-- Hiking mode: the map has the screen, the strip at the top, the bar at the bottom. -->
      <HikeStrip onopen={openAhead} />
      {#if $infoCard && $infoCard === aheadShown}
        <div class="hike-card" role="dialog" aria-label={$infoCard.title}>
          <div class="hike-card-head">
            <div>
              <h2>{$infoCard.title}</h2>
              {#if $infoCard.sub}<p class="sub">{$infoCard.sub}</p>{/if}
            </div>
            <button type="button" class="close" aria-label="Close" onclick={closeCard}>×</button>
          </div>
          <CardBody card={$infoCard} short />
        </div>
      {:else if $infoCard || $whatsHere}
        <div class="hike-card"><InfoCard /></div>
      {:else if peeking && selectedId}
        <div class="hike-card preview-card"><RoutePreview routeId={selectedId} onclose={clearSelection} onplace={goToPlace} /></div>
      {:else}
        <HikeNotice onread={openAhead} />
      {/if}
      <HikeBar
        peeking={peeking}
        onfinish={() => (endingId = get(hikeSession)?.hikeId ?? null)}
        onmark={() => void mapView?.markSpot()}
        onwholemap={() => setPeek(true)}
        onback={() => setPeek(false)}
        onemergency={() => emergencyOpen.set(true)}
      />
    {/if}
  </div>
  <!-- A region with no routes at all gives the whole screen to the map, until something on it is tapped. -->
  {#if !hiking && (regional.length || $infoCard || $whatsHere)}
  {#snippet choices()}<PurposeCards {counts} overviews={overviewsHere} regionName={$currentRegion.label} onchoose={chooseCard} />{/snippet}
  <BottomSheet bind:this={sheet} bind:collapsed={sheetFolded} label={sheetLabel} peek={showCards ? choices : undefined}>
    <InfoCard back={$whatsHere ? "What's here?" : panelLabel} over={stretch && selectedId ? titleOf(selectedId) : null} />
    <!-- Hidden under a card, not taken down: a list keeps its choices, a hike its chosen day. -->
    <div class="under" class:below={stretch} hidden={covered}>
    <!-- Selecting a route turns the panel into that route, filters and all:
         leaving the filter up would let it drop the very route being
         read out of the list underneath it. The filter state itself survives in
         `opts`, so closing the preview restores the list exactly as it was. -->
    {#if selectedId}
      <RoutePreview routeId={selectedId} onclose={clearSelection} onplace={goToPlace} />
    {:else if sheetCard}
      <button type="button" class="back" onclick={dismissCard}>
        ← {level.kind === 'sides' ? 'Table Mountain' : 'All areas'}
      </button>
      <AreaCard area={sheetCard} entries={regional} {titleOf} explore onexplore={() => enter(sheetCard.id)} />
    {:else}
      <!-- What the reader came for, and the two filters, each behind one word at every
           level. Finding by name is the map's search (the toolbar), so the panel has no search box. -->
      <div class="controls">
        {#if !showCards}
          <PurposeControl
            value={purpose.id}
            {counts}
            {elsewhere}
            regionName={$currentRegion.label}
            onchoose={choosePurpose}
            onregion={(r, id) => void purposeRegion(r, id)}
          />
        {/if}
        <FilterControl bind:value={opts} />
      </div>
      <!-- Zoomed in by hand: the area being looked at, offered in one row. The
           list below never follows the camera. Never under a purpose (offeredArea's `filtering`). -->
      {#if offered}
        <button type="button" class="view-area" onclick={() => enter(offered.id)}>
          {offered.name} · {routesLabel(routesInArea(regional, offered.id).length)} ›
        </button>
      {/if}
      {#if purposeDef}
        <!-- Under a purpose the panel is one flat list, the region's or the area entered: the
             purpose's own view (purpose-views.ts), its control above its rows. -->
        {@const View = PURPOSE_VIEWS[purposeDef.id]}
        {#if overview}<PurposeOverview {overview} {titleOf} onpick={openPick} />{/if}
        <View
          {purpose}
          routes={purposeList}
          widest={purposeWidest}
          places={purposePlaceList}
          parks={purposeParks}
          centre={listCentre}
          area={listArea}
          regionName={$currentRegion.label}
          {doneIds}
          stepUp={stepUpRange}
          onchange={setPurpose}
          onback={() => leaveTo(null)}
          onclear={() => choosePurpose(null)}
          onplace={goToPlace}
          elsewhere={counts[purposeDef.id] === 0 ? (elsewhere[purposeDef.id] ?? null) : null}
          onregion={(r) => void purposeRegion(r, purposeDef!.id)}
        />
      {:else if level.kind === 'top'}
        {#if topAreas.length}
          <h2 class="list-head">Hiking areas</h2>
          <AreaList areas={topAreas} entries={regional} onhover={onRowHover} onchoose={choose} />
        {/if}
        {#if lone.length}
          <h2 class="list-head">{topAreas.length ? 'Other routes' : 'Routes'}</h2>
          {#each lone as route (route.id)}
            <RouteRow {route} done={doneIds.has(route.id)} />
          {/each}
        {/if}
        {#if !topAreas.length && !lone.length}
          <EmptyState text="No routes match these filters." action={{ label: 'Clear the filter', run: () => (opts = { status: 'all', located: 'all' }) }} />
        {/if}
        <!-- Every area's own page, as plain links: the way to every route without the map, for a
             reader with scripts off and for search engines. On the website only. -->
        {#if !NATIVE && data.areaPages?.length}
          <nav class="by-area" aria-labelledby="by-area-head">
            <h2 class="list-head" id="by-area-head">Browse by area</h2>
            <ul>
              {#each data.areaPages as a (a.id)}<li><a href="{base}/area/{a.id}">{a.name}</a></li>{/each}
            </ul>
          </nav>
          <SiteCredit />
        {/if}
      {:else if level.kind === 'sides' && tableMountain}
        <button type="button" class="back" onclick={() => leaveTo(null)}>← All areas</button>
        <AreaCard area={tableMountain} entries={regional} {titleOf} explore={false} onexplore={() => {}} choosable {doneIds} />
        <h3 class="list-head">Six sides</h3>
        <AreaList areas={sides} entries={regional} onhover={onRowHover} onchoose={choose} />
        {#if sideless.length}
          <h3 class="list-head">On top</h3>
          {#each sideless as route (route.id)}
            <RouteRow {route} done={doneIds.has(route.id)} />
          {/each}
        {/if}
      {:else if insideArea}
        <AreaPanel
          area={insideArea}
          entries={shown}
          allEntries={regional}
          {doneIds}
          onback={() => leaveTo((insideArea as AreaDef).parent)}
        />
      {/if}
    {/if}
    </div>
  </BottomSheet>
  {/if}
</div>
<!-- Outside hiking mode, which ends before this has done with it. -->
{#if endingId !== null}
  <EndHikeSheet hikeId={endingId} onfinished={(id, done) => void onHikeFinished(id, done)}
    ondiscarded={() => void onHikeDiscarded()} onclose={onSheetClosed} />
{/if}

<style>
  /* Fill whatever height the layout's <main> gives us. Never hard-code the
     header's height: a magic number silently desyncs the moment the header
     changes, leaving either a gap or an overflowing page. */
  .split {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 22rem;
    height: 100%;
  }
  /* Both axes need the explicit zero minimum. Without min-height, MapView's
     own min-height becomes this pane's min-content floor, which a 1fr track
     cannot shrink below — so a short landscape screen overflows the split
     and the page starts scrolling. */
  .map-pane { min-width: 0; min-height: 0; position: relative; }

  @media (max-width: 48rem) {
    .split { grid-template-columns: 1fr; grid-template-rows: minmax(0, 1fr) auto; }
  }
  /* Hiking mode has no panel: the map takes the screen. */
  .split.hiking { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); }

  /* The map's own buttons (Locate, and on the phone the recorder) above the bar, not under it.
     The bar has its own Mark this spot, so the map's is not shown twice. */
  .split.hiking :global(.locate-slot) { bottom: calc(8px + var(--ks-hike-bar-h, 64px) + 8px); }
  .split.hiking :global(.locate-slot .mark) { display: none; }
  /* And the compass, on the other side. */
  /* No room between hiking mode's strip and bar for more than the compass; two fingers or a wheel still zoom. */
  @media (max-height: 600px) { .split.hiking :global(:is(.maplibregl-ctrl-zoom-in, .maplibregl-ctrl-zoom-out)) { display: none; } }
  .split.hiking :global(.maplibregl-ctrl-bottom-left) { bottom: calc(8px + var(--ks-hike-bar-h, 64px)); }
  /* Where the pane is too narrow for the notice or card to clear those buttons, they make room. */
  @media (max-width: 40rem) {
    .split.hiking .hike-card,
    .split.hiking :global([data-testid='hike-notice']) { right: 68px; }
  }

  /* A card over the map, where the notice sits: just above the bar. */
  .hike-card {
    position: absolute; left: 8px; right: 8px; bottom: calc(8px + var(--ks-hike-bar-h, 64px) + 8px); z-index: 3;
    max-width: 30rem; max-height: 45%; overflow-y: auto; margin: 0 auto; padding: 0.6rem 0.8rem;
    border-radius: var(--ks-radius-card); background: var(--ks-surface); color: var(--ks-ink);
    box-shadow: var(--ks-shadow-pop);
  }
  /* The preview fills a panel of its own; here it takes its height and the card scrolls it. */
  .preview-card :global(.preview) { height: auto; }
  .preview-card :global(.preview .body) { overflow: visible; }
  .hike-card-head { display: flex; align-items: flex-start; gap: 0.5rem; }
  .hike-card-head > div { flex: 1; }
  .hike-card h2 { margin: 0; font-size: var(--ks-text-lg); }
  .hike-card .sub { margin: 0.1rem 0 0.4rem; font-size: var(--ks-text-sm); color: var(--ks-muted); }
  .hike-card .close {
    flex: none; width: 44px; min-height: 44px; border: 0; border-radius: 999px;
    background: var(--ks-chip); color: var(--ks-ink); font-size: var(--ks-text-lg);
  }

  .floating {
    position: absolute;
    z-index: 2;
    pointer-events: none;
    padding: 0.85rem 1rem 0.95rem;
    /* Map chrome: it floats over the light map in either scheme, so it stays light, as the
       toolbar and the landmark card do. */
    background: var(--ks-surface);
    color: var(--ks-ink);
    border-radius: var(--ks-radius-pop);
    box-shadow: var(--ks-shadow-pop);
    /* Its own padding is the inset; the card inside adds none. */
    --ks-inset: 0rem;
  }

  /* No box of its own, so a route's preview still fills the panel. */
  .under { display: contents; }
  .under[hidden] { display: none; }
  /* Under a card the preview takes its own height, and the panel scrolls the two as one. */
  .under.below :global(.preview) { height: auto; }
  .under.below :global(.preview .body) { overflow: visible; }

  /* The purpose pill and Filter on one line. The pill's open list is ordered after Filter and
     takes the whole width, so it opens under the row and never pushes Filter off it. */
  .controls { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 0 0.5rem; }

  /* Under the toolbar's row of buttons, at the left. Below the toolbar's menus (z 3). */
  .purpose-chip {
    position: absolute;
    top: calc(8px + env(safe-area-inset-top, 0px) + var(--ks-bar-h) + 8px + var(--below-guide, 0px));
    left: 8px;
    z-index: 2;
  }

  .view-area {
    display: flex;
    align-items: center;
    width: 100%;
    min-height: 48px;
    padding: 0 var(--ks-inset, 0.5rem);
    margin: 0 0 0.5rem;
    border: 0;
    border-radius: 8px;
    box-shadow: inset 0 0 0 1px var(--ks-page-outline);
    background: transparent;
    color: inherit;
    font: inherit;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
  }
  .view-area:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
  .view-area:active { background: color-mix(in srgb, currentColor 14%, transparent); }

  .back {
    display: inline-flex;
    align-items: center;
    min-height: 48px;
    padding: 0 var(--ks-inset, 0.5rem);
    margin: 0 0 0.25rem;
    border: none;
    border-radius: 8px;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .back:hover, .back:focus-visible { background: color-mix(in srgb, currentColor 8%, transparent); }
  .back:active { background: color-mix(in srgb, currentColor 14%, transparent); }

  .by-area ul { list-style: none; margin: 0; padding: 0 var(--ks-inset, 0.5rem); display: flex; flex-wrap: wrap; gap: 0 1rem; }
  /* Each link a finger's height to hit, as the app's other targets are, not just its line of text. */
  .by-area a { display: inline-flex; align-items: center; min-height: 44px; font-size: var(--ks-text-sm); color: var(--ks-link); }
  .list-head {
    margin: 0.75rem 0 0.25rem;
    padding-inline: var(--ks-inset, 0.5rem);
    font-size: var(--ks-text-xs);
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    opacity: 0.7;
  }

  /* The h1 stays for document structure and the existing test, but the map is
     the page's real content so it should not take vertical space. */
  .visually-hidden {
    position: absolute;
    width: 1px; height: 1px;
    margin: -1px; padding: 0; border: 0;
    clip-path: inset(50%);
    overflow: hidden;
    white-space: nowrap;
  }
</style>
