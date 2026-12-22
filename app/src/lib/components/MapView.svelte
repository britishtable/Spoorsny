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
  import { buildStyle, POI_KINDS, SHIPPED_BASEMAP, type Basemap } from '$lib/map/style';
  import { AREA_WASH_MAX_ZOOM, TRAIL_LAYERS } from '$lib/map/area-style';
  import { addOwnPlaces } from '$lib/map/own-places';
  import { addAreaLayers, oncePerTap, ownersAt, POINTER_OWNERS, type TapEvent, tapTaker, wireAreaEvents } from '$lib/map/area-layers';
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
  import type { Landmark } from '$lib/map/landmarks';
  import { EXPLORE_LAYER, EXPLORE_SOURCE, exploreFeatures, exploreLayer, quietLandmarks } from '$lib/map/explore-layer';
  import { placeRequest, placeFate } from '$lib/map/place-request';
  import { savedTracks, loadTracks } from '$lib/tracks/store';
  import { MY_TRACKS_SOURCE, myTrackLayers, trackOnMap, trackRegion, tracksGeoJson } from '$lib/tracks/layer';
  import { trackRequest } from '$lib/tracks/request';
  import { saveRecording } from '$lib/tracks/save-recording';
  import { activeHike } from '$lib/journal/store';
  import { defaultHikeVisibility } from '$lib/account/session';
  import { HIKE_ALL_SOURCE, HIKE_LINE_SOURCE, HIKE_POINT_SOURCE, dayLayers, overviewLayers } from '$lib/map/multi-day-layer';
  import { featureInfo } from '$lib/map/feature-info';
  import { placeCamera, plainTap } from '$lib/map/places';
  import GuideStrip from './GuideStrip.svelte';
  import EmergencySheet from './EmergencySheet.svelte';
  import { ageOf, bestSheetFix, emergencyOpen } from '$lib/map/emergency';
  import { guidance } from '$lib/map/guidance';
  import { batterySaver, trackStepM } from '$lib/map/power';
  import { setTrackStep } from '$lib/track/recorder';
  import { closeCard } from '$lib/map/info-card';
  import { regionPacks } from '$lib/map/region-packs';
  import { mapUnavailable, tileWatch } from '$lib/map/map-availability';
  import MapUnavailable from './MapUnavailable.svelte';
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
  import { regionDataOn } from '$lib/map/view/region-data.svelte';
  import { cardsOn, type Leg } from '$lib/map/view/cards';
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
  const host: MapHost = { get map() { return map; }, get loaded() { return loaded; }, get region() { return shownRegion; } };
  const baseMap = baseMapOn(host);
  const data = regionDataOn(host);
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
          // A marked spot or a landmark there answers for itself.
          if (map && !waypointAt(map.project(at)) && !landmarkAt(map.project(at))) cards.openLegCard(picked, at, under);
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
   * The base map's landmarks, drawn by the base style under every pin, and Explore's places, drawn over
   * every route layer: two places in the tap order (area-layers' TAP_ORDER), so a pin over a peak's
   * label answers for itself and an Explore place over a pin answers for itself.
   */
  const BASE_LANDMARK_LAYERS = [
    'peaks-dot-small', 'peaks-dot', 'peaks-headline', 'peaks-major', 'peaks-minor', 'landmark-places', 'landmark-gates',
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
      cards.openTrackCard(t);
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

  let shelterList = $derived([
    ...landmarksForSheet(),
    ...(data.exits.id === $currentRegion.id ? data.exits.shelters : [])
  ]);
  // What a saved recording's ends are measured against for hiding: the routes this map has and
  // the written places of the region it has loaded. Nothing is fetched for it.
  let knownPoints = $derived<[number, number][]>([
    ...(openingEntries ?? entries).flatMap((e): [number, number][] => (e.coords ? [[e.coords.lon, e.coords.lat]] : [])),
    ...data.landmarks.list.map((l): [number, number] => [l.lon, l.lat])
  ]);
  function landmarksForSheet() {
    return data.landmarks.list.filter((l) => l.kind === 'hut').map((l) => ({ name: l.name, lon: l.lon, lat: l.lat }));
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
    if (w) cards.showWaypoint(w, where);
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
        if (w) return cards.showWaypoint(w);
        const lm = taker === 'explore-place' || taker === 'landmark' ? landmarkAt(e.point, taker) : null;
        if (lm) return cards.showLandmark(lm);
        // A tap on nothing in particular puts the card away; the handlers below reopen it.
        closeCard();
        // Route, trip and hike lines, pins and marks answer for themselves (their own handlers), where
        // they are drawn under the finger; anything else drawn from the map data says what it is.
        const owned = ['trip-line', 'my-tracks-line', ...POINTER_OWNERS, ...TRAIL_LAYERS].filter((id) => map!.getLayer(id));
        if (map!.queryRenderedFeatures(e.point, { layers: owned }).length) return;
        const box = [[e.point.x - 8, e.point.y - 8], [e.point.x + 8, e.point.y + 8]] as [[number, number], [number, number]];
        // A place's name at the tap point, then a plain path in the box, then a place's outline in
        // it (plainTap). A place never answers to its fill: open ground inside the national park
        // still puts the card away.
        const plain = ['paths', 'paths-bike-only', 'waterways', 'cliffs', 'cliffs-teeth'];
        const answer = plainTap((where, layers) => {
          const ids = layers.filter((id) => map!.getLayer(id));
          return ids.length ? map!.queryRenderedFeatures(where === 'point' ? e.point : box, { layers: ids }) : [];
        }, plain);
        if (answer && 'feature' in answer) {
          const f = answer.feature;
          return cards.showInfo(featureInfo(f.sourceLayer ?? '', f.properties ?? {}), e.lngLat);
        }
        if (answer) cards.showPlace(answer.place, [e.lngLat.lng, e.lngLat.lat]);
      });
      // A day of the trip says its distance, climb and what to know.
      map.on('click', 'trip-line', (e) => {
        if (nearTook(e)) return;
        const f = e.features?.[0];
        // A route line on top of the trip answers the tap instead.
        const routeLayers = [...TRAIL_LAYERS].filter((id) => map!.getLayer(id));
        if (!f || map!.queryRenderedFeatures(e.point, { layers: routeLayers }).length) return;
        cards.tripDay(f, [e.lngLat.lng, e.lngLat.lat]);
      });
      // A saved track says what it is. A route or trip line on top of it answers instead.
      map.on('click', 'my-tracks-line', (e) => {
        if (nearTook(e)) return;
        const above = ['trip-line', ...TRAIL_LAYERS].filter((id) => map!.getLayer(id));
        if (map!.queryRenderedFeatures(e.point, { layers: above }).length) return;
        const t = $savedTracks.find((x) => x.id === e.features?.[0]?.properties?.id);
        if (t) cards.openTrackCard(t, [e.lngLat.lng, e.lngLat.lat]);
      });
      // A day of the open multi-day hike: its figures and profile, and the way to either end.
      map.on('click', 'hike-day-line', (e) => {
        if (takerAt(e) !== 'hike-day-line') return;
        const n = Number(e.features?.[0]?.properties?.day);
        if (Number.isFinite(n)) cards.openDayCard(n, [e.lngLat.lng, e.lngLat.lat]);
      });
      for (const id of HIKE_MARKS) {
        map.on('click', id, (e) => {
          if (takerAt(e) !== id) return;
          const f = e.features?.[0];
          if (f) cards.openHikeMark(f.properties ?? {}, (f.geometry as GeoJSON.Point).coordinates as [number, number]);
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
        // The panel's preview of the route is the answer: a card here only said it twice.
        setSelected(id);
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

  const openDays = hikesOn(host, () => hikes);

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

  const guide = guideOn(host, data);
  const cards = cardsOn(host, {
    data, guide, openDays,
    routeTitle: (id) => (openingEntries?.find((e) => e.id === id) ?? entries.find((e) => e.id === id))?.title,
    select: setSelected,
    zoomTo: (at, dz) => map?.easeTo({ center: at, zoom: map.getZoom() + dz })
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
<div class="wrap">
  <div class="map" bind:this={container} data-testid="map" data-map-ready={loaded}></div>
  {#if unavailable && onRegion}<MapUnavailable regionName={$currentRegion.label} />{/if}
  {#if nothingFiner}<p class="no-detail" role="status">No detailed map here yet.</p>{/if}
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
  <EmergencySheet fix={sheet?.fix ?? null} recorded={sheet?.recorded ?? false} shelters={shelterList} exits={data.exits.exits} />
  <div class="locate-slot">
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
        defaultVisibility={$defaultHikeVisibility}
        known={knownPoints}
        onsave={(choice) => saveRecording({ ...choice, routeId: $activeHike?.routeId ?? null, activeHikeId: $activeHike?.id ?? null })} />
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
  .mark {
    width: 48px; height: 48px; border-radius: 50%; display: grid; place-items: center;
    color: #0f766e;
  }
  .locate-slot {
    position: absolute; right: 10px; bottom: 36px; z-index: 2;
    display: flex; flex-direction: column; align-items: flex-end; gap: 8px;
  }

</style>
