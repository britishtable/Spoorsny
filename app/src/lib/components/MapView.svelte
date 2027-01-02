<script lang="ts">
  import { onMount, onDestroy, untrack } from 'svelte';
  import { base } from '$app/paths';
  import {
    addProtocol,
    removeProtocol,
    setWorkerUrl,
    Map as MapLibreMap,
    NavigationControl,
    type GeoJSONSource
  } from 'maplibre-gl';
  import { createTileProtocol, releaseRegion } from '$lib/map/tiles';
  import 'maplibre-gl/dist/maplibre-gl.css';
  import { FoldedCredit } from '$lib/map/credit';
  import { buildStyle, SHIPPED_BASEMAP, type Basemap } from '$lib/map/style';
  import { AREA_WASH_MAX_ZOOM } from '$lib/map/area-style';
  import { addOwnPlaces } from '$lib/map/own-places';
  import { addAreaLayers, oncePerTap, wireAreaEvents } from '$lib/map/area-layers';
  import { trailAnswers, type TapDecision } from '$lib/map/tap-pick';
  import { decideAt, HIKE_MARK_LAYERS } from '$lib/map/view/tap-gather';
  import type { FeatureCollection } from 'geojson';
  import { boundsOf } from '$lib/map/geojson';
  import { selection, setHovered, setSelected, clearSelection } from '$lib/map/selection';
  import { currentRegion, lookingAtRegion, regionForView, regionTapped, viewMayChangeRegion, type Region } from '$lib/map/region';
  import { BACKDROP_BOUNDS, REGION_FROM_ZOOM, noDetailHere, showThroughRegion } from '$lib/map/backdrop';
  import { CONE_IMAGE, CONE_TRAVEL_IMAGE, coneImage, POSITION_SOURCE, POSITION_LAYERS, positionFeatures } from '$lib/map/position-layer';
  import { facing } from '$lib/position/heading';
  import { onMissingImage } from '$lib/map/landmark-icons';
  import { livePosition } from '$lib/position/live';
  import LocateButton from './LocateButton.svelte';
  import TrackButton from './TrackButton.svelte';
  import RecordCheck from './RecordCheck.svelte';
  import { trackState, initTrack, stopTrack, clearTrack, waypoints, addWaypoint } from '$lib/track/recorder';
  import { webTrackSource } from '$lib/track/web-source';
  import { NATIVE } from '$lib/native/flag';
  import { markOnce } from '$lib/perf/marks';
  import type { Landmark } from '$lib/map/landmarks';
  import { EXPLORE_SOURCE, exploreFeatures, exploreLayer, quietLandmarks } from '$lib/map/explore-layer';
  import { placeRequest, placeFate } from '$lib/map/place-request';
  import { hikeSummaryHref } from '$lib/hike/summary-view';
  import { savedTracks, loadTracks } from '$lib/tracks/store';
  import { MY_TRACKS_SOURCE, addOwnLines, framing, tracksGeoJson } from '$lib/tracks/layer';
  import { PHOTO_PINS_SOURCE, photoPinLayers, photoPinsGeoJson } from '$lib/photos/layer';
  import { loadPhotos, photoRecords } from '$lib/photos/store';
  import { goto } from '$app/navigation';
  import { kindOfLine, lineKinds } from '$lib/library/store';
  import { trackRequest } from '$lib/tracks/request';
  import { hikeOnRecorder } from '$lib/hike/recording';
  import { resumeRecording } from '$lib/hike/session.svelte';
  import { olderTrack, readyToRecord, saveFromMap } from '$lib/hike/unsaved-track';
  import UnsavedTrack from './UnsavedTrack.svelte';
  import { visibleHikes } from '$lib/journal/store';
  import { defaultHikeVisibility } from '$lib/account/session';
  import { HIKE_ALL_SOURCE, HIKE_LINE_SOURCE, HIKE_POINT_SOURCE, dayLayers, overviewLayers } from '$lib/map/multi-day-layer';
  import { placeCamera } from '$lib/map/places';
  import GuideStrip from './GuideStrip.svelte';
  import EmergencySheet from './EmergencySheet.svelte';
  import { ageOf, bestSheetFix, emergencyOpen } from '$lib/map/emergency';
  import { guidance, guideStripHeight, hikeBarHeight, hikeStripBottom, hikeStripLeast, mapBarBottom, mapButtonsTop } from '$lib/map/guidance';
  import { batterySaver, trackStepM } from '$lib/map/power';
  import { setTrackStep } from '$lib/track/recorder';
  import { closeCard } from '$lib/map/info-card';
  import { regionPacks } from '$lib/map/region-packs';
  import { mapUnavailable, tileWatch } from '$lib/map/map-availability';
  import MapUnavailable from './MapUnavailable.svelte';
  import { hikeSession } from '$lib/hike/session.svelte';
  import { regionLimit } from '$lib/premium/region-limit';
  import { pausedWhy } from '$lib/premium/words';
  import { layerVisibility, applyVisibility } from '$lib/map/layer-groups';
  import { legNear } from '$lib/map/network';
  import type { RouteIndexEntry } from '$lib/data/types';
  import type { MapHost } from '$lib/map/view/host';
  import { addPinLayers } from '$lib/map/view/pin-layers';
  import { addGuideLayers, addTrackLayers, trackLine, waypointFeatures } from '$lib/map/view/trip-layers';
  import { areasOn } from '$lib/map/view/areas.svelte';
  import { locateOn } from '$lib/map/view/locate.svelte';
  import { guideOn } from '$lib/map/view/guide.svelte';
  import { routesOn } from '$lib/map/view/routes.svelte';
  import { baseMapOn } from '$lib/map/view/base-map.svelte';
  import { hikesOn } from '$lib/map/view/hikes.svelte';
  import { emergencyPlacesOn } from '$lib/map/view/emergency-places.svelte';
  import { regionDataOn } from '$lib/map/view/region-data.svelte';
  import { cardsOn, chosenLine, type Leg } from '$lib/map/view/cards';
  import { recording } from '$lib/map/view/recording.svelte';
  import { hikingLayersOn } from '$lib/map/view/hiking-layers';

  /** When the hike on the recorder began, once the hikes have been read. */
  let hikeBegan = $derived(Date.parse($visibleHikes.find((h) => h.id === $hikeOnRecorder)?.startedAt ?? '') || null);

  // The area props all default to inert: no washes drawn, nothing hovered,
  // no fit, callbacks that do nothing. Until the page passes them the map
  // looks and behaves exactly as it did before areas existed.
  let {
    entries,
    openingEntries,
    pathVocabulary = [],
    basemap = SHIPPED_BASEMAP,
    washes = [],
    enteredArea = null,
    hoveredArea = null,
    areaColors = {},
    areaNames = {},
    fitArea = null,
    washMaxZoom = AREA_WASH_MAX_ZOOM,
    onareahover = () => {},
    onareaclick = () => {},
    onzoom = () => {},
    onblankclick = () => {},
    trailIds = [],
    trailColors = {},
    faintIds = [],
    onviewarea = () => {},
    trailNames = {},
    liftedId = null,
    dotColor = null,
    places = null,
    quiet,
    hikes = [],
    mode = 'planning'
  }: {
    entries: RouteIndexEntry[];
    /** What the opening view frames, and what a fit to no area returns to.
     *  Defaults to `entries`; the page passes every in-region route, because at
     *  the opening level `entries` (the pins) is empty. */
    openingEntries?: RouteIndexEntry[];
    pathVocabulary?: string[];
    basemap?: Basemap;
    /** Area ids to draw as washes. */
    washes?: string[];
    /** The area gone into, drawn as a faint tint with a dashed outline. */
    enteredArea?: string | null;
    /** Raised from outside (an AreaList row); paints the same state the pointer does. */
    hoveredArea?: string | null;
    areaColors?: Record<string, string>;
    /** Each area's label, by id. Empty until the page has areas.json. */
    areaNames?: Record<string, string>;
    /** Fit this area's shape once per nonce; a null id returns to the opening view.
     *  `maxZoom` caps the fit, so a level's own washes arrive at full strength. */
    fitArea?: { id: string | null; nonce: number; maxZoom?: number } | null;
    /** The current level's wash threshold: the washes' zoom range and fade
     *  follow it (area-style's washMaxZoom). */
    washMaxZoom?: number;
    onareahover?: (id: string | null, point: { x: number; y: number } | null) => void;
    onareaclick?: (id: string) => void;
    onzoom?: (z: number) => void;
    /** A click on the map that hit no wash, pin, cluster or trail. */
    onblankclick?: () => void;
    /** The routes whose lines draw (area-map's trailRouteIds), each in its own area's colour. */
    trailIds?: string[];
    /** Each lined route's area colour, by route id. */
    trailColors?: Record<string, string>;
    /** With "All routes, faintly" on: the routes drawn faint, which are not in trailIds. */
    faintIds?: string[];
    /** The area under the map's centre changed (smallest first), or null over none. */
    onviewarea?: (areaId: string | null) => void;
    /** Each trail's name, by route id, for the lifted trail's label. */
    trailNames?: Record<string, string>;
    /** The trail drawn lifted, with its name: the page passes $selection.hoveredId. */
    liftedId?: string | null;
    /** Given, the pins draw as open dots ringed in this colour. */
    dotColor?: string | null;
    /** Given (Explore is on): these written-up places draw in a layer of their own, and the
     *  base map's other landmarks fade. */
    places?: Landmark[] | null;
    /** The purpose's way with the base map's landmarks: null leaves them be, else all but `keep`
     *  fade. Left out, they fade exactly while `places` is given (Explore). */
    quiet?: { keep: string[] } | null;
    /** The multi-day hikes listed (the purpose is on, none open): each drawn whole, named, tappable. */
    hikes?: { id: string; title: string }[];
    /** Hiking mode hides what the hike does not need and draws it done and to go (hiking-layers.ts). */
    mode?: 'planning' | 'hiking';
  } = $props();
  let quieting = $derived(quiet !== undefined ? quiet : places !== null ? { keep: [] } : null);

  let container: HTMLDivElement;
  let map: MapLibreMap | undefined;
  let loaded = $state(false);
  /**
   * The browser has taken the map's WebGL context away (a phone short of memory, a graphics driver
   * restarting). MapLibre then has no style, and every call that reads one throws; thrown in an
   * effect, that stops the whole page's updates, the menu and the emergency sheet with them. So
   * until the context and the style are back the parts below are told there is no map.
   */
  let lost = $state(false);

  // The parts that keep to themselves (map/view/): each gets the map and draws its own layers.
  const host: MapHost = { get map() { return lost ? undefined : map; }, get loaded() { return loaded; }, get region() { return shownRegion; } };
  const baseMap = baseMapOn(host);
  const data = regionDataOn(host);
  const rec = recording();
  /** A track from before the hike under way is to be saved or cleared before this hike's recording. */
  let unsaved = $state(false);
  const record = (): Promise<void> => rec.attempt(async () => {
    if ($hikeOnRecorder !== null) await resumeRecording();
    else if (await readyToRecord()) await rec.record();
    else unsaved = true;
  });

  // Each region's map is drawn on a sparse map of the whole country (map/backdrop.ts), and
  // the camera is free across it: held only to the box the backdrop is built for, so it
  // never sees where the data ends. The same box whichever region is shown.
  const COUNTRY: [[number, number], [number, number]] = [
    [BACKDROP_BOUNDS.west, BACKDROP_BOUNDS.south],
    [BACKDROP_BOUNDS.east, BACKDROP_BOUNDS.north]
  ];
  /**
   * Frames a region, but never from further out than where its own map begins: below that
   * a region is only an outline on the backdrop, and a region too large for a small screen
   * (the Winelands on a phone measured 8.66) would open on none of its own detail. Its
   * middle at the first zoom that shows it is the better opening.
   */
  function frameRegion(bounds: [[number, number], [number, number]]): void {
    if (!map) return;
    map.fitBounds(bounds, { padding: 48, animate: false });
    if (map.getZoom() < REGION_FROM_ZOOM) map.setZoom(REGION_FROM_ZOOM);
  }
  const regionFrame = (r: Region): [[number, number], [number, number]] => {
    const b = r.focus ?? r.bbox;
    return [[b.west, b.south], [b.east, b.north]];
  };

  // The region whose style the map is showing. Plain, not $state: the effect
  // that swaps styles compares against it and must not depend on its own write.
  let shownRegion: Region = $currentRegion;
  // Set when the map itself changed the region, by being moved into it: the camera is
  // already where the hiker put it, so that switch frames nothing.
  let keepCamera = false;

  // Close in on a place no region covers, the backdrop has run out: the map says so.
  let nothingFiner = $state(false);
  // The notices under the bar go below the guidance strip, which hangs lower by the status bar's height.
  let belowStrip = $derived($guideStripHeight > 0 ? `calc(${$guideStripHeight}px + env(safe-area-inset-top, 0px))` : '0px');
  function noteDetail(): void {
    if (!map) return;
    const c = map.getCenter();
    nothingFiner = noDetailHere({ lon: c.lng, lat: c.lat }, map.getZoom());
    onRegion = lookingAtRegion({ lon: c.lng, lat: c.lat }, map.getZoom(), shownRegion);
  }
  // Whether the view is on the current region's own map. The "needs signal" card is about
  // that map, so it shows only there: not over a track or a position somewhere else in the
  // country, where the country map is all there is to see anyway.
  let onRegion = $state(true);

  /**
   * Moving the map into another region brings that region up (regionForView has the rules).
   * Not while an area is entered or a route is open: a switch drops both, and neither should
   * be lost to a glance at the next valley.
   */
  function followView(): void {
    if (!map || !loaded) return;
    const may = viewMayChangeRegion({
      enteredArea: enteredArea !== null,
      routeOpen: $selection.selectedId !== null,
      guiding: !!$guidance,
      emergency: $emergencyOpen,
      // A region picked a moment ago and not yet framed: the camera is still on the old one,
      // and following it would pick the old one straight back.
      switching: $currentRegion.id !== shownRegion.id
    });
    if (!may) return;
    const c = map.getCenter();
    const next = regionForView({ lon: c.lng, lat: c.lat }, map.getZoom(), shownRegion);
    if (next.id === shownRegion.id) return;
    keepCamera = true;
    currentRegion.set(next);
  }

  // What held the region in place has let go (a route closed, an area left, guidance ended,
  // the emergency sheet shut): look again at once. Without this the map stayed on the bare
  // country view, over another region, until it was next moved.
  $effect(() => {
    void enteredArea;
    void $selection.selectedId;
    void $guidance;
    void $emergencyOpen;
    untrack(followView);
  });

  // In the app a region's map comes from the site unless it was downloaded: with no signal
  // and no download there is nothing to draw, and the hiker is told why (MapUnavailable).
  const watch = tileWatch();
  let mapReads = $state(watch.counts());
  let online = $state(globalThis.navigator?.onLine ?? true);
  const noteReads = () => {
    const now = watch.counts();
    if (now.tileErrors !== mapReads.tileErrors || now.tilesLoaded !== mapReads.tilesLoaded) mapReads = now;
  };
  const wentOnline = () => {
    // A source whose first read failed is never asked again, so a map that came up empty is
    // drawn afresh now there is signal.
    const wasEmpty = unavailable;
    online = true;
    watch.reset();
    noteReads();
    if (wasEmpty && map && !lost) {
      loaded = false;
      map.setStyle(buildStyle(basemap, base, shownRegion), { diff: false });
    }
  };
  const wentOffline = () => (online = false);
  let unavailable = $derived(
    mapUnavailable({ native: NATIVE, packStatus: $regionPacks[$currentRegion.id]?.status, online, ...mapReads })
  );

  // With the region's own map out of reach, the country map shows through its box. Run
  // again on every style, which starts with the floor on.
  $effect(() => {
    const through = unavailable;
    if (map && loaded) showThroughRegion(map, shownRegion, through);
  });

  onMount(() => {
    // maplibre-gl resolves its worker script relative to import.meta.url of
    // whichever bundle chunk it ends up in, which after a Vite build is a
    // hashed chunk URL, not the package's own dist/ directory — so the
    // worker (and its "./maplibre-gl-shared.mjs" relative import) 404 unless
    // both are copied into static/ and pointed at explicitly. Without this,
    // the map never fires its 'load' event and data-map-ready never flips.
    setWorkerUrl(`${base}/maplibre/maplibre-gl-worker.mjs`);

    // pmtiles:// URLs need their protocol registered before the style loads.
    const protocol = createTileProtocol();
    addProtocol('pmtiles', protocol.tile);

    map = new MapLibreMap({
      container,
      style: buildStyle(basemap, base, shownRegion),
      attributionControl: false, // added explicitly below so it is never dropped
      pixelRatio: $batterySaver ? 1 : (globalThis.devicePixelRatio || 1),
      maxBounds: COUNTRY,
      maxPitch: 75
    });

    // Test-only hook: WebGL pixels are not queryable from Playwright, and
    // maplibre-gl attaches the instance nowhere else reachable from the DOM,
    // so e2e specs that need to assert on real MapLibre state (feature-state
    // binding, rendered pin counts) read this property off the map container.
    // It is inert in production — nothing in the app reads it back.
    (container as HTMLDivElement & { __maplibreMap?: MapLibreMap }).__maplibreMap = map;

    // How long the page took to its map, for the recording log.
    map.once('load', () => void markOnce('map-style-loaded'));
    map.once('idle', () => void markOnce('map-first-idle'));

    if (NATIVE) {
      map.on('error', (e) => {
        watch.error(e as { sourceId?: string });
        noteReads();
      });
      map.on('data', (e) => {
        watch.data(e as { dataType?: string; sourceId?: string; tile?: unknown });
        noteReads();
      });
      window.addEventListener('online', wentOnline);
      window.addEventListener('offline', wentOffline);
    }
    // Landmark icons are drawn the first time the map asks for one (each style swap asks again).
    // A resolver, not a styleimagemissing listener: in MapLibre 6 a listener is too late for the
    // tile that asked, and that tile draws without its icons.
    map.setMissingStyleImageResolver((id) => { if (map) onMissingImage(map, id); });

    map.addControl(new FoldedCredit());
    // The compass shows once the map can tilt and turn (3D), and resets north.
    // No +/- on a touch screen (pinch does it), and the compass out of the toolbar's way.
    const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    map.addControl(new NavigationControl({ showZoom: !touch, showCompass: true, visualizePitch: true }), 'bottom-left');
    // No GeolocateControl: LocateButton below is the one locate button, on the
    // web and in the app, and it runs the GPS only once the hiker taps it.
    // Dragging the map hands the camera back to the hiker.
    map.on('dragstart', () => locate.letGo());
    map.on('rotate', () => (mapBearing = map!.getBearing()));

    // A region with a walking-area focus (Hex River) opens on it; Cape Town opens as the
    // area map frames it.
    const bounds = shownRegion.focus ? regionFrame(shownRegion) : openingBounds();
    if (bounds) frameRegion(bounds);

    // Runtime sources and layers live in the style, so a region switch's new
    // style drops them: they are added again on every style load, not once.
    // Back after a lost context, the style has them in it: only their feature states are gone.
    map.on('style.load', () => {
      lost = false;
      if (!map!.getSource('routes')) return addRuntimeLayers();
      loaded = true;
      routes.pinsReplaced();
    });

    let drawnBefore = false;
    map.on('webglcontextlost', () => {
      drawnBefore = loaded;
      lost = true;
      loaded = false;
    });
    map.on('webglcontextrestored', () => {
      // MapLibre is putting back the style it had, the app's own layers in it, and `lost` ends when
      // that has loaded. Lost before the first style was up, it has none to put back.
      if (!drawnBefore) map!.setStyle(buildStyle(basemap, base, shownRegion), { diff: false });
    });

    registerHandlers();
  });

  let areaEventsWired = false;

  function addRuntimeLayers(): void {
      if (!map) return;
      routes.putLinesBack();
      // The outlines OSM lacks, each over its twin from the tiles.
      addOwnPlaces(map, base);
      addPinLayers(map, entries, dotColor);

      addAreaLayers(map, {
        washes, enteredArea, areaColors, areaNames, washMaxZoom, trailColors, trailNames
      });
      void areas.loadAreas();
      // The area events need the area layers, and are layer-scoped, so they outlive a style
      // swap: wired once, on the first style load.
      if (!areaEventsWired) {
        areaEventsWired = true;
        wireAreaEvents(map, {
        onAreaMove: areas.pointAt,
        onAreaLeave: areas.dropPointerArea,
        onAreaClick: (id) => onareaclick(id),
        onTrailMove: (id) => {
          // Only a change reaches the store.
          if (id === pointerTrail) return;
          pointerTrail = id;
          setHovered(id);
        },
        onTrailLeave: () => {
          pointerTrail = null;
          setHovered(null);
        },
        onTrailClick: (id, at, under) => {
          // Where routes share a path, the one the network names for this ground is the
          // one picked, so the preview and the leg's card always speak of the same route.
          const legs = (data.network?.id === shownRegion.id ? data.network.data.features : []) as Leg[];
          const picked = under.find((x) => legNear(legs, x, at)) ?? id;
          setSelected(picked);
          cards.openLegCard(picked, at, under);
        },
        onBlankClick: () => onblankclick(),
        onZoom: (z) => onzoom(z),
        washMaxZoom: () => washMaxZoom,
        trailTakes: (e, layer) => trailAnswers(takerAt(e), layer),
        taken: (e) => takerAt(e).kind !== 'none'
      });
      }

      // Every multi-day hike listed, while the purpose is on: drawn whole over the route lines, under
      // the open hike's days. Empty otherwise.
      map.addSource(HIKE_ALL_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      for (const layer of overviewLayers()) map.addLayer(layer);

      // The multi-day hike open in the preview: its days, nights and waypoints, over the route
      // lines and under the hiker's own track, marks, guide line and dot. Empty until one is open.
      map.addSource(HIKE_LINE_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addSource(HIKE_POINT_SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      for (const layer of dayLayers()) map.addLayer(layer);

      // The hiker's own lines: their hikes, and the routes they mean to follow.
      addOwnLines(map, tracksGeoJson($savedTracks, kindOfLine, $chosenLine));
      // Photos on those hikes: each where it was taken.
      map.addSource(PHOTO_PINS_SOURCE, { type: 'geojson', data: photoPinsGeoJson($photoRecords, $visibleHikes, $savedTracks) });
      for (const layer of photoPinLayers()) map.addLayer(layer);

      addTrackLayers(map, $trackState.points, $waypoints);

      addGuideLayers(map, guide.guideLine() as never);

      // Explore's places, over every other landmark and under the hiker's dot.
      map.addSource(EXPLORE_SOURCE, { type: 'geojson', data: exploreFeatures(places ?? []) });
      map.addLayer(exploreLayer());

      // The hiker's dot, last so it sits above every pin.
      if (!map.hasImage(CONE_IMAGE)) map.addImage(CONE_IMAGE, coneImage(60, 0.35));
      if (!map.hasImage(CONE_TRAVEL_IMAGE)) map.addImage(CONE_TRAVEL_IMAGE, coneImage(30, 0.2));
      map.addSource(POSITION_SOURCE, { type: 'geojson', data: positionFeatures($livePosition.fix, $facing) });
      for (const layer of POSITION_LAYERS) map.addLayer(layer);

      // A new style starts with every layer visible and no terrain: both go on again.
      applyVisibility(map, $layerVisibility);
      quietLandmarks(map, quieting !== null, quieting?.keep);
      baseMap.styleLoaded();
      data.load(shownRegion.id);

      loaded = true;
      routes.pinsReplaced();
  }

  /**
   * What a tap means (tap-gather's decideAt: gathered, ranked, decided), reached once per tap however
   * many click handlers ask (oncePerTap), so each tap gets one answer: the map's own handler gives it,
   * but for a route on a trail line, whose own handler opens the leg, and a wash or region box, whose
   * handlers go in only where nothing else answers.
   */
  const takerAt = oncePerTap((p): TapDecision => (map ? decideAt(map, p, openDays.shown?.routeId ?? null, enteredArea === null) : { kind: 'none' }));

  // Explore's places, and the base map quieted under them, whenever they change; a new style
  // (a region switch) has them added again in addRuntimeLayers.
  $effect(() => {
    const list = places;
    const q = quieting;
    if (!map || !loaded) return;
    (map.getSource(EXPLORE_SOURCE) as GeoJSONSource | undefined)?.setData(exploreFeatures(list ?? []));
    quietLandmarks(map, q !== null, q?.keep);
  });

  // The hiker's own lines: read once from the device, redrawn whenever one is added, hidden, deleted or
  // chosen, or becomes a hike's.
  void loadTracks().catch(() => {});
  void loadPhotos().catch(() => {});
  $effect(() => {
    // What each line is can change without the lines, and is known only once this has told of it.
    void $lineKinds;
    const chosen = $chosenLine;
    const tracks = $savedTracks;
    const photos = $photoRecords;
    const hikes = $visibleHikes;
    if (!map || !loaded) return;
    (map.getSource(MY_TRACKS_SOURCE) as GeoJSONSource | undefined)?.setData(tracksGeoJson(tracks, kindOfLine, chosen));
    (map.getSource(PHOTO_PINS_SOURCE) as GeoJSONSource | undefined)?.setData(photoPinsGeoJson(photos, hikes, tracks));
  });

  // A line taken off the map (hidden, deleted, or all of them switched off in Layers) takes its card with it.
  $effect(() => {
    const id = $chosenLine;
    if (id && !($layerVisibility.myTracks && $lineKinds.has(id) && $savedTracks.some((t) => t.id === id && t.visible))) untrack(closeCard);
  });

  // "Show on map" on a hike's or a route's page: frame the track, in its own region's map. A track in another
  // region switches to it first, and this runs again once that map is up. A track in no
  // region is framed on the country map, no closer than the backdrop still reads. Several are framed
  // together, on the country map too when they are not all in one region.
  $effect(() => {
    const req = $trackRequest;
    if (!req || !map || !loaded) return;
    const ids = 'ids' in req ? req.ids : [req.id];
    const asked = $savedTracks.filter((x) => ids.includes(x.id));
    if (asked.length === 0) return;
    const frame = framing(asked);
    untrack(() => {
      if (!frame) { trackRequest.set(null); return; }
      const { region, bbox } = frame;
      if (region && region.id !== $currentRegion.id) { currentRegion.set(region); return; }
      if (region && region.id !== shownRegion.id) return;
      trackRequest.set(null);
      // Showing the track is the whole action: the next GPS fix must not take the map back.
      locate.letGo();
      map!.fitBounds([[bbox[0], bbox[1]], [bbox[2], bbox[3]]], { padding: 64, maxZoom: region ? 15 : 12, animate: false });
      if ('id' in req) cards.openTrackCard(asked[0]);
    });
  });

  // A place picked in the search: go there and open its card, as a tap on it would. It waits
  // for that region's landmarks, which load after its map does, so a pick in another region
  // lands once the switch has finished.
  $effect(() => {
    const req = $placeRequest;
    const list = data.landmarks;
    const fate = req ? placeFate(req, $currentRegion.id, list.id) : 'wait';
    if (fate === 'drop') { untrack(() => placeRequest.set(null)); return; }
    if (!req || !map || !loaded || fate !== 'go') return;
    untrack(() => {
      placeRequest.set(null);
      // Going to the place is the whole action: the next GPS fix must not take the map back.
      locate.letGo();
      const camera = req.park && placeCamera(req.park);
      if (!req.park || !camera) {
        map!.jumpTo({ center: [req.lon, req.lat], zoom: Math.max(map!.getZoom(), 15) });
        cards.showSearchPlace(req);
        return;
      }
      // A park is shown whole, so the map may zoom out to it.
      if ('bounds' in camera) map!.fitBounds(camera.bounds, { padding: 48, animate: false });
      else map!.jumpTo(camera);
      cards.showPlace(req.park, [req.lon, req.lat], [req.park]);
    });
  });

  // The best position there is: the live fix, else a breadcrumb point under two hours old,
  // labelled as such. An older point is never offered as where the hiker is.
  let sheet = $derived(bestSheetFix($livePosition.fix, lastTrackFix(), Date.now()));
  // Around where the hiker is, which need not be the region the map is showing.
  const wayOut = emergencyPlacesOn({
    get open() { return $emergencyOpen; },
    get fix() { return sheet?.fix ?? null; },
    get ready() { return data.trailNetwork; }
  });
  function lastTrackFix() {
    const p = $trackState.points.at(-1);
    return p ? { lon: p.lon, lat: p.lat, accuracy: p.accuracy, at: p.at } : null;
  }
  const locate = locateOn(host);
  // The battery saver's step for the breadcrumb; a running recording restarts with it.
  $effect(() => {
    void setTrackStep(trackStepM($batterySaver));
  });

  $effect(() => {
    const list = $waypoints;
    if (!map || !loaded) return;
    (map.getSource('waypoints') as GeoJSONSource | undefined)?.setData(waypointFeatures(list) as never);
  });

  /**
   * Marks the hiker's spot (a live fix, or a breadcrumb point under two hours old), or the
   * map's centre with neither, and says which, then opens it for a note.
   */
  export async function markSpot(): Promise<void> {
    const best = bestSheetFix($livePosition.fix, lastTrackFix(), Date.now());
    const c = map?.getCenter();
    const at = best ? { lon: best.fix.lon, lat: best.fix.lat } : c ? { lon: c.lng, lat: c.lat } : null;
    if (!at) return;
    const id = await addWaypoint({ ...at, at: Date.now() });
    const w = $waypoints.find((x) => x.id === id);
    const where = !best ? 'at the map centre: there was no position yet'
      : best.recorded ? `at your last recorded position, ${ageOf(Date.now() - best.fix.at)}` : null;
    if (w) cards.showWaypoint(w, where);
  }

  // Layer-scoped handlers belong to the map, not the style, so they survive a
  // style swap and are registered once.
  function registerHandlers(): void {
      if (!map) return;
      // Every tap's one answer: a card, "What's here?", or the card put away (cards.answerTap).
      map.on('click', (e) => cards.answerTap(takerAt(e), [e.lngLat.lng, e.lngLat.lat]));
      for (const id of ['hike-day-line', 'hike-all-line', 'photo-pins', ...HIKE_MARK_LAYERS]) {
        map.on('mouseenter', id, () => (map!.getCanvas().style.cursor = 'pointer'));
        map.on('mouseleave', id, () => (map!.getCanvas().style.cursor = ''));
      }
      // The area under the centre, for the panel's one-line offer of it.
      map.on('moveend', areas.reportViewArea);
      map.on('moveend', followView);
      map.on('moveend', noteDetail);
      // On the country view a region is its box, and a tap on the box goes to it. From
      // where a region's own map begins, the box is fading out and taps belong to the map.
      map.on('click', 'region-outline-fill', (e) => {
        if (!map) return;
        const region = regionTapped({ lon: e.lngLat.lng, lat: e.lngLat.lat }, map.getZoom(), $currentRegion, {
          enteredArea: enteredArea !== null,
          taken: takerAt(e).kind !== 'none'
        });
        if (!region) return;
        if (region.id === $currentRegion.id) frameRegion(regionFrame(region));
        else currentRegion.set(region);
      });

      map.on('mouseenter', 'pins', (e) => {
        map!.getCanvas().style.cursor = 'pointer';
        const id = e.features?.[0]?.properties?.id;
        if (id) setHovered(String(id));
      });
      map.on('mouseleave', 'pins', () => {
        map!.getCanvas().style.cursor = '';
        // Leaving a dot that sat on a trail: the next move over the trail
        // must hover it again, not be swallowed as "no change".
        pointerTrail = null;
        setHovered(null);
      });
  }

  // ---- The open multi-day hike --------------------------------------------------

  const openDays = hikesOn(host, () => hikes);
  hikingLayersOn(host, () => mode);

  // A region switch: the other region's selection means nothing here, the
  // camera frames the new region, and its archives replace the old ones.
  // Only the shown region's archives are read, so only they are held in memory.
  $effect(() => {
    const region = $currentRegion;
    if (!map || lost || region.id === shownRegion.id) return;
    const left = shownRegion;
    const stay = keepCamera;
    keepCamera = false;
    shownRegion = region;
    watch.reset();
    noteReads();
    clearSelection();
    closeCard();
    loaded = false;
    // The ground comes off before its source does: a frame drawn in between, with the old
    // style gone and its terrain still set, throws inside MapLibre (seen, in 3D, on every
    // region switch: "reading 'shaderPreludeCode'"). addRuntimeLayers puts it back.
    if (map.getTerrain()) map.setTerrain(null);
    if (stay) {
      // Only what differs is changed, so the country under the regions is never taken down
      // and nothing flashes. That takes off everything the map added for itself too (it is
      // not in the new style), without the 'style.load' that puts it back: put it back here.
      // If MapLibre could not apply the difference it has started the style afresh, which
      // does end in 'style.load'; the new style's layers are not there yet in that case.
      map.setStyle(buildStyle(basemap, base, region), { diff: true });
      // Untracked: this effect is about the region, not about anything the layers read.
      if (map.getLayer('region-floor') && !map.getSource('routes')) untrack(addRuntimeLayers);
    } else {
      map.setStyle(buildStyle(basemap, base, region), { diff: false });
      frameRegion(regionFrame(region));
    }
    // Where the view is, against the region now up (the card and the no-detail line).
    untrack(noteDetail);
    // The old style's sources are gone with setStyle; their archives can go too.
    releaseRegion(left.id);
  });

  // Where the bottom right buttons begin, as the map is resized (the sheet opening) and as they
  // come and go or speak: the toolbar keeps Layers above them.
  let buttons = $state<HTMLElement>();
  let wrapHeight = $state(0);
  const STOPPED = 'The map stopped drawing. If it does not come back, reload the page.';
  let buttonsHeight = $state(0);
  const COLUMN_BOTTOM = 36;
  onDestroy(() => mapButtonsTop.set(Infinity));

  // On a map too short for the whole column (a small phone, large text) Mark goes beside Locate, and if
  // that is not enough the note on the GPX file is left to a screen reader: the buttons stay clear of
  // the toolbar. Worked out from the column's height alone, which a change here changes in its turn.
  let room = $state<'all' | 'mark-beside' | 'no-note'>('all');
  /** From the toolbar down to where the column stands. */
  let most = $derived(wrapHeight - COLUMN_BOTTOM - $mapBarBottom);
  $effect(() => {
    void [buttonsHeight, $hikeBarHeight, room];
    const column = buttons;
    if (!column) return;
    // How tall it is with Locate under the record button is measured, never worked out from how it stands
    // now: then what is chosen below does not change what it was chosen by.
    column.removeAttribute('data-locate-beside');
    const stacked = column.offsetHeight;
    const top = column.offsetTop;
    if (NATIVE && wrapHeight > 0) {
      const space = (selector: string, gap: number) => {
        const h = column.querySelector<HTMLElement>(selector)?.offsetHeight ?? 0;
        return h > 0 ? h + gap : 0;
      };
      const mark = space('.mark', 8), note = space('.export-note', 6);
      const now = untrack(() => room);
      const whole = stacked + (now === 'all' ? 0 : mark) + (now === 'no-note' ? note : 0);
      room = whole <= most ? 'all' : whole - mark <= most || note === 0 ? 'mark-beside' : 'no-note';
      // In hiking mode the strip comes down from the top: where even its smallest and the column do not both
      // fit, Locate goes beside the record button. With something to say, Locate keeps its place.
      const says = (column.querySelector<HTMLElement>('.locate')?.offsetHeight ?? 0) > 48;
      column.toggleAttribute('data-locate-beside', $hikeStripLeast > 0 && !says && top - 8 < $hikeStripLeast);
    }
    // Where the column begins, once the map is laid out.
    mapButtonsTop.set(wrapHeight > 0 ? column.offsetTop : Infinity);
  });

  onDestroy(() => {
    // If WebGL2 never initialized (e.g. no GPU context, as under jsdom in unit
    // tests), maplibre-gl leaves `painter` unset and `remove()` throws instead
    // of no-op'ing. Swallow that so teardown of a never-painted map is silent.
    try {
      map?.remove();
    } catch {
      /* map never finished initializing; nothing to remove */
    }
    removeProtocol('pmtiles');
    locate.stop();
    globalThis.window?.removeEventListener('online', wentOnline);
    globalThis.window?.removeEventListener('offline', wentOffline);
  });

  // The breadcrumb track. The Android app resumes it at start-up (native/start.ts); the web
  // starts its recorder here, foreground only.
  if (!NATIVE) void initTrack(webTrackSource).catch(() => {});

  $effect(() => {
    const pts = $trackState.points;
    if (!map || !loaded) return;
    (map.getSource('track') as GeoJSONSource | undefined)?.setData(trackLine(pts));
  });

  /** Saves what was recorded as a hike, and opens that hike's page. */
  async function saveRecorded(choice: Parameters<typeof saveFromMap>[0]): Promise<void> {
    const { hikeId } = await saveFromMap(choice);
    // Saved, whether or not its page opens.
    await goto(hikeSummaryHref(base, hikeId)).catch((e) => console.warn('hike: page', e));
  }

  const guide = guideOn(host, data);
  const cards = cardsOn(host, {
    data, guide, openDays,
    routeTitle: (id) => (openingEntries?.find((e) => e.id === id) ?? entries.find((e) => e.id === id))?.title,
    select: setSelected,
    zoomTo: (at, dz) => map?.easeTo({ center: at, zoom: map.getZoom() + dz }),
    // A photo's pin opens it on its hike's page.
    openPhoto: (photoId) => {
      const hikeId = $photoRecords.find((p) => p.id === photoId)?.hikeId;
      if (hikeId) void goto(`${hikeSummaryHref(base, hikeId)}&photo=${encodeURIComponent(photoId)}`);
    }
  });
  let mapBearing = $state(0);

  const routes = routesOn(host, {
    get entries() { return entries; },
    get openingEntries() { return openingEntries; },
    get pathVocabulary() { return pathVocabulary; },
    get trailIds() { return trailIds; },
    get faintIds() { return faintIds; },
    get trailColors() { return trailColors; },
    get trailNames() { return trailNames; },
    get liftedId() { return liftedId; },
    get dotColor() { return dotColor; }
  });
  const areas = areasOn(host, {
    get washes() { return washes; },
    get washMaxZoom() { return washMaxZoom; },
    get enteredArea() { return enteredArea; },
    get hoveredArea() { return hoveredArea; },
    get areaColors() { return areaColors; },
    get areaNames() { return areaNames; },
    get fitArea() { return fitArea; },
    get onareahover() { return onareahover; },
    get onviewarea() { return onviewarea; },
    openingBounds
  });

  function openingBounds() {
    return boundsOf(openingEntries ?? entries);
  }

  // The trail under the pointer, so a mousemove along one line reaches the
  // selection store once, not on every pixel.
  let pointerTrail: string | null = null;

  /** Where the map is looking, or null before it is made. */
  export function centre(): [number, number] | null {
    if (!map) return null;
    const c = map.getCenter();
    return [c.lng, c.lat];
  }

  /**
   * An area's shape on screen, in map-container pixels and cut to the visible
   * map, or null when it is unknown or out of view. The page uses it to set a
   * card beside an area rather than over it.
   */
  export function areaBox(id: string): { left: number; top: number; right: number; bottom: number } | null {
    return areas.areaBox(id);
  }
</script>

<!-- data-map-ready flips only after the style loaded AND the pins layer was added,
     which is the one honest signal an outside test can assert on: WebGL pixels
     are not queryable from Playwright. -->
<div class="wrap" bind:clientHeight={wrapHeight}>
  <div class="map" class:lost bind:this={container} data-testid="map" data-map-ready={loaded}></div>
  {#if unavailable && onRegion}
    {@const paused = $regionPacks[$currentRegion.id]?.status === 'paused'}
    <MapUnavailable regionName={$currentRegion.label} {paused} why={paused && $hikeSession === null ? pausedWhy($regionLimit) : null} />
  {/if}
  {#if lost && $hikeStripBottom === 0}
    <p class="no-detail stopped" style:--below-strip={belowStrip} role="status">{STOPPED}</p>
  {:else if !lost && nothingFiner}<p class="no-detail" style:--below-strip={belowStrip} style:--hike-strip="{$hikeStripBottom}px" role="status">No detailed map here yet.</p>{/if}
  <GuideStrip fix={$livePosition.fix} {mapBearing} facing={$facing?.deg ?? null} info={guide.info} />
  {#if rec.check}
    <RecordCheck
      health={rec.check}
      onrecord={rec.startAnyway}
      oncancel={rec.cancel}
      onallow={() => void rec.allowNotifications()}
      onbattery={rec.openSettings}
      onrecheck={() => void rec.recheck()} />
  {/if}
  {#if unsaved}<UnsavedTrack underWay onready={() => { unsaved = false; void rec.attempt(rec.record); }} oncancel={() => (unsaved = false)} />{/if}
  <EmergencySheet fix={sheet?.fix ?? null} recorded={sheet?.recorded ?? false} places={wayOut.places} />
  <div class="locate-slot" style:--column-room="{most}px" class:beside={room !== 'all'} bind:this={buttons} bind:clientHeight={buttonsHeight}>
    <!-- Under hiking mode's strip there may be no room of its own: the strip makes room for what the buttons say. -->
    {#if lost && $hikeStripBottom > 0}<p class="stopped-note" role="status">{STOPPED}</p>{/if}
    <!-- Recording is the phone's: nobody carries a computer on a hike. -->
    {#if NATIVE}
      <button type="button" class="mark ks-control" aria-label="Mark this spot" title="Mark this spot" onclick={() => void markSpot()}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 21V4h10l-2 4 2 4H6" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" /></svg>
      </button>
      <TrackButton
        recording={$trackState.recording}
        points={$trackState.points}
        problem={$trackState.problem}
        hike={$hikeOnRecorder !== null}
        startedAt={hikeBegan}
        noteShown={room !== 'no-note'}
        older={$olderTrack}
        onstart={() => void record()}
        onstop={() => void stopTrack().catch((e) => console.warn('track: pause', e))}
        onexport={() => void rec.exportTrack().catch((e) => console.warn('track export failed', e))}
        onclear={() => void clearTrack()}
        defaultVisibility={$defaultHikeVisibility}
        onsave={saveRecorded} />
    {/if}
    <LocateButton
      on={$livePosition.on}
      following={locate.following}
      problem={$livePosition.problem}
      ontoggle={locate.toggleLocate} />
  </div>
</div>

<style>
  .wrap { position: relative; width: 100%; height: 100%; }
  .map { width: 100%; height: 100%; min-height: 20rem; }
  /* Nothing on a lost map can answer a tap, and MapLibre throws at one. */
  .map.lost { pointer-events: none; }
  /* Under the toolbar, and under the guidance strip or hiking mode's while it is up. Its right edge stops short of the
     column Layers and the map's own buttons stand in, wherever in it they are. It takes no taps. */
  .no-detail {
    position: absolute; left: 1rem; right: calc(10px + 48px + 8px); top: max(5.25rem + var(--below-strip), var(--hike-strip) + 8px); z-index: 1;
    box-sizing: border-box; width: fit-content; margin: 0 auto; padding: 0.35rem 0.8rem; border-radius: 16px; pointer-events: none; text-align: center;
    font-size: var(--ks-text-sm); line-height: 1.3;
    background: var(--ks-surface, #fafaf7); color: var(--ks-muted, #5d6862);
    box-shadow: var(--ks-shadow-control, 0 1px 4px rgb(0 0 0 / 0.2));
  }
  /* What to do about a stopped map is read whole, over a purpose's chip too. */
  .no-detail.stopped { z-index: 3; }
  /* Room to be in the middle of the map again. */
  @media (min-width: 40rem) { .no-detail { left: calc(10px + 48px + 8px); } }
  /* Above the compact attribution, where a thumb reaches on a phone. */
  .mark {
    width: 48px; height: 48px; border-radius: 50%; display: grid; place-items: center;
    color: #0f766e;
  }
  .locate-slot {
    position: absolute; right: 10px; bottom: 36px; z-index: 2;
    display: flex; flex-direction: column; align-items: flex-end; gap: 8px; max-width: calc(100% - 18px);
  }
  .stopped-note {
    margin: 0; max-width: 16rem; padding: 0.35rem 0.8rem; border-radius: var(--ks-radius-row); font-size: var(--ks-text-sm); line-height: 1.3;
    background: var(--ks-surface); color: var(--ks-ink); box-shadow: var(--ks-shadow-control);
  }
  .locate-slot:global([data-locate-beside]) > :global(.locate) { position: absolute; right: 0; bottom: 0; }
  .locate-slot:global([data-locate-beside]) :global(.track > .rec) { margin-right: 56px; }
  .locate-slot:global([data-locate-beside]) :global(.track > .problem) { padding-block: 0.25rem; }
  .locate-slot.beside .mark { position: absolute; right: 56px; bottom: 0; }

</style>
