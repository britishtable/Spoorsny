<script lang="ts">
  import { onMount, onDestroy, untrack } from 'svelte';
  import { base } from '$app/paths';
  import {
    addProtocol,
    removeProtocol,
    setWorkerUrl,
    Map as MapLibreMap,
    NavigationControl,
    AttributionControl,
    type GeoJSONSource
  } from 'maplibre-gl';
  import { createTileProtocol, releaseRegion } from '$lib/map/tiles';
  import 'maplibre-gl/dist/maplibre-gl.css';
  import {
    buildStyle, SHIPPED_BASEMAP, pathNameFilter, NAMED_PATH_LAYER, terrainSource, type Basemap
  } from '$lib/map/style';
  import {
    ROUTE_LINE_SOURCE, routeLineFilter, activeSegmentFilter, lineBounds,
    ARROW_IMAGE, arrowImage
  } from '$lib/map/route-lines';
  import { AREA_WASH_MAX_ZOOM, TRAIL_LAYERS, trailFilter, trailLabelFilter, areaTrailPaint, areaTrailLabelLayout } from '$lib/map/area-style';
  import { addAreaLayers, oncePerTap, type TapEvent, ownersAt, POINTER_OWNERS, tapTaker, wireAreaEvents } from '$lib/map/area-layers';
  import type { FeatureCollection, LineString, MultiLineString } from 'geojson';
  import { routesToGeoJSON, boundsOf } from '$lib/map/geojson';
  import { pinsPaint, uncertaintyBounds } from '$lib/map/pins';
  import { summariseGrade } from '$lib/data/grade';
  import { selection, setHovered, setSelected, clearSelection } from '$lib/map/selection';
  import { doneRouteIds } from '$lib/journal/store';
  import { currentRegion, lookingAtRegion, regionForView, regionTapped, viewMayChangeRegion, type Region } from '$lib/map/region';
  import { BACKDROP_BOUNDS, REGION_FROM_ZOOM, noDetailHere, showThroughRegion } from '$lib/map/backdrop';
  import { CONE_IMAGE, CONE_TRAVEL_IMAGE, coneImage, POSITION_SOURCE, POSITION_LAYERS, positionFeatures } from '$lib/map/position-layer';
  import { facing } from '$lib/position/heading';
  import { onMissingImage } from '$lib/map/landmark-icons';
  import { livePosition } from '$lib/position/live';
  import LocateButton from './LocateButton.svelte';
  import TrackButton from './TrackButton.svelte';
  import RecordCheck from './RecordCheck.svelte';
  import {
    trackState, initTrack, stopTrack, clearTrack, waypoints, addWaypoint, noteWaypoint, deleteWaypoint, type Waypoint
  } from '$lib/track/recorder';
  import { webTrackSource } from '$lib/track/web-source';
  import { NATIVE } from '$lib/native/flag';
  import { noteFor, type TrailNote } from '$lib/map/trail-notes';
  import { landmarkFor, landmarkPopup, type Landmark } from '$lib/map/landmarks';
  import { EXPLORE_LAYER, EXPLORE_SOURCE, exploreFeatures, exploreLayer, quietLandmarks } from '$lib/map/explore-layer';
  import { placeRequest, placeFate } from '$lib/map/place-request';
  import { followCoords, hops } from '$lib/tracks/follow';
  import { savedTracks, tracksLoaded, loadTracks, segmentCoords, setTrackVisible, trackLine as savedTrackLine, type SavedTrack } from '$lib/tracks/store';
  import { MY_TRACKS_SOURCE, myTrackLayers, trackOnMap, trackRegion, tracksGeoJson } from '$lib/tracks/layer';
  import { trackRequest } from '$lib/tracks/request';
  import { saveRecording } from '$lib/tracks/save-recording';
  import { drawnByDay, hikeDays, loadHikeDays, openHike } from '$lib/map/multi-day-state';
  import { HIKE_ALL_SOURCE, HIKE_LINE_SOURCE, HIKE_POINT_SOURCE, dayBounds, dayLayers, dayLineFeatures, hikeOverviewFeatures, hikePointFeatures, overviewLayers } from '$lib/map/multi-day-layer';
  import { climb, dayDistance, type DayCollection } from '$lib/data/multi-day';
  import { featureInfo } from '$lib/map/feature-info';
  import InfoCard from './InfoCard.svelte';
  import GuideStrip from './GuideStrip.svelte';
  import EmergencySheet from './EmergencySheet.svelte';
  import { ageOf, bestSheetFix, emergencyOpen } from '$lib/map/emergency';
  import { guidance, lineEnd, lineStart } from '$lib/map/guidance';
  import { dayProgress, paceFactor } from '$lib/map/trip-progress';
  import { AIM_AHEAD_M, aimPoint, pointGuide, routeToTarget, trailNet, type TrailNet, type TrailRoute } from '$lib/map/trail-route';
  import { haversineM } from '$lib/map/snap';
  import { batterySaver, trackStepM } from '$lib/map/power';
  import { setTrackStep } from '$lib/track/recorder';
  import { sunset, hhmm } from '$lib/map/sun';
  import type { RouteStatus } from '$lib/position/route-status';
  import { profilePoints, type Point3 } from '$lib/map/profile';
  import { showCard, closeCard, infoCard, type Card } from '$lib/map/info-card';
  import { imagery, imagerySource, imageryBefore, imageryLayer, HIDDEN_UNDER_IMAGERY } from '$lib/map/imagery';
  import { packs } from '$lib/map/packs';
  import { POI_KINDS } from '$lib/map/style';
  import { regionPacks } from '$lib/map/region-packs';
  import { mapUnavailable, tileWatch } from '$lib/map/map-availability';
  import MapUnavailable from './MapUnavailable.svelte';
  import { layerVisibility, applyVisibility } from '$lib/map/layer-groups';
  import { detail, applyDetail, minzoomsOf } from '$lib/map/detail';
  import { terrain3d, TERRAIN_EXAGGERATION, TERRAIN_PITCH } from '$lib/map/terrain';
  import {
    networkSummary, alsoOn, legNear, tripLabelPoints, tripSummary
  } from '$lib/map/network';
  import type { RouteIndexEntry } from '$lib/data/types';
  import type { MapHost } from '$lib/map/view/host';
  import { addPinLayers } from '$lib/map/view/pin-layers';
  import { addGuideLayers, addTrackLayers, trackLine, waypointFeatures } from '$lib/map/view/trip-layers';
  import { areasOn } from '$lib/map/view/areas.svelte';
  import { locateOn } from '$lib/map/view/locate.svelte';
  import { recording } from '$lib/map/view/recording.svelte';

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
    hikes = []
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
  } = $props();
  let quieting = $derived(quiet !== undefined ? quiet : places !== null ? { keep: [] } : null);

  let container: HTMLDivElement;
  let map: MapLibreMap | undefined;
  let loaded = $state(false);

  // The parts that keep to themselves (map/view/): each gets the map and draws its own layers.
  const host: MapHost = { get map() { return map; }, get loaded() { return loaded; } };
  const rec = recording();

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
    if (wasEmpty && map) {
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

    map.addControl(new AttributionControl({ compact: true }));
    // MapLibre opens a compact attribution expanded; on a phone that is a two-line bar over
    // the map and the locate button. Folded to its (i), it opens on a tap.
    map.once('load', () =>
      container.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show')
    );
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
    map.on('style.load', addRuntimeLayers);

    registerHandlers();
  });

  let areaEventsWired = false;

  function addRuntimeLayers(): void {
      if (!map) return;
      // A style swapped in by a region switch starts with an empty line source.
      if (routeLines) {
        (map.getSource(ROUTE_LINE_SOURCE) as GeoJSONSource | undefined)?.setData(routeLines);
        if (!map.hasImage(ARROW_IMAGE)) map.addImage(ARROW_IMAGE, arrowImage());
      }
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
          const legs = (network?.id === shownRegion.id ? network.data.features : []) as Leg[];
          const picked = under.find((x) => legNear(legs, x, at)) ?? id;
          setSelected(picked);
          openLegCard(picked, at, under);
        },
        onBlankClick: () => onblankclick(),
        onZoom: (z) => onzoom(z),
        washMaxZoom: () => washMaxZoom,
        yields: (e) => takerAt(e) !== null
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

      // Saved tracks (My tracks), under the track being recorded.
      map.addSource(MY_TRACKS_SOURCE, { type: 'geojson', data: tracksGeoJson($savedTracks) });
      for (const layer of myTrackLayers()) map.addLayer(layer);

      addTrackLayers(map, $trackState.points, $waypoints);

      addGuideLayers(map, guideLine() as never);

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
      // The style's own starting zooms, before "Show details" moves any of them.
      detailBase = minzoomsOf(map);
      applyDetail(map, detailBase, $detail);
      imageryShown = null;
      showImagery();
      if ($terrain3d) showTerrain();
      void loadNetwork(shownRegion.id);
      void loadTrailNotes(shownRegion.id);
      void loadTrip(shownRegion.id);
      void loadLandmarks(shownRegion.id);
      void loadExits(shownRegion.id);

      loaded = true;
      dataVersion = ++dataVersionCounter;
  }

  let detailBase: Record<string, number> = {};
  $effect(() => {
    const d = $detail;
    if (map && loaded) applyDetail(map, detailBase, d);
  });

  $effect(() => {
    const vis = $layerVisibility;
    if (map && loaded) {
      applyVisibility(map, vis);
      imageryShown = null;
      showImagery();
    }
  });

  // Satellite under the lines and labels, when chosen. Offline imagery only once its pack is
  // on the phone; until then the drawn map shows.
  let imageryShown: string | null = null;
  function showImagery(): void {
    if (!map) return;
    const kind = $imagery === 'sat-offline' && $packs[shownRegion.id]?.state !== 'ready' ? 'map' : $imagery;
    const key = `${kind}:${shownRegion.id}`;
    if (key === imageryShown) return;
    imageryShown = key;
    if (map.getLayer('imagery')) map.removeLayer('imagery');
    if (map.getSource('imagery')) map.removeSource('imagery');
    const src = imagerySource(kind, base, shownRegion);
    if (src) {
      map.addSource('imagery', src);
      // Over the backdrop's fills, the floor and the sea; under every drawn line and label.
      map.addLayer(imageryLayer(), imageryBefore(map.getStyle().layers));
    }
    for (const id of HIDDEN_UNDER_IMAGERY) {
      if (!map.getLayer(id)) continue;
      const hiddenByToggle = id === 'hillshade' && !$layerVisibility.hillshade;
      map.setLayoutProperty(id, 'visibility', src || hiddenByToggle ? 'none' : 'visible');
    }
  }

  $effect(() => {
    void $imagery;
    void $packs;
    if (map && loaded) showImagery();
  });

  // 3D: the terrain under the map and the camera tilted to see it; flat again off.
  // Acts on a change only: a style load re-attaches terrain in addRuntimeLayers
  // and must not also move the camera. Plain, not $state, for the same reason
  // as shownRegion.
  let terrainShown = false;
  $effect(() => {
    const on = $terrain3d;
    if (!map || !loaded || on === terrainShown) return;
    terrainShown = on;
    if (on) {
      showTerrain();
      map.easeTo({ pitch: TERRAIN_PITCH, duration: 600 });
    } else {
      map.setTerrain(null);
      // Removed, not just detached: a declared source keeps its archive in memory.
      if (map.getSource('terrain')) map.removeSource('terrain');
      map.easeTo({ pitch: 0, bearing: 0, duration: 600 });
    }
  });

  function showTerrain(): void {
    if (!map) return;
    if (!map.getSource('terrain')) map.addSource('terrain', terrainSource(base, shownRegion));
    map.setTerrain({ source: 'terrain', exaggeration: TERRAIN_EXAGGERATION });
  }

  // The current region's whole network, so a tapped line is measured end to end.
  let network: { id: string; data: { features: never[] } } | null = null;

  type Leg = { properties: Record<string, unknown> | null; geometry: { type: string; coordinates: number[][] } };
  /**
   * A tap on a drawn route that is in the region's network also says, for the leg tapped:
   * what it is, how long, how it was placed, where it goes and what shares it. The route
   * itself is selected by the same tap, as any route's is; the card adds what a preview
   * cannot say about this one leg. A guide route with no leg in the network gets no card.
   */
  function openLegCard(routeId: string, at: [number, number], under: string[]) {
    if (!map || waypointAt(map.project(at)) || landmarkAt(map.project(at))) return;
    const legs = (network?.id === shownRegion.id ? network.data.features : []) as Leg[];
    const f = legNear(legs, routeId, at);
    if (!f) return;
    const s = networkSummary(f as never);
    const lines: NonNullable<Card['lines']> = [];
    if (s.difficulty) lines.push({ text: s.difficulty });
    lines.push({ text: s.basis, tone: 'muted' });
    if (s.note) lines.push({ text: s.note });
    // Named routes often share a path: say which others this stretch is part of.
    const here = under.map((id) => legNear(legs, id, at)).map((x) => String(x?.properties?.name ?? ''));
    const others = alsoOn(here.filter(Boolean), s.title);
    if (others.length) lines.push({ text: `Also part of: ${others.join(', ')}` });
    const geom = f.geometry;
    const [a, b] = [lineStart(geom), lineEnd(geom)];
    const props = (f.properties ?? {}) as Record<string, string>;
    const coords = geom.type === 'LineString' ? (geom.coordinates as Point3[]) : [];
    const note = trailNotes.id === shownRegion.id ? noteFor(trailNotes.list, props) : null;
    const noteSources = (note?.sources ?? []).map((x) => ({ ...x, host: new URL(x.url).hostname.replace(/^www\./, '') }));
    open({
      title: s.title, sub: s.climb ? `${s.distance} · ${s.climb}` : s.distance, lines, at,
      profile: coords.length > 1 && coords.every((c) => c.length > 2) ? { points: profilePoints(coords) } : undefined,
      text: note?.text ?? null,
      sources: noteSources.length || s.links.length ? [...noteSources, ...s.links] : undefined,
      link: { href: `${base}/route/${routeId}`, label: 'Open route' },
      actions: [
        ...(b ? [{ label: `To ${props.to ?? 'the end'}`, tone: 'primary' as const, run: () => navigateTo(props.to ?? s.title, b[0], b[1]) }] : []),
        ...(a ? [{ label: `To ${props.from ?? 'the start'}`, run: () => navigateTo(props.from ?? s.title, a[0], a[1]) }] : [])
      ]
    });
  }
  // The same network made ready to route on, for Navigate here.
  let trailNetwork = $state.raw<{ id: string; net: TrailNet } | null>(null);
  async function loadNetwork(id: string): Promise<void> {
    try {
      if (network?.id !== id) {
        const res = await fetch(`${base}/data/network-${id}.geojson`);
        if (!res.ok) return;
        network = { id, data: await res.json() };
        trailNetwork = { id, net: trailNet(network.data as never) };
      }
    } catch {
      /* without it a tapped leg is measured as the piece under the finger, and Navigate here goes straight */
    }
  }

  // The trip's days plus a label point each (name, distance, climb).
  async function loadTrip(id: string): Promise<void> {
    try {
      const res = await fetch(`${base}/data/trip-${id}.geojson`);
      if (!res.ok || !map || shownRegion.id !== id) return;
      tripData = await res.json();
      (map.getSource('trip') as GeoJSONSource | undefined)?.setData(tripLabelPoints(tripData as never) as never);
    } catch {
      /* the day lines still draw from the style's own URL; only their labels are missing */
    }
  }

  // Sourced notes on the region's named OSM routes, from trail-notes-<region>.json (once per region).
  let trailNotes = $state.raw<{ id: string; list: TrailNote[] }>({ id: '', list: [] });
  async function loadTrailNotes(id: string): Promise<void> {
    if (trailNotes.id === id) return;
    try {
      const res = await fetch(`${base}/data/trail-notes-${id}.json`);
      trailNotes = { id, list: res.ok ? (await res.json()).trails : [] };
    } catch {
      /* the cards still show their facts; only the notes are missing */
    }
  }

  // What each landmark is, from landmarks-<region>.json (sourced text, loaded once per region).
  let landmarks = $state.raw<{ id: string; list: Landmark[] }>({ id: '', list: [] });
  async function loadLandmarks(id: string): Promise<void> {
    try {
      if (landmarks.id !== id) {
        const res = await fetch(`${base}/data/landmarks-${id}.json`);
        landmarks = { id, list: res.ok ? (await res.json()).landmarks : [] };
      }
      if (!map || shownRegion.id !== id) return;
      (map.getSource('landmarks') as GeoJSONSource | undefined)?.setData({
        type: 'FeatureCollection',
        features: landmarks.list.map((l) => ({
          type: 'Feature', properties: { name: l.name, kind: l.kind },
          geometry: { type: 'Point', coordinates: [l.lon, l.lat] }
        }))
      });
    } catch {
      landmarks = { id, list: [] };
    }
  }

  /**
   * The base map's landmarks, drawn by the base style under every pin, and Explore's places, drawn over
   * every route layer: two places in the tap order (area-layers' TAP_ORDER), so a pin over a peak's
   * label answers for itself and an Explore place over a pin answers for itself.
   */
  const BASE_LANDMARK_LAYERS = [
    'peaks-dot-small', 'peaks-dot', 'peaks-headline', 'peaks-major', 'peaks-minor', 'landmark-places',
    ...POI_KINDS.flatMap(([k]) => [`pois-${k}`, `pois-${k}-dot`])
  ];
  const LANDMARK_LAYERS = [EXPLORE_LAYER, ...BASE_LANDMARK_LAYERS];

  /** A marked spot under a tap: it answers before any line it sits on. */
  function waypointAt(p: { x: number; y: number }) {
    if (!map?.getLayer('waypoints-dot')) return null;
    const f = map.queryRenderedFeatures([[p.x - 12, p.y - 12], [p.x + 12, p.y + 12]], { layers: ['waypoints-dot'] })[0];
    return f ? ($waypoints.find((x) => x.id === Number(f.properties?.id)) ?? null) : null;
  }

  /**
   * The landmark under a tap, if any: a 10 px box, because labels and dots are small targets. `kind`
   * asks for an Explore place or a base-map landmark only; without it, either, the Explore place first.
   */
  function landmarkAt(p: { x: number; y: number }, kind?: 'explore-place' | 'landmark') {
    if (!map) return null;
    const wanted = kind === 'explore-place' ? [EXPLORE_LAYER] : kind === 'landmark' ? BASE_LANDMARK_LAYERS : LANDMARK_LAYERS;
    const layers = wanted.filter((id) => map!.getLayer(id));
    if (!layers.length) return null;
    return map.queryRenderedFeatures([[p.x - 10, p.y - 10], [p.x + 10, p.y + 10]], { layers })[0] ?? null;
  }

  /**
   * Who answers a tap (area-layers' tapTaker): what is drawn under the finger itself, or a marked spot
   * or landmark near it where nothing is. Every click handler asks this and answers only for itself, so a
   * tap gets one answer: none yields to a thing beside the finger whose own click never fires. Decided
   * once per tap (oncePerTap), however many handlers ask.
   */
  const takerAt = oncePerTap(decideTaker);
  function decideTaker(p: { x: number; y: number }): string | null {
    if (!map) return null;
    const at = (layers: string[]) => {
      const drawn = layers.filter((id) => map!.getLayer(id));
      return drawn.length > 0 && map!.queryRenderedFeatures([p.x, p.y], { layers: drawn }).length > 0;
    };
    const under = [
      ...ownersAt(map, p),
      ...(at(['waypoints-dot']) ? ['trip-waypoint'] : []),
      ...(at([EXPLORE_LAYER]) ? ['explore-place'] : []),
      ...(at(BASE_LANDMARK_LAYERS) ? ['landmark'] : [])
    ];
    const near = [
      ...(waypointAt(p) ? ['trip-waypoint'] : []),
      ...(landmarkAt(p, 'explore-place') ? ['explore-place'] : []),
      ...(landmarkAt(p, 'landmark') ? ['landmark'] : [])
    ];
    return tapTaker(under, near);
  }

  /** A trip's marked spot or a landmark took the tap: the general click handler answers it. */
  const nearTook = (e: TapEvent) => {
    const t = takerAt(e);
    return t === 'trip-waypoint' || t === 'explore-place' || t === 'landmark';
  };

  /** The card's line for a place with no write-up: said, so an empty card is not read as a fault. */
  const NOTHING_PUBLISHED = { text: 'Nothing published about this place was found when the map was made.', tone: 'muted' } as const;

  function showLandmark(f: NonNullable<ReturnType<typeof landmarkAt>>): void {
    const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates;
    const props = f.properties ?? {};
    const kind = props.kind ?? (f.layer.id.startsWith('peaks') ? 'peak' : null);
    const entry = landmarks.id === shownRegion.id ? landmarkFor(landmarks.list, { name: props.name, lon, lat, kind }) : null;
    const pop = landmarkPopup(entry, { name: props.name, ele: props.ele, kind, subtype: props.subtype });
    open({
      title: pop.title, sub: pop.sub, text: pop.text,
      lines: pop.text ? [] : [NOTHING_PUBLISHED],
      sources: pop.sources, at: [lon, lat],
      actions: [{ label: 'Navigate here', tone: 'primary', run: () => navigateTo(pop.title, lon, lat) }]
    });
  }

  // Explore's places, and the base map quieted under them, whenever they change; a new style
  // (a region switch) has them added again in addRuntimeLayers.
  $effect(() => {
    const list = places;
    const q = quieting;
    if (!map || !loaded) return;
    (map.getSource(EXPLORE_SOURCE) as GeoJSONSource | undefined)?.setData(exploreFeatures(list ?? []));
    quietLandmarks(map, q !== null, q?.keep);
  });

  // My tracks: read once from the device, redrawn whenever one is added, hidden or deleted.
  void loadTracks().catch(() => {});
  $effect(() => {
    const tracks = $savedTracks;
    if (!map || !loaded) return;
    (map.getSource(MY_TRACKS_SOURCE) as GeoJSONSource | undefined)?.setData(tracksGeoJson(tracks));
  });

  // Where the hiker is along a track being followed forwards, for its profile's marker.
  const alongTrack = (t: SavedTrack): number | null =>
    $guidance?.kind === 'track' && $guidance.id === t.id && !$guidance.reverse && dayStatus && 'alongM' in dayStatus ? dayStatus.alongM : null;

  /** A saved track's card: what it is, its height profile, and what can be done with it. */
  function openTrackCard(t: SavedTrack, at?: [number, number]): void {
    const coords = t.segments.flatMap(segmentCoords);
    open({
      title: t.name, sub: savedTrackLine(t), at,
      profile: t.ascentM !== null ? { points: profilePoints(coords), markerM: alongTrack(t) } : undefined,
      link: { href: `${base}/tracks?id=${t.id}`, label: 'Details' },
      actions: [
        { label: 'Follow this track', tone: 'primary', run: () => followTrack(t) },
        { label: 'Hide', run: () => { closeCard(); void setTrackVisible(t.id, false); } }
      ]
    });
  }

  // "Show on map" in My tracks: frame the track, in its own region's map. A track in another
  // region switches to it first, and this runs again once that map is up. A track in no
  // region is framed on the country map, no closer than the backdrop still reads.
  $effect(() => {
    const req = $trackRequest;
    const t = req ? $savedTracks.find((x) => x.id === req.id) : null;
    if (!req || !t || !map || !loaded) return;
    const region = trackRegion(t);
    untrack(() => {
      if (!region && !trackOnMap(t)) { trackRequest.set(null); return; }
      if (region && region.id !== $currentRegion.id) { currentRegion.set(region); return; }
      if (region && region.id !== shownRegion.id) return;
      trackRequest.set(null);
      // Showing the track is the whole action: the next GPS fix must not take the map back.
      locate.letGo();
      map!.fitBounds([[t.bbox[0], t.bbox[1]], [t.bbox[2], t.bbox[3]]], { padding: 64, maxZoom: region ? 15 : 12, animate: false });
      openTrackCard(t);
    });
  });

  // A place picked in the search: go there and open its card, as a tap on it would. It waits
  // for that region's landmarks, which load after its map does, so a pick in another region
  // lands once the switch has finished.
  $effect(() => {
    const req = $placeRequest;
    const list = landmarks;
    const fate = req ? placeFate(req, $currentRegion.id, list.id) : 'wait';
    if (fate === 'drop') { untrack(() => placeRequest.set(null)); return; }
    if (!req || !map || !loaded || fate !== 'go') return;
    untrack(() => {
      placeRequest.set(null);
      // Going to the place is the whole action: the next GPS fix must not take the map back.
      locate.letGo();
      map!.jumpTo({ center: [req.lon, req.lat], zoom: Math.max(map!.getZoom(), 15) });
      const pop = landmarkPopup(landmarkFor(list.list, req), { name: req.name, kind: req.kind, ele: req.ele });
      open({
        title: pop.title, sub: pop.sub, text: pop.text, lines: pop.text ? [] : [NOTHING_PUBLISHED], sources: pop.sources, at: [req.lon, req.lat],
        actions: [{ label: 'Navigate here', tone: 'primary', run: () => navigateTo(pop.title, req.lon, req.lat) }]
      });
    });
  });

  function showInfo(info: { title: string; lines: string[] }, at: { lng: number; lat: number }): void {
    open({ title: info.title, lines: info.lines.map((text) => ({ text })), at: [at.lng, at.lat] });
  }

  // The trip as loaded, so a tapped day's whole line (not its tile piece) gives its end.
  // State, so a day being followed picks its line up again once the trip loads after a
  // region switch or a restart.
  let tripData = $state.raw<{ features: { properties: Record<string, unknown>; geometry: { coordinates: number[][] } }[] } | null>(null);
  function tripDayEnd(id: string): number[] | null {
    const f = tripData?.features.find((x) => x.properties?.id === id && x.geometry.coordinates.length > 1);
    return f ? f.geometry.coordinates[f.geometry.coordinates.length - 1] : null;
  }

  // Ways out and extra shelters for the emergency sheet, per region.
  let exits = $state.raw<{ id: string; exits: { name: string; lon: number; lat: number; note?: string }[]; shelters: { name: string; lon: number; lat: number }[] }>(
    { id: '', exits: [], shelters: [] });
  async function loadExits(id: string): Promise<void> {
    try {
      const res = await fetch(`${base}/data/exits-${id}.json`);
      if (res.ok) exits = { id, ...(await res.json()) };
    } catch {
      /* the sheet still shows position and rescue numbers */
    }
  }
  let shelterList = $derived([
    ...landmarksForSheet(),
    ...(exits.id === $currentRegion.id ? exits.shelters : [])
  ]);
  function landmarksForSheet() {
    return landmarks.list.filter((l) => l.kind === 'hut').map((l) => ({ name: l.name, lon: l.lon, lat: l.lat }));
  }
  // The best position there is: the live fix, else a breadcrumb point under two hours old,
  // labelled as such. An older point is never offered as where the hiker is.
  let sheet = $derived(bestSheetFix($livePosition.fix, lastTrackFix(), Date.now()));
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

  function showWaypoint(w: Waypoint, where: string | null = null): void {
    const t = new Date(w.at);
    const when = `${t.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
    open({
      title: w.note || 'Marked spot', sub: `Marked ${when}`, at: [w.lon, w.lat],
      lines: where ? [{ text: `Marked ${where}.`, tone: 'muted' }] : undefined,
      edit: { value: w.note, placeholder: 'Add a note: water, cairns, a good bivvy…', save: (v) => { void noteWaypoint(w.id, v.trim()); closeCard(); } },
      actions: [
        { label: 'Navigate here', tone: 'primary', run: () => navigateTo(w.note || 'Marked spot', w.lon, w.lat) },
        { label: 'Delete', tone: 'danger', run: () => { void deleteWaypoint(w.id); closeCard(); } }
      ]
    });
  }

  /**
   * Marks the hiker's spot (a live fix, or a breadcrumb point under two hours old), or the
   * map's centre with neither, and says which, then opens it for a note.
   */
  async function markSpot(): Promise<void> {
    const best = bestSheetFix($livePosition.fix, lastTrackFix(), Date.now());
    const c = map?.getCenter();
    const at = best ? { lon: best.fix.lon, lat: best.fix.lat } : c ? { lon: c.lng, lat: c.lat } : null;
    if (!at) return;
    const id = await addWaypoint({ ...at, at: Date.now() });
    const w = $waypoints.find((x) => x.id === id);
    const where = !best ? 'at the map centre: there was no position yet'
      : best.recorded ? `at your last recorded position, ${ageOf(Date.now() - best.fix.at)}` : null;
    if (w) showWaypoint(w, where);
  }

  /** Follows a saved track, from its start or backwards from its end, as a trip day is followed. */
  function followTrack(t: SavedTrack, reverse = false): void {
    dayStatus = null;
    dayPrev = null;
    dayStatusFix = null;
    guidance.set({ kind: 'track', id: t.id, label: t.name, reverse });
    closeCard();
  }
  let followedTrack = $derived.by(() => {
    const g = $guidance;
    return g?.kind === 'track' ? ($savedTracks.find((x) => x.id === g.id) ?? null) : null;
  });
  // A followed track that has been deleted is no longer followed. Only once the device has been
  // read: before that every track is absent.
  $effect(() => {
    if ($guidance?.kind === 'track' && $tracksLoaded && !followedTrack) untrack(() => guidance.set(null));
  });
  // The line being followed, whichever kind: a trip day's, or a saved track's.
  let followedLine = $derived.by((): Point3[] | null => {
    const g = $guidance;
    if (g?.kind === 'day') {
      const f = tripData?.features.find((x) => x.properties?.id === g.id && x.geometry.coordinates.length > 1);
      return f ? (f.geometry.coordinates as Point3[]) : null;
    }
    if (g?.kind === 'track') return followedTrack ? followCoords(followedTrack, g.reverse) : null;
    return null;
  });

  /** Follows a trip day: on or off its line, distance, climb and time left. */
  function followDay(id: string, label: string): void {
    dayStatus = null;
    dayPrev = null;
    dayStatusFix = null;
    guidance.set({ kind: 'day', id, label });
    closeCard();
  }

  // The last progress status, so off-route hysteresis and direction carry from fix to fix.
  // Advanced once per fix: other things re-running the progress maths (the pace, as the track
  // grows) must not feed a fix's status back in as its own previous one.
  let dayStatus: RouteStatus | null = null;
  let dayStatusFix: object | null = null;
  let dayPrev: RouteStatus | null = null;
  let dayInfo = $derived.by(() => {
    const g = $guidance;
    const fix = $livePosition.fix;
    const coords = followedLine;
    if (!g || !fix || !coords) return null;
    const now = Date.now();
    if (fix !== dayStatusFix) {
      dayPrev = dayStatus;
      dayStatusFix = fix;
    }
    const p = dayProgress({ coords, fix, prev: dayPrev, now, pace: paceFactor($trackState.points, now) });
    if (!p) return null;
    dayStatus = p.status;
    const sun = sunset(new Date(now), fix.lat, fix.lon);
    const late = sun && p.etaS > 0 && now + p.etaS * 1000 > sun.getTime();
    const detail = !sun || !p.detail ? p.detail
      : late ? `${p.detail} · after sunset (${hhmm(sun)})` : `${p.detail} · sunset ${hhmm(sun)}`;
    const st = p.status.kind === 'rough' ? p.status.prevGood : p.status;
    const along = st && (st.kind === 'on' || st.kind === 'off') ? st.alongM : null;
    return { headline: p.headline, detail, aim: aimPoint(coords, fix, AIM_AHEAD_M, along) };
  });

  // Navigate here's route, worked out again only when the target or the network changes or
  // the hiker has moved 25 m since: fixes arrive every few seconds and the strip should not jitter.
  const ROUTE_AGAIN_M = 25;
  let routeMemo: { key: string; at: [number, number]; route: TrailRoute } | null = null;
  let pointRoute = $derived.by(() => {
    const g = $guidance;
    const fix = $livePosition.fix;
    const tn = trailNetwork;
    if (g?.kind !== 'point' || !fix || !tn || tn.id !== $currentRegion.id) return null;
    const key = `${tn.id}|${g.lon},${g.lat}`;
    const here: [number, number] = [fix.lon, fix.lat];
    if (routeMemo?.key === key && haversineM(here, routeMemo.at) <= ROUTE_AGAIN_M) return routeMemo.route;
    const route = routeToTarget(tn.net, fix, g);
    routeMemo = { key, at: here, route };
    return route;
  });
  let pointInfo = $derived.by(() => {
    const g = $guidance;
    const fix = $livePosition.fix;
    if (g?.kind !== 'point' || !fix) return null;
    return pointGuide(pointRoute, fix, g, paceFactor($trackState.points, Date.now()));
  });

  /** Guides to a point: the strip, a line from the dot, and live position on if it was off. */
  function navigateTo(name: string, lon: number, lat: number): void {
    guidance.set({ kind: 'point', name, lon, lat });
    closeCard();
  }

  /**
   * Opens the card, and moves the map only if the tapped spot would sit under it: the
   * card covers up to 45% of the map from the bottom.
   */
  function open(card: Card): void {
    showCard(card);
    if (!map || !card.at) return;
    const p = map.project(card.at);
    const h = container.clientHeight;
    if (p.y > h * 0.5) map.easeTo({ center: map.unproject([p.x, p.y + h * 0.25]) as never, duration: 300 });
  }

  // Layer-scoped handlers belong to the map, not the style, so they survive a
  // style swap and are registered once.
  function registerHandlers(): void {
      if (!map) return;
      // A marked spot or landmark answers a tap on it before any line under it, and a tap near it
      // where nothing else is under the finger (takerAt).
      map.on('click', (e) => {
        const taker = takerAt(e);
        const w = taker === 'trip-waypoint' ? waypointAt(e.point) : null;
        if (w) return showWaypoint(w);
        const lm = taker === 'explore-place' || taker === 'landmark' ? landmarkAt(e.point, taker) : null;
        if (lm) return showLandmark(lm);
        // A tap on nothing in particular puts the card away; the handlers below reopen it.
        closeCard();
        // Route, trip and hike lines, pins and marks answer for themselves (their own handlers), where
        // they are drawn under the finger; anything else drawn from the map data says what it is.
        const owned = ['trip-line', 'my-tracks-line', ...POINTER_OWNERS, ...TRAIL_LAYERS].filter((id) => map!.getLayer(id));
        if (map!.queryRenderedFeatures(e.point, { layers: owned }).length) return;
        const box = [[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]] as [[number, number], [number, number]];
        const plain = ['paths', 'waterways', 'cliffs', 'cliffs-teeth'].filter((id) => map!.getLayer(id));
        const f = map!.queryRenderedFeatures(box, { layers: plain })[0];
        if (f) showInfo(featureInfo(f.sourceLayer ?? '', f.properties ?? {}), e.lngLat);
      });
      // A day of the trip says its distance, climb and what to know.
      map.on('click', 'trip-line', (e) => {
        if (nearTook(e)) return;
        const f = e.features?.[0];
        // A route line on top of the trip answers the tap instead.
        const routeLayers = [...TRAIL_LAYERS].filter((id) => map!.getLayer(id));
        if (!f || map!.queryRenderedFeatures(e.point, { layers: routeLayers }).length) return;
        const t = tripSummary(f as never);
        const lines: NonNullable<Card['lines']> = [];
        if (t.note) lines.push({ text: t.note });
        if (t.water) lines.push({ text: `Water: ${t.water}`, tone: 'water' });
        if (t.streams) lines.push({ text: t.streams, tone: 'water' });
        if (t.source) lines.push({ text: t.source, tone: 'muted' });
        const dayId = String(f.properties?.id);
        const end = tripDayEnd(dayId) ?? lineEnd(f.geometry as never);
        const whole = tripData?.features.find((x) => x.properties?.id === dayId && x.geometry.coordinates.length > 1);
        const along = $guidance?.kind === 'day' && $guidance.id === dayId && dayStatus && 'alongM' in dayStatus ? dayStatus.alongM : null;
        open({
          title: t.title, sub: t.stats, lines, at: [e.lngLat.lng, e.lngLat.lat],
          profile: whole ? { points: profilePoints(whole.geometry.coordinates as Point3[]), markerM: along } : undefined,
          actions: [
            { label: 'Follow this day', tone: 'primary', run: () => followDay(String(f.properties?.id), t.title) },
            ...(end ? [{ label: 'Navigate to the end', run: () => navigateTo(`End of ${t.title}`, end[0], end[1]) }] : [])
          ]
        });
      });
      // A saved track says what it is. A route or trip line on top of it answers instead.
      map.on('click', 'my-tracks-line', (e) => {
        if (nearTook(e)) return;
        const above = ['trip-line', ...TRAIL_LAYERS].filter((id) => map!.getLayer(id));
        if (map!.queryRenderedFeatures(e.point, { layers: above }).length) return;
        const t = $savedTracks.find((x) => x.id === e.features?.[0]?.properties?.id);
        if (t) openTrackCard(t, [e.lngLat.lng, e.lngLat.lat]);
      });
      // A day of the open multi-day hike: its figures and profile, and the way to either end.
      map.on('click', 'hike-day-line', (e) => {
        if (takerAt(e) !== 'hike-day-line') return;
        const n = Number(e.features?.[0]?.properties?.day);
        if (Number.isFinite(n)) openDayCard(n, [e.lngLat.lng, e.lngLat.lat]);
      });
      for (const id of HIKE_MARKS) {
        map.on('click', id, (e) => {
          if (takerAt(e) !== id) return;
          const f = e.features?.[0];
          if (f) openHikeMark(f.properties ?? {}, (f.geometry as GeoJSON.Point).coordinates as [number, number]);
        });
      }
      // A listed hike's whole line opens it, as its row does. A pin on it answers for itself.
      map.on('click', 'hike-all-line', (e) => {
        if (takerAt(e) !== 'hike-all-line') return;
        const id = e.features?.[0]?.properties?.routeId;
        if (typeof id === 'string') setSelected(id);
      });
      for (const id of ['hike-day-line', 'hike-all-line', ...HIKE_MARKS]) {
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
          taken: takerAt(e) !== null
        });
        if (!region) return;
        if (region.id === $currentRegion.id) frameRegion(regionFrame(region));
        else currentRegion.set(region);
      });

      map.on('click', 'pins-cluster', (e) => {
        // Use e.features rather than re-querying: a layer-scoped handler already
        // carries the hit features, and indexing a possibly-empty query result
        // would throw. tsconfig lacks noUncheckedIndexedAccess, so the type
        // checker cannot catch that — the guard has to be explicit.
        const f = e.features?.[0];
        if (!f || takerAt(e) !== 'pins-cluster') return;
        map!.easeTo({
          center: (f.geometry as GeoJSON.Point).coordinates as [number, number],
          zoom: map!.getZoom() + 2
        });
      });

      map.on('click', 'pins', (e) => {
        const f = e.features?.[0];
        // An open hike's day lines and marks drawn under the finger answer for themselves: its own pin
        // sits among them. A mark only beside the finger does not take the pin's tap (takerAt).
        if (!f || takerAt(e) !== 'pins') return;
        const id = String(f.properties?.id);
        setSelected(id);

        // title/grade come from the Mountain Meanders crawl and are untrusted text; the card
        // renders them as text, never as markup. Only the grade's level and stars show here:
        // the field trails long prose on most routes.
        const { level, stars } = summariseGrade(f.properties?.grade ?? null);
        const done = !!map!.getFeatureState({ source: 'routes', id })?.done;
        open({
          title: f.properties?.title ?? '',
          sub: done ? 'Done' : undefined,
          grade: level ? { level, stars: stars ? stars.length : 0 } : undefined,
          link: { href: `${base}/route/${id}`, label: 'Open route' },
          at: (f.geometry as GeoJSON.Point).coordinates as [number, number]
        });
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

  const HIKE_MARKS = ['hike-warning', 'hike-night', 'hike-waypoint'];
  const NO_DAYS: DayCollection = { type: 'FeatureCollection', features: [] };

  /** The open hike, while the route it is stays selected: what the hike layers draw. */
  let shownHike = $derived($openHike && $openHike.routeId === $selection.selectedId ? $openHike : null);
  // The region's day lines (multi-day-state.ts), read when a hike opens or the purpose lists hikes.
  let regionDays = $derived($hikeDays?.id === $currentRegion.id ? $hikeDays.data : null);

  $effect(() => {
    const open = shownHike;
    const days = regionDays;
    if (!map || !loaded) return;
    if ((open || hikes.length) && !days) void loadHikeDays($currentRegion.id, `${base}/data/multi-day-${$currentRegion.id}.geojson`);
    const names = Object.fromEntries(hikes.map((h) => [h.id, h.title]));
    (map.getSource(HIKE_ALL_SOURCE) as GeoJSONSource | undefined)?.setData(
      hikeOverviewFeatures(days ?? NO_DAYS, hikes.map((h) => h.id), open?.routeId ?? null, names)
    );
    const all = days ?? NO_DAYS;
    const id = open?.routeId ?? null;
    (map.getSource(HIKE_LINE_SOURCE) as GeoJSONSource | undefined)?.setData(dayLineFeatures(all, id, open?.day ?? null));
    (map.getSource(HIKE_POINT_SOURCE) as GeoJSONSource | undefined)?.setData(hikePointFeatures(all, id, open?.hike ?? null));
  });

  // An opened hike is framed whole (all its days: a hike merged into an OSM route has its line in
  // several pieces, and the selection frames only one), a day chosen in the preview is framed, and
  // choosing the whole hike again frames all of it. Only a change moves the camera, as with a
  // selection (cameraFollowedId below).
  let framedDay: string | null = null;
  $effect(() => {
    const open = shownHike;
    const days = regionDays;
    if (!map || !loaded) return;
    const key = open ? `${open.routeId}|${open.day ?? 'all'}` : null;
    if (key === framedDay) return;
    if (!open) { framedDay = null; return; }
    const mine = (days?.features ?? []).filter((f) => f.properties.routeId === open.routeId && (open.day === null || f.properties.day === open.day));
    if (!mine.length) return; // the lines are still on their way: framed when they land
    framedDay = key;
    map.fitBounds(dayBounds(mine.flatMap((f) => f.geometry.coordinates)), { padding: 64, maxZoom: 15 });
  });

  /** A day line tapped: the day's figures (its published distance where there is one) and its profile. */
  function openDayCard(n: number, at: [number, number]): void {
    const shown = shownHike;
    const f = regionDays?.features.find((x) => x.properties.routeId === shown?.routeId && x.properties.day === n);
    const d = shown?.hike.dayList.find((x) => x.day === n);
    if (!shown || !f || !d) return;
    const c = f.geometry.coordinates;
    const [start, end] = [c[0], c[c.length - 1]];
    const dist = dayDistance(d);
    open({
      title: `Day ${n}: ${d.from} to ${d.to}`,
      sub: `${dist.text} · ${climb(d.ascentM, d.published !== null)}`,
      lines: [
        ...(dist.published ? [{ text: `Distance as published by ${dist.published.title}.`, tone: 'muted' as const }] : []),
        ...(d.basis === 'approximate' ? [{ text: 'Approximate line: a guess at the way, not a mapped path.', tone: 'warn' as const }] : []),
        ...(d.sleep ? [{ text: `Sleep: ${d.sleep.name}` }] : [])
      ],
      profile: c.every((p) => p.length > 2) ? { points: profilePoints(c as Point3[]) } : undefined,
      at,
      actions: [
        { label: `To ${d.to}`, tone: 'primary', run: () => navigateTo(d.to, end[0], end[1]) },
        { label: `To ${d.from}`, run: () => navigateTo(d.from, start[0], start[1]) }
      ]
    });
  }

  /** A night, a waypoint or a warning of the open hike tapped: what it is, and Navigate here. */
  function openHikeMark(p: Record<string, unknown>, [lon, lat]: [number, number]): void {
    const kind = String(p.kind ?? '');
    if (kind === 'night') {
      // The night's place is a landmark with its own write-up: its card, as a tap on the landmark gives.
      const name = String(p.name ?? '').replace(/^Night \d+ · /, '');
      const entry = landmarks.id === shownRegion.id ? landmarkFor(landmarks.list, { name, lon, lat, kind: 'hut' }) : null;
      const pop = landmarkPopup(entry, { name, kind: entry?.kind ?? 'hut' });
      open({
        title: pop.title, sub: String(p.name ?? ''), text: pop.text, lines: pop.text ? [] : [NOTHING_PUBLISHED], sources: pop.sources, at: [lon, lat],
        actions: [{ label: 'Navigate here', tone: 'primary', run: () => navigateTo(pop.title, lon, lat) }]
      });
      return;
    }
    const name = String(p.name ?? 'Waypoint');
    open({
      title: name,
      sub: kind === 'warning' ? "Warning, in the walker's words" : "Waypoint, in the walker's words",
      lines: kind === 'warning' ? [{ text: 'Marked as a warning by the walker who recorded this hike.', tone: 'warn' }] : [],
      at: [lon, lat],
      actions: [{ label: 'Navigate here', tone: 'primary', run: () => navigateTo(name, lon, lat) }]
    });
  }

  // A region switch: the other region's selection means nothing here, the
  // camera frames the new region, and its archives replace the old ones.
  // Only the shown region's archives are read, so only they are held in memory.
  $effect(() => {
    const region = $currentRegion;
    if (!map || region.id === shownRegion.id) return;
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

  // The guide target, for the line: a point, or the end of the day being followed.
  let guideTarget = $derived.by(() => {
    const g = $guidance;
    if (g?.kind === 'point') return [g.lon, g.lat];
    const line = followedLine;
    return line ? line[line.length - 1] : null;
  });
  function guideLine() {
    const line = (basis: string, coordinates: number[][]) => ({
      type: 'Feature' as const, properties: { basis }, geometry: { type: 'LineString' as const, coordinates }
    });
    const route = pointRoute;
    if (route?.kind === 'route') {
      return { type: 'FeatureCollection' as const, features: route.pieces.map((p) => line(p.basis, p.coords.map((c) => [c[0], c[1]]))) };
    }
    const fix = $livePosition.fix;
    const features = fix && guideTarget ? [line('straight', [[fix.lon, fix.lat], guideTarget])] : [];
    // The gaps in a followed track: nobody recorded what lies between, so they are dashed.
    const g = $guidance;
    if (g?.kind === 'track' && followedTrack) for (const hop of hops(followedTrack, g.reverse)) features.push(line('approximate', hop));
    return { type: 'FeatureCollection' as const, features };
  }
  $effect(() => {
    void $livePosition.fix;
    void guideTarget;
    void pointRoute;
    if (!map || !loaded) return;
    (map.getSource('guide') as GeoJSONSource | undefined)?.setData(guideLine() as never);
  });
  let mapBearing = $state(0);

  // Bumped every time the pin source's data is replaced, so the feature-state
  // effects below can declare an explicit dependency on "the data currently in
  // the source" rather than relying on both effects happening to read `entries`
  // and hoping the scheduler runs them in source order.
  let dataVersion = $state(0);
  // Plain, non-reactive counter backing the bump above. `dataVersion++` would
  // read *and* write the reactive `dataVersion`, making the effect below
  // depend on the very state it writes — every write re-triggers the effect,
  // which writes again, forever (Svelte throws effect_update_depth_exceeded).
  // Deriving the new value from this untracked counter instead breaks that
  // self-dependency.
  let dataVersionCounter = 0;

  // Keep the pin source in step with the filtered entries. Without this,
  // MapView wrote the GeoJSON once inside map.on('load') and never again, so
  // narrowing the panel with search/filters left the map showing every pin.
  $effect(() => {
    const data = routesToGeoJSON(entries);
    if (!map || !loaded) return;
    (map.getSource('routes') as GeoJSONSource | undefined)?.setData(data);
    dataVersion = ++dataVersionCounter;
  });

  // The quiet label tier. Driven from the FULL in-region vocabulary the page
  // passes in, deliberately not from `entries` — `entries` is already narrowed
  // by the panel's search and filters, and narrowing the list must not
  // un-label the mountain underneath it.
  $effect(() => {
    const names = pathVocabulary;
    if (!map || !loaded) return;
    map.setFilter(NAMED_PATH_LAYER, pathNameFilter(names));
  });

  // Paint done state from the journal.
  $effect(() => {
    const done = $doneRouteIds;
    dataVersion; // re-run after the source data above is swapped
    if (!map || !loaded) return;
    // Every route the map can show, not only today's pins: inside an area the
    // lined routes are not pins, and a selected one's line must still read done.
    for (const e of openingEntries ?? entries) {
      if (!e.coords) continue;
      map.setFeatureState({ source: 'routes', id: e.id }, { done: done.has(e.id) });
      // The line reads done/to-do exactly as the pin does. promoteId on the
      // route-lines source (style.ts) is what makes a slug id match here.
      // Cleared as well as set, for the same reason the pin state is: a route
      // un-ticked in the journal must go back to to-do without a reload.
      if (e.hasLine) {
        map.setFeatureState({ source: ROUTE_LINE_SOURCE, id: e.id }, { done: done.has(e.id) });
      }
    }
  });

  // The selection the camera has already responded to.
  //
  // Plain and non-reactive on purpose: writing it must not re-trigger the effect
  // that reads it. The effect below has to re-run on every hover (it paints the
  // active pin), and the pins layer's own mouseenter/mouseleave fire constantly
  // as the pointer crosses pins -- which is exactly what panning does. Moving
  // the camera on every run therefore yanked the map back to the selected route
  // mid-pan, repeatedly. Measured: two flyTo calls from pointer movement alone,
  // returning the centre to the selection exactly. The camera belongs to the
  // user once it has arrived; it is the *change* of selection that owns it.
  let cameraFollowedId: string | null = null;

  // The lines for every route, fetched ONCE the first time a selection needs
  // them. Deliberately not part of routes-index.json: 184 entries would each
  // carry a few hundred coordinates for a shape only the selected route draws.
  let routeLines: FeatureCollection<LineString | MultiLineString, { routeId: string }> | null = null;
  // The one fetch, shared by every caller. A second call while the first is
  // in flight must wait for the SAME fetch, not resolve at once with
  // routeLines still null: a route picked from an area's list just after
  // entering it (whose trails had started the fetch) would otherwise fly to
  // its pin instead of framing its line.
  let routeLinesPromise: Promise<void> | null = null;

  function ensureRouteLines(): Promise<void> {
    return (routeLinesPromise ??= loadRouteLines());
  }

  async function loadRouteLines(): Promise<void> {
    try {
      const res = await fetch(`${base}/data/route-lines.geojson`);
      if (!res.ok) throw new Error(`HTTP ${res.status} for route lines`);
      routeLines = await res.json();
      const source = map?.getSource(ROUTE_LINE_SOURCE) as GeoJSONSource | undefined;
      if (source && routeLines) source.setData(routeLines);
      // The style names the image; the map has to be given it.
      if (map && !map.hasImage(ARROW_IMAGE)) map.addImage(ARROW_IMAGE, arrowImage());
    } catch (err) {
      // A failed fetch means no line draws, which is the same as a route that
      // has none — the map stays usable and the pin still carries the route.
      // Forget the failed fetch, so the next caller (another area, a route
      // chosen) tries again instead of sharing this failure for the session.
      routeLinesPromise = null;
      console.warn('MapView: could not load route lines', err);
    }
  }

  // Highlight and fly when the panel selects or hovers a route.
  $effect(() => {
    const { hoveredId, selectedId } = $selection;
    // A multi-day hike open in the preview draws day by day (the hike layers): its single line steps
    // aside, but only once its day lines have landed, so a hike whose lines cannot be read keeps its own.
    const daysDrawn = drawnByDay($openHike, selectedId, $hikeDays, $currentRegion.id) !== null;
    dataVersion; // re-run after the source data above is swapped
    if (!map || !loaded) return;
    const active = selectedId ?? hoveredId;
    for (const e of entries) {
      if (!e.coords) continue;
      map.setFeatureState({ source: 'routes', id: e.id }, { active: e.id === active });
    }
    const target = selectedId ? entries.find((e) => e.id === selectedId) : undefined;
    // The route's own line. Selection only — hovering fires constantly while
    // panning, and this both re-filters layers and moves the camera.
    // FILTER ONLY. This effect re-runs on every hover, and hover fires
    // constantly as the pointer crosses pins while panning — so anything that
    // moves the camera must live in the camera branch below, which runs once
    // per CHANGE of selection. Framing here yanked a panned view back on every
    // pointer sweep, the exact defect cameraFollowedId exists to prevent.
    if (target?.hasLine) {
      void ensureRouteLines().then(() => {
        // The selection may have moved on while the fetch was in flight; a
        // late arrival must not draw a route the user has left.
        if (!map || $selection.selectedId !== selectedId) return;
        const lineId = daysDrawn ? null : selectedId;
        map.setFilter('route-line-casing', routeLineFilter(lineId));
        map.setFilter('route-line', routeLineFilter(lineId));
        map.setFilter('route-line-arrows', routeLineFilter(lineId));
        map.setFilter('route-line-active', activeSegmentFilter($selection.planSegmentIds));
      });
    } else {
      map.setFilter('route-line-casing', routeLineFilter(null));
      map.setFilter('route-line', routeLineFilter(null));
      map.setFilter('route-line-arrows', routeLineFilter(null));
      map.setFilter('route-line-active', activeSegmentFilter([]));
    }
    const approxRadius =
      target?.coordsSource === 'area-approx' && target.coordsAccuracyM
        ? target.coordsAccuracyM
        : null;

    // Show the uncertainty circle for the selected route and no other; an empty
    // collection is how it goes away again.
    (map.getSource('selected-uncertainty') as GeoJSONSource | undefined)?.setData(
      approxRadius && target?.coords
        ? {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [target.coords.lon, target.coords.lat] },
            properties: { coordsAccuracyM: approxRadius }
          }
        : { type: 'FeatureCollection', features: [] }
    );

    // Only a change of selection moves the camera. Recorded even when there is
    // nothing to fly to, so that selecting an unlocated route and then coming
    // back to a located one still counts as a change and still flies.
    if (selectedId !== cameraFollowedId) {
      cameraFollowedId = selectedId;
      if (target?.coords) {
        if (approxRadius) {
          // Do NOT fly to z14 here. That frames a ~1.5 km-wide view on a
          // position known to within kilometres, which asserts precisely the
          // precision this route does not have -- and it would push the circle
          // far outside the pane, leaving a full-screen tint with no visible
          // edge. Framing on the circle's own bounds instead makes the
          // uncertainty the subject: you see its whole extent, and the pin
          // sitting at the middle of it.
          map.fitBounds(uncertaintyBounds(target.coords.lon, target.coords.lat, approxRadius), {
            padding: 48,
            // A tight radius must not zoom in further than a surveyed route does.
            maxZoom: 14
          });
        } else if (target.hasLine) {
          // Framing the line rather than flying to the pin is the point of
          // having a line: you see the whole walk, not its trailhead.
          const coords = target.coords;
          const frame = () => {
            if (!map) return;
            const feature = routeLines?.features.find((f) => f.properties.routeId === target.id);
            const bounds = feature ? lineBounds(feature.geometry) : null;
            if (bounds) map.fitBounds(bounds, { padding: 64, maxZoom: 15 });
            else map.flyTo({ center: [coords.lon, coords.lat], zoom: 14, speed: 1.4 });
          };
          if (routeLines) frame();
          else {
            // First selection of the session: the file is still in flight, so
            // frame once it lands — and only if this selection is still the
            // one the camera is following, so a fast click-through does not
            // end on the wrong route's extent.
            void ensureRouteLines().then(() => {
              if (cameraFollowedId === selectedId && $selection.selectedId === selectedId) frame();
            });
          }
        } else {
          map.flyTo({ center: [target.coords.lon, target.coords.lat], zoom: 14, speed: 1.4 });
        }
      }
    }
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

  // Which trails draw. The lines are fetched the first time an area needs
  // them; the filter can be set before they land, and applies when they do.
  // The trails the lines were last asked for. trailIds is rebuilt as a new array whenever
  // the page re-derives it (the journal loading, for one), so the same trails must not
  // count as a new caller: after a failed fetch, only a real change or a chosen route
  // tries again.
  let trailsAskedFor = '';
  $effect(() => {
    const ids = trailIds;
    const faint = faintIds;
    if (!map || !loaded || !map.getLayer('area-trails')) return;
    const key = [...ids, '|', ...faint].join(',');
    if (ids.length + faint.length > 0 && key !== trailsAskedFor) void ensureRouteLines();
    trailsAskedFor = key;
    map.setFilter('area-trails', trailFilter(ids, 'mapped'));
    map.setFilter('area-trails-approx', trailFilter(ids, 'approximate'));
    map.setFilter('area-trails-faint', trailFilter(faint, 'mapped'));
    map.setFilter('area-trails-faint-approx', trailFilter(faint, 'approximate'));
  });

  // The area colours arrive with the page's areas.json, as the wash colours do.
  $effect(() => {
    const quiet = areaTrailPaint(trailColors, 'quiet')['line-color'];
    const faint = areaTrailPaint(trailColors, 'faint')['line-color'];
    const label = areaTrailLabelLayout(trailNames)['text-field'];
    if (!map || !loaded || !map.getLayer('area-trails')) return;
    for (const id of TRAIL_LAYERS) map.setPaintProperty(id, 'line-color', id.includes('-faint') ? faint : quiet);
    map.setLayoutProperty('area-trail-label', 'text-field', label);
  });

  // The route currently painted lifted. Plain, so writing it does not re-run
  // the effect that reads it; this effect is the one owner of `lifted`.
  let paintedLift: string | null = null;

  // One lifted trail at a time, and only one this area draws: a hovered pin
  // or a list row elsewhere must not lift a line that is not shown. Feature
  // state rather than a filter, because promoteId makes routeId the feature
  // id, so one state lifts every segment of the route together.
  $effect(() => {
    const id = liftedId && (trailIds.includes(liftedId) || faintIds.includes(liftedId)) ? liftedId : null;
    if (!map || !loaded || !map.getLayer('area-trails')) return;
    if (id === paintedLift) return;
    if (paintedLift) map.setFeatureState({ source: ROUTE_LINE_SOURCE, id: paintedLift }, { lifted: false });
    if (id) map.setFeatureState({ source: ROUTE_LINE_SOURCE, id }, { lifted: true });
    // Labels cannot read feature-state, so the name follows by filter.
    map.setFilter('area-trail-label', trailLabelFilter(id));
    paintedLift = id;
  });

  // Open dots inside an area, today's pins everywhere else.
  $effect(() => {
    const paint = pinsPaint(dotColor);
    if (!map || !loaded) return;
    for (const [prop, value] of Object.entries(paint)) {
      map.setPaintProperty('pins', prop as Parameters<MapLibreMap['setPaintProperty']>[1], value);
    }
    // Inside an area every unlined route is its own small dot. Clustered, an
    // area fitted at z12-13 (below clusterMaxZoom) drew grey count badges in
    // place of most of its dots (measured: 3 clusters and 1 dot in Atlantic
    // (West)). Outside an area the clusters stay, as they were.
    void (map.getSource('routes') as GeoJSONSource | undefined)?.setClusterOptions({ cluster: dotColor === null });
  });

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
<div class="wrap">
  <div class="map" bind:this={container} data-testid="map" data-map-ready={loaded}></div>
  {#if unavailable && onRegion}<MapUnavailable regionName={$currentRegion.label} />{/if}
  {#if nothingFiner}<p class="no-detail" role="status">No detailed map here yet.</p>{/if}
  <GuideStrip fix={$livePosition.fix} {mapBearing} facing={$facing?.deg ?? null} info={dayInfo ?? pointInfo} />
  <InfoCard />
  {#if rec.check}
    <RecordCheck
      health={rec.check}
      onrecord={rec.startAnyway}
      oncancel={rec.cancel}
      onallow={() => void rec.allowNotifications()}
      onbattery={rec.openSettings}
      onrecheck={() => void rec.recheck()} />
  {/if}
  <EmergencySheet fix={sheet?.fix ?? null} recorded={sheet?.recorded ?? false} shelters={shelterList} exits={exits.exits} />
  <div class="locate-slot" class:under-card={!!$infoCard}>
    <!-- Recording is the phone's: nobody carries a computer on a hike. -->
    {#if NATIVE}
      <button type="button" class="mark ks-control" aria-label="Mark this spot" title="Mark this spot" onclick={() => void markSpot()}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 21V4h10l-2 4 2 4H6" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" /></svg>
      </button>
      <TrackButton
        recording={$trackState.recording}
        points={$trackState.points}
        problem={$trackState.problem}
        onstart={() => void rec.record()}
        onstop={() => void stopTrack()}
        onexport={() => void rec.exportTrack().catch((e) => console.warn('track export failed', e))}
        onclear={() => void clearTrack()}
        onsave={saveRecording} />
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
  /* Under the toolbar, out of the way of the controls in the corners; it takes no taps. */
  .no-detail {
    position: absolute; left: 50%; top: 5.25rem; transform: translateX(-50%); z-index: 1;
    margin: 0; padding: 0.35rem 0.8rem; border-radius: 999px; pointer-events: none; white-space: nowrap;
    font-size: 0.8rem; line-height: 1.3;
    background: var(--ks-surface, #fafaf7); color: var(--ks-muted, #5d6862);
    box-shadow: var(--ks-shadow-control, 0 1px 4px rgb(0 0 0 / 0.2));
  }
  /* Above the compact attribution, where a thumb reaches on a phone. */
  .locate-slot.under-card { visibility: hidden; }
  .mark {
    width: 48px; height: 48px; border-radius: 50%; display: grid; place-items: center;
    color: #0f766e;
  }
  .locate-slot {
    position: absolute; right: 10px; bottom: 36px; z-index: 2;
    display: flex; flex-direction: column; align-items: flex-end; gap: 8px;
  }

</style>
