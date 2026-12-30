<script lang="ts">
  import 'maplibre-gl/dist/maplibre-gl.css';
  import { onMount, onDestroy, untrack, tick } from 'svelte';
  import { Map as MapLibre, Marker, addProtocol, setWorkerUrl, AttributionControl, type GeoJSONSource } from 'maplibre-gl';
  import { Protocol } from 'pmtiles';
  import type { Hole } from '../content/types';
  import { expand, walk, play, snapToPath, blockedAt, grade, starsOf, GRADE_NAME, BEACON_REACH, type Grid, type Pt, type Result, type Walk, type Grade } from '../engine/golf';
  import { loadGrid } from '../lib/content';
  import { roundPin, challengeHash } from '../lib/challenge';
  import { challengeText, shareOrCopy } from '../lib/share';
  import { toLngLat, toCell, boundsOf, fmtTime, fmtDist } from '../lib/geo';
  import { mapStyle } from '../lib/mapstyle';
  import { progress, recordBest } from '../lib/progress';
  import { sound, buzz } from '../lib/sound';
  import Stars from './Stars.svelte';
  import Profile from './Profile.svelte';

  interface Props {
    hole: Hole;
    /** "Hole 3 of 6", or "Daily hole 12". */
    label: string;
    /** A sentence of coaching for this hole, on the first-steps course. */
    coach?: string;
    /** Walks allowed (the daily hole), and how many are used. Absent: as many as you like. */
    triesAllowed?: number;
    triesUsed?: number;
    /** Called with each finished walk. */
    onwalk?: (min: number, grade: Grade) => void;
    /** What the button after a walk says and does: the next hole, or the scorecard. */
    nextLabel: string;
    onnext: () => void;
    onback: () => void;
    /** Extra buttons for the result sheet (the daily hole's share). */
    extra?: import('svelte').Snippet;
    /** A friend's pins from a challenge address: their time is the one to beat, and their line shows after a walk. */
    rival?: Pt[];
  }
  let { hole, label, coach, triesAllowed, triesUsed = 0, onwalk, nextLabel, onnext, onback, extra, rival }: Props = $props();

  type Pin = { p: Pt; beacon: number };
  let grid = $state.raw<Grid | null>(null);
  let pins = $state.raw<Pin[]>([]);
  let phase = $state<'plan' | 'walking' | 'result'>('plan');
  let result = $state.raw<Result | null>(null);
  let resultGrade = $state<Grade | null>(null);
  let clock = $state(0);
  let energyLeft = $state(1);
  let showSetter = $state(false);
  let showRival = $state(false);
  let newBest = $state(false);
  let mapEl: HTMLDivElement;
  let map: MapLibre | null = null;
  let ready = $state(false);

  const free = $derived(pins.filter((p) => p.beacon < 0).length);
  const outOfTries = $derived(triesAllowed !== undefined && triesUsed >= triesAllowed);
  const best = $derived($progress.best[hole.id]);
  const rules = $derived({ a: hole.a, b: hole.b, pins: hole.pins, budget: hole.budget, beacons: hole.beacons?.map((b) => b.at) });

  /** The friend's pins walked here, by the same rules: null when they do not reach the flag (a damaged address). */
  const rivalWalk = $derived.by(() => {
    if (!grid || !rival) return null;
    const r = play(grid, rules, rival);
    return r.outcome === 'home' ? r : null;
  });
  /** This walk as a challenge: its pins as an address carries them, and the time they give. Not on the daily hole, which allows three walks. */
  const dare = $derived.by(() => {
    if (!grid || phase !== 'result' || triesAllowed !== undefined) return null;
    const ps = pins.map((p) => roundPin(p.p)), r = play(grid, rules, ps);
    return r.outcome === 'home' ? { pins: ps, min: r.min } : null;
  });
  let dared = $state(false);
  async function challenge() {
    if (!dare) return;
    if (await shareOrCopy(challengeText(hole, dare.pins, dare.min))) { dared = true; setTimeout(() => (dared = false), 2500); }
  }
  /** The flag on Spoorsny's own map, with the place's card open (the app's ?place address). */
  const onSpoorsny = $derived.by(() => {
    const [lon, lat] = toLngLat(hole, hole.b);
    return `https://spoorsny.app/?${new URLSearchParams({ place: hole.title, kind: hole.kind, at: `${lat.toFixed(5)},${lon.toFixed(5)}` })}`;
  });

  /** What the line on the map would do if walked now: how far, how much up, and what stops it. */
  const plan = $derived.by(() => {
    if (!grid) return null;
    const line = expand(grid, [hole.a, ...pins.map((p) => p.p), hole.b]);
    const w: Walk = walk(grid, line);
    const missed = (hole.beacons ?? []).filter((b) => !w.samples.some((s) => Math.hypot(s.x - b.at[0], s.y - b.at[1]) <= BEACON_REACH)).length;
    const over = hole.budget !== undefined && !w.stopped && w.effort > hole.budget;
    return { line, w, missed, over };
  });
  const canWalk = $derived(!!plan && !plan.w.stopped && !plan.missed && !plan.over && phase === 'plan' && !outOfTries);

  const hint = $derived.by(() => {
    if (!plan) return 'Loading the ground…';
    if (outOfTries) return 'No walks left today. A new hole comes at midnight.';
    if (plan.w.stopped) {
      const why = { cliff: `Your line meets ground too steep to cross (${plan.w.stopped.degrees}°)`, water: 'Your line meets water it cannot cross', sea: 'Your line runs into the sea', edge: 'Your line leaves the hole' }[plan.w.stopped.why];
      return `${why}, at the cross. ${free < hole.pins ? 'Place a pin to go round.' : 'Move a pin to go round.'}`;
    }
    if (plan.missed) return plan.missed === 1 ? 'One beacon is still off your line. Tap it to add it.' : 'Both beacons are still off your line. Tap one to add it.';
    if (plan.over) return 'This line needs more energy than you have. Find one with less climbing.';
    if (coach) return coach;
    if (!pins.length) return 'Straight to the flag works here, but is it the fastest? Tap the map to place a pin.';
    return 'Drag a pin to move it, tap it to lift it. Walk when you like the line.';
  });

  // ---- the map ------------------------------------------------------------------------------
  let protocolSet = false;
  const markers: Marker[] = [];
  let stopMarker: Marker | null = null;
  let walker: Marker | null = null;
  const el = (cls: string, html = '') => { const d = document.createElement('div'); d.className = cls; d.innerHTML = html; return d; };
  /** Rounds off the cell-by-cell steps of a stretch along a path, for drawing only. Corners at pins stay sharp. */
  function soften(cells: Pt[]): Pt[] {
    let out = cells;
    for (let pass = 0; pass < 2; pass++) {
      out = out.map((c, i) => {
        const p = out[i - 1], n = out[i + 1];
        if (!p || !n || Math.hypot(c[0] - p[0], c[1] - p[1]) > 1.5 || Math.hypot(c[0] - n[0], c[1] - n[1]) > 1.5) return c;
        return [(p[0] + 2 * c[0] + n[0]) / 4, (p[1] + 2 * c[1] + n[1]) / 4] as Pt;
      });
    }
    return out;
  }
  const line = (cells: Pt[]) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: soften(cells).map((c) => toLngLat(hole, c)) } });
  const none = { type: 'FeatureCollection' as const, features: [] };
  const src = (id: string) => map?.getSource(id) as GeoJSONSource | undefined;

  onMount(async () => {
    if (!protocolSet) {
      setWorkerUrl(`${import.meta.env.BASE_URL}maplibre/maplibre-gl-worker.mjs`);
      addProtocol('pmtiles', new Protocol().tile);
      protocolSet = true;
    }
    const [w, s, e, n] = boundsOf(hole);
    const m = new MapLibre({
      container: mapEl, style: mapStyle(hole.region), attributionControl: false,
      bounds: [[w, s], [e, n]], maxBounds: [[w - (e - w) * 0.2, s - (n - s) * 0.2], [e + (e - w) * 0.2, n + (n - s) * 0.2]],
      dragRotate: false, pitchWithRotate: false, touchPitch: false, doubleClickZoom: false, maxZoom: 16.5
    });
    m.touchZoomRotate.disableRotation();
    m.addControl(new AttributionControl({ compact: true }), 'top-right');
    // Folded away to start with: it would sit under the hole's name. The button opens it.
    map = m;
    // Listened for before the ground is fetched: the map may well be ready first.
    const loaded = m.once('load');
    const g = await loadGrid(hole);
    await loaded;
    if (map !== m) return;

    // Ground too steep to cross off a path, hatched, so the rule is on the map and not a surprise.
    const K = 4, c = document.createElement('canvas');
    c.width = g.w * K; c.height = g.h * K;
    const ctx = c.getContext('2d')!;
    const tile = document.createElement('canvas'); tile.width = tile.height = 6;
    const tc = tile.getContext('2d')!;
    tc.strokeStyle = 'rgba(150, 46, 32, 0.85)'; tc.lineWidth = 1.3;
    tc.beginPath(); tc.moveTo(-1, 7); tc.lineTo(7, -1); tc.moveTo(-4, 4); tc.lineTo(4, -4); tc.moveTo(2, 10); tc.lineTo(10, 2); tc.stroke();
    const hatch = ctx.createPattern(tile, 'repeat')!;
    for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
      if (blockedAt(g, x, y) !== 'cliff') continue;
      ctx.fillStyle = 'rgba(168, 58, 42, 0.16)'; ctx.fillRect(x * K, y * K, K, K);
      ctx.fillStyle = hatch; ctx.fillRect(x * K, y * K, K, K);
    }
    m.addSource('steep', { type: 'image', url: c.toDataURL(), coordinates: [[w, n], [e, n], [e, s], [w, s]] });
    m.addLayer({ id: 'steep', type: 'raster', source: 'steep', paint: { 'raster-fade-duration': 0 } }, 'roads');
    // Everything outside the hole's ground, dimmed.
    m.addSource('outside', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]], [[w, s], [w, n], [e, n], [e, s], [w, s]]] } } });
    m.addLayer({ id: 'outside', type: 'fill', source: 'outside', paint: { 'fill-color': '#1b2420', 'fill-opacity': 0.32 } });
    for (const id of ['setter', 'rival', 'plan', 'walked']) m.addSource(id, { type: 'geojson', data: none });
    // The friend's line is longer-dashed and blue, so it is told from the setter's by more than colour.
    m.addLayer({ id: 'rival-casing', type: 'line', source: 'rival', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#fff', 'line-width': 6, 'line-opacity': 0.85 } });
    m.addLayer({ id: 'rival', type: 'line', source: 'rival', layout: { 'line-join': 'round' }, paint: { 'line-color': '#1f5f8b', 'line-width': 3, 'line-dasharray': [3, 1.5] } });
    m.addLayer({ id: 'setter', type: 'line', source: 'setter', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#1b2420', 'line-width': 3, 'line-dasharray': [0.6, 1.8] } });
    m.addLayer({ id: 'plan-casing', type: 'line', source: 'plan', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#fff', 'line-width': 7, 'line-opacity': 0.9 } });
    m.addLayer({ id: 'plan', type: 'line', source: 'plan', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#1f4fa3', 'line-width': 3.5 } });
    m.addLayer({ id: 'walked-casing', type: 'line', source: 'walked', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#fff', 'line-width': 8 } });
    m.addLayer({ id: 'walked', type: 'line', source: 'walked', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': ['get', 'c'], 'line-width': 4.5 } });

    new Marker({ element: el('m-start', '<span>Start</span>') }).setLngLat(toLngLat(hole, hole.a)).addTo(m);
    new Marker({ element: el('m-flag', `<svg viewBox="0 0 34 44" aria-hidden="true"><path d="M8 42V4" stroke="#1b2420" stroke-width="3.2" stroke-linecap="round"/><path d="M9.5 4.5l21 8-21 8z" fill="#f2c230" stroke="#1b2420" stroke-width="2" stroke-linejoin="round"/><circle cx="8" cy="42" r="2.4" fill="#1b2420"/></svg>`), anchor: 'bottom', offset: [9, 2] }).setLngLat(toLngLat(hole, hole.b)).addTo(m);

    m.on('click', (ev) => {
      if (phase === 'walking') return;
      if (phase === 'result') { backToPlan(); return; }
      if (outOfTries) return;
      if (free >= hole.pins) { buzz(30); nudgeDock(); return; }
      const raw = toCell(hole, ev.lngLat.lng, ev.lngLat.lat);
      if (raw[0] < 1 || raw[1] < 1 || raw[0] > g.w - 2 || raw[1] > g.h - 2) return;
      addPin({ p: snapToPath(g, raw) ?? raw, beacon: -1 });
      sound.pin(); buzz(8);
    });
    grid = g;
    frame(false);
    setTimeout(() => mapEl?.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'), 50);
    ready = true;
    // For the smoke test (tools/smoke.mjs, which opens the page with ?smoke): where a cell of the hole is on the screen.
    if (import.meta.env.DEV || location.search.includes('smoke')) (window as unknown as Record<string, unknown>).__golf = { hole, pins: () => pins, dare: () => (dare ? challengeHash(hole, dare.pins) : null), at: (p: Pt) => { const q = m.project(toLngLat(hole, p)); return [q.x, q.y]; } };
  });
  onDestroy(() => { map?.remove(); map = null; });

  function frame(animate = true, also: Pt[] = [], sheet = 250) {
    if (!map) return;
    const pts = [hole.a, hole.b, ...(hole.beacons ?? []).map((b) => b.at), ...also].map((p) => toLngLat(hole, p));
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const narrow = mapEl.clientWidth < 720;
    map.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], {
      // A tall result sheet on a short phone must still leave the map room to show the line.
      padding: narrow ? { top: 170, bottom: Math.max(120, Math.min(sheet + 30, mapEl.clientHeight - 170 - 200)), left: 50, right: 50 } : { top: 130, bottom: 90, left: 460, right: 90 }, maxZoom: 15.2, duration: animate ? 500 : 0
    });
  }

  /** Puts a new pin where it lengthens the line least, so a pin can be added in the middle. */
  function addPin(pin: Pin) {
    const pts = [hole.a, ...pins.map((p) => p.p), hole.b];
    let at = pins.length, least = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
      const d = Math.hypot(pin.p[0] - pts[i][0], pin.p[1] - pts[i][1]) + Math.hypot(pin.p[0] - pts[i + 1][0], pin.p[1] - pts[i + 1][1]) - Math.hypot(pts[i][0] - pts[i + 1][0], pts[i][1] - pts[i + 1][1]);
      if (d < least) { least = d; at = i; }
    }
    pins = [...pins.slice(0, at), pin, ...pins.slice(at)];
  }
  function toggleBeacon(i: number) {
    if (phase !== 'plan' || outOfTries) return;
    if (pins.some((p) => p.beacon === i)) { pins = pins.filter((p) => p.beacon !== i); sound.lift(); }
    else { addPin({ p: hole.beacons![i].at, beacon: i }); sound.pin(); }
  }
  function undo() { if (pins.length) { pins = pins.slice(0, -1); sound.lift(); } }
  function clearPins() { pins = []; sound.lift(); }

  // Markers follow the pins. Rebuilt whole: there are never more than a handful.
  let dragging = false;
  $effect(() => {
    const g = grid, list = pins, ph = phase;
    if (!map || !g) return;
    untrack(() => {
      if (dragging) return;
      for (const mk of markers.splice(0)) mk.remove();
      (hole.beacons ?? []).forEach((b, i) => {
        const on = list.some((p) => p.beacon === i);
        const e = el(`m-beacon${on ? ' on' : ''}`, `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l9 17H3z" fill="${on ? '#f2c230' : '#fff'}" stroke="#1b2420" stroke-width="2.2" stroke-linejoin="round"/><circle cx="12" cy="14.5" r="2" fill="#1b2420"/></svg><span>${b.name}</span>`);
        e.setAttribute('role', 'button'); e.setAttribute('aria-label', `${b.name}, a beacon. ${on ? 'On your line: tap to take it off.' : 'Tap to add it to your line.'}`);
        e.addEventListener('click', (ev) => { ev.stopPropagation(); toggleBeacon(i); });
        markers.push(new Marker({ element: e, anchor: 'top', offset: [0, -12] }).setLngLat(toLngLat(hole, b.at)).addTo(map!));
      });
      let n = 0;
      list.forEach((pin, i) => {
        if (pin.beacon >= 0) return;
        n++;
        const onPath = !!snapToPath(g, pin.p);
        const e = el(`m-pin${onPath ? ' path' : ''}`, `<b>${n}</b>`);
        e.setAttribute('role', 'button'); e.setAttribute('aria-label', `Pin ${n}${onPath ? ', on a path' : ''}. Drag to move, tap to lift.`);
        const mk = new Marker({ element: e, draggable: ph === 'plan' && !outOfTries }).setLngLat(toLngLat(hole, pin.p)).addTo(map!);
        let moved = false, queued = 0;
        mk.on('dragstart', () => { dragging = true; moved = false; });
        mk.on('drag', () => {
          moved = true;
          if (queued) return;
          queued = requestAnimationFrame(() => {
            queued = 0;
            const ll = mk.getLngLat(), raw = toCell(hole, ll.lng, ll.lat);
            const p: Pt = [Math.max(1, Math.min(g.w - 2, raw[0])), Math.max(1, Math.min(g.h - 2, raw[1]))];
            const snapped = snapToPath(g, p);
            e.classList.toggle('path', !!snapped);
            pins = pins.map((q, j) => (j === i ? { p: snapped ?? p, beacon: -1 } : q));
          });
        });
        mk.on('dragend', () => { dragging = false; pins = [...pins]; sound.pin(); });
        e.addEventListener('click', (ev) => {
          ev.stopPropagation();
          if (moved || phase !== 'plan' || outOfTries) { moved = false; return; }
          pins = pins.filter((_, j) => j !== i); sound.lift();
        });
        markers.push(mk);
      });
    });
  });

  // The planned line, and a cross where it would be stopped.
  $effect(() => {
    const p = plan, ph = phase;
    if (!map || !p || !ready) return;
    src('plan')?.setData(ph === 'plan' ? line(p.w.stopped ? p.w.samples.map((s) => [s.x, s.y] as Pt) : p.line) : none);
    stopMarker?.remove(); stopMarker = null;
    if (ph === 'plan' && p.w.stopped) {
      const last = p.w.samples[p.w.samples.length - 1];
      stopMarker = new Marker({ element: el('m-stop', '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" stroke="#fff" stroke-width="7" stroke-linecap="round"/><path d="M5 5l14 14M19 5L5 19" stroke="#a83a2a" stroke-width="3.6" stroke-linecap="round"/></svg>') }).setLngLat(toLngLat(hole, [last.x, last.y])).addTo(map);
    }
  });
  $effect(() => {
    if (!map || !ready || !grid) return;
    src('setter')?.setData(showSetter ? line(expand(grid, [hole.a, ...hole.ref.pins, hole.b])) : none);
  });
  $effect(() => {
    if (!map || !ready) return;
    src('rival')?.setData(showRival && rivalWalk && phase === 'result' ? line(rivalWalk.line) : none);
  });

  let dockShake = $state(false);
  function nudgeDock() { dockShake = true; setTimeout(() => (dockShake = false), 400); }

  // ---- walking it ---------------------------------------------------------------------------
  const HARD = ['#3f8f5a', '#d99a00', '#c04a34'];
  let stopWalk: (() => void) | null = null;
  async function walkIt() {
    if (!grid || !canWalk || !map) return;
    const r = play(grid, rules, pins.map((p) => p.p));
    if (r.outcome !== 'home') return; // the plan already said so; this is a guard
    phase = 'walking'; showSetter = false; clock = 0; energyLeft = 1;
    src('plan')?.setData(none);
    walker?.remove();
    walker = new Marker({ element: el('m-walker') }).setLngLat(toLngLat(hole, hole.a)).addTo(map);
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dur = still ? 0 : Math.max(2200, Math.min(4200, 1800 + r.min * 25));
    const feats: { type: 'Feature'; properties: { c: string }; geometry: { type: 'LineString'; coordinates: [number, number][] } }[] = [];
    let drawn = 0;
    const drawTo = (k: number) => {
      for (; drawn < k; drawn++) {
        const a = r.samples[drawn], b = r.samples[drawn + 1], c = HARD[b.hard], last = feats[feats.length - 1];
        if (last && last.properties.c === c) last.geometry.coordinates.push(toLngLat(hole, [b.x, b.y]));
        else feats.push({ type: 'Feature', properties: { c }, geometry: { type: 'LineString', coordinates: [toLngLat(hole, [a.x, a.y]), toLngLat(hole, [b.x, b.y])] } });
      }
      src('walked')?.setData({ type: 'FeatureCollection', features: feats });
    };
    await new Promise<void>((done) => {
      const t0 = performance.now();
      let skipped = false;
      stopWalk = () => { skipped = true; };
      const step = (now: number) => {
        const f = dur && !skipped ? Math.min(1, (now - t0) / dur) : 1, at = f * r.min;
        let i = r.samples.findIndex((s) => s.min >= at); if (i < 0) i = r.samples.length - 1;
        walker?.setLngLat(toLngLat(hole, [r.samples[i].x, r.samples[i].y]));
        clock = at;
        if (hole.budget) energyLeft = Math.max(0, 1 - r.samples[i].effort / hole.budget);
        drawTo(i);
        if (f < 1) requestAnimationFrame(step); else done();
      };
      requestAnimationFrame(step);
    });
    stopWalk = null;
    const gr = grade(r.min, hole.ref.min);
    newBest = !best || r.min < best.min - 1e-6;
    recordBest(hole.id, r.min, gr, pins.map((p) => p.p));
    result = r; resultGrade = gr; phase = 'result';
    // Make room for the taller result sheet, with the whole walk in view.
    await tick();
    frame(true, r.samples.filter((_, k) => k % 6 === 0).map((s) => [s.x, s.y] as Pt), document.querySelector('.dock.result')?.clientHeight ?? 420);
    sound.home(starsOf(gr)); buzz(starsOf(gr) === 3 ? 60 : 25);
    onwalk?.(r.min, gr);
  }
  function backToPlan() {
    if (phase !== 'result') return;
    phase = 'plan'; result = null; showSetter = false; showRival = false;
    frame();
    walker?.remove(); walker = null;
    src('walked')?.setData(none);
  }
  const use = $derived(!plan || !hole.budget ? 0 : phase === 'walking' ? 1 - energyLeft : Math.min(1.25, plan.w.effort / hole.budget));
  /** The walk against the setter, in words. Seconds count here: a minute is a long way on a short hole. */
  const behind = $derived.by(() => {
    if (!result) return '';
    const d = Math.round((result.min - hole.ref.min) * 60), mins = Math.floor(Math.abs(d) / 60), secs = Math.abs(d) % 60;
    if (Math.abs(d) < 2) return 'level with the course setter';
    return `${mins ? `${mins} min ` : ''}${secs ? `${secs} s ` : ''}${d < 0 ? 'ahead of' : 'behind'} the course setter`;
  });
  /** A lead in words: to the second when it is short, as the clock is read when it is long. */
  const gap = (seconds: number) => { const a = Math.abs(seconds), m = Math.floor(a / 60), s = a % 60; return a >= 600 ? fmtTime(a / 60) : `${m ? `${m} min ` : ''}${s || !m ? `${s} s` : ''}`.trim(); };
  /** The walk against the friend's, in words. */
  const vsRival = $derived.by(() => {
    if (!result || !rivalWalk) return '';
    const d = Math.round((result.min - rivalWalk.min) * 60);
    if (Math.abs(d) < 2) return `Level with your friend, who took ${fmtTime(rivalWalk.min)}.`;
    return d < 0 ? `You beat your friend's ${fmtTime(rivalWalk.min)} by ${gap(d)}.` : `Your friend took ${fmtTime(rivalWalk.min)}: ${gap(d)} faster than you.`;
  });
  const triesLeft = $derived(triesAllowed === undefined ? null : Math.max(0, triesAllowed - triesUsed));
</script>

<div class="map" bind:this={mapEl}></div>

<header class="top">
  <button class="round" onclick={onback} aria-label="Back">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
  </button>
  <div class="title">
    <p class="label">{label}</p>
    <h1>{hole.title}</h1>
    <p class="about">{hole.about}</p>
  </div>
  <div class="par">
    {#if phase === 'walking'}
      <span class="num big">{fmtTime(clock)}</span><span class="small">on the clock</span>
    {:else}
      <span class="num big">{fmtTime(hole.par)}</span><span class="small">par</span>
    {/if}
  </div>
</header>

{#if phase !== 'result'}
  <section class={{ dock: true, shake: dockShake }} aria-live="polite">
    {#if rival && grid && phase === 'plan'}
      <p class="rival">{#if rivalWalk}Your friend walked this in <b class="num">{fmtTime(rivalWalk.min)}</b>. Their line shows once you have walked yours.{:else}This challenge did not arrive whole, so there is no time to beat. The hole is still yours to play.{/if}</p>
    {/if}
    <p class={{ hint: true, warn: !!plan && (!!plan.w.stopped || plan.over || !!plan.missed) }}>{hint}</p>
    <div class="meters">
      <div class="pips" aria-label="{free} of {hole.pins} pins placed">
        {#each Array(hole.pins) as _, i}<i class={{ used: i < free }}></i>{/each}
        <span>{hole.pins - free} {hole.pins - free === 1 ? 'pin' : 'pins'} left</span>
      </div>
      {#if plan && !plan.w.stopped}
        <span class="fact"><b class="num">{fmtDist(plan.w.m)}</b> long</span>
        <span class="fact"><b class="num">{Math.round(plan.w.up / 10) * 10} m</b> up</span>
      {/if}
    </div>
    {#if hole.budget && plan}
      <div class={{ energy: true, over: plan.over && phase === 'plan' }}>
        <div class="bar"><div style:width="{Math.min(100, use * 100)}%"></div></div>
        <span>{phase === 'walking' ? `${Math.round(energyLeft * 100)}% energy left` : plan.w.stopped ? 'Energy' : `This line uses ${Math.round(use * 100)}% of your energy`}</span>
      </div>
    {/if}
    <div class="actions">
      {#if phase === 'walking'}
        <button class="btn btn-wide" onclick={() => stopWalk?.()}>Skip to the flag</button>
      {:else}
        <button class="btn" onclick={undo} disabled={!pins.length}>Undo</button>
        <button class="btn" onclick={clearPins} disabled={!pins.length}>Clear</button>
        <button class="btn btn-primary go" onclick={walkIt} disabled={!canWalk}>
          Walk it{#if triesLeft !== null}<span class="left">{triesLeft} left</span>{/if}
        </button>
      {/if}
    </div>
  </section>
{:else if result && resultGrade}
  <section class="dock result" aria-live="polite">
    <div class="verdict">
      <div>
        <h2>{GRADE_NAME[resultGrade]}</h2>
        <p><b class="num">{fmtTime(result.min)}</b>, {behind}{#if newBest && best}. Your best here.{/if}</p>
        {#if vsRival}<p class="vs">{vsRival}</p>{/if}
      </div>
      <span class="bigstars"><Stars n={starsOf(resultGrade)} /></span>
    </div>
    <Profile samples={result.samples} />
    <p class="facts">
      <span><b class="num">{fmtDist(result.m)}</b> walked</span>
      <span><b class="num">{Math.round(result.up / 10) * 10} m</b> climbed</span>
      <span>par <b class="num">{fmtTime(hole.par)}</b></span>
    </p>
    {#if rivalWalk}
      <div class="shows">
        <span>Show</span>
        <label class="setter"><input type="checkbox" bind:checked={showRival} /> {"your friend's line"}</label>
        <label class="setter"><input type="checkbox" bind:checked={showSetter} /> {"the setter's line"}</label>
      </div>
    {:else}
      <label class="setter"><input type="checkbox" bind:checked={showSetter} /> Show the course setter's line</label>
    {/if}
    <p class="more">
      {#if dare}<button class="link" onclick={challenge}>{dared ? 'Copied, ready to send' : rivalWalk ? 'Send your line back' : 'Challenge a friend'}</button>{/if}
      <a class="link" href={onSpoorsny} target="_blank" rel="noopener" aria-label="See {hole.title} on Spoorsny">See this place on Spoorsny</a>
    </p>
    <div class="actions">
      {#if triesLeft === null || triesLeft > 0}
        <button class="btn" onclick={backToPlan}>Change the line{#if triesLeft !== null}<span class="left">{triesLeft} left</span>{/if}</button>
      {/if}
      {@render extra?.()}
      <button class="btn btn-primary go" onclick={onnext}>{nextLabel}</button>
    </div>
  </section>
{/if}

<style>
  .map { position: fixed; inset: 0; background: #e9e8e0; }
  .top { position: fixed; top: 0; left: 0; right: 0; z-index: 3; display: flex; align-items: flex-start; gap: 10px; padding: max(10px, env(safe-area-inset-top)) 12px 26px; pointer-events: none;
    background: linear-gradient(to bottom, rgb(246 246 242 / 0.96) 55%, rgb(246 246 242 / 0)); }
  .top > * { pointer-events: auto; }
  .round { flex: none; width: 44px; height: 44px; border-radius: 50%; border: 0; background: #fff; box-shadow: 0 1px 6px rgb(12 20 16 / 0.25); display: grid; place-items: center; cursor: pointer; }
  .round svg { width: 22px; height: 22px; }
  .title { flex: 1; min-width: 0; }
  .title h1 { font-size: clamp(1.3rem, 5vw, 1.7rem); overflow-wrap: anywhere; }
  .label, .about { font-size: 0.86rem; color: var(--muted); }
  .par { flex: none; text-align: right; display: flex; flex-direction: column; line-height: 1; padding-top: 2px; margin-right: 36px; }
  .par .big { font-size: 1.3rem; }
  .small { font-size: 0.78rem; color: var(--muted); margin-top: 3px; }

  .dock { position: fixed; z-index: 4; left: 0; right: 0; bottom: 0; background: var(--paper); border-radius: 18px 18px 0 0; box-shadow: var(--shadow);
    padding: 14px 14px max(14px, env(safe-area-inset-bottom)); display: grid; gap: 10px; }
  @media (min-width: 720px) { .dock { left: 16px; right: auto; bottom: 16px; width: 400px; border-radius: 18px; } }
  .dock.shake { animation: shake 0.35s; }
  @keyframes shake { 25% { transform: translateX(-5px); } 75% { transform: translateX(5px); } }
  .hint { font-size: 0.95rem; min-height: 2.7em; }
  .hint.warn { color: var(--stop); font-weight: 600; }
  .meters { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; font-size: 0.88rem; color: var(--muted); }
  .pips { display: flex; align-items: center; gap: 5px; }
  .pips i { width: 13px; height: 13px; border-radius: 50%; border: 2px solid var(--ink); background: transparent; }
  .pips i.used { background: var(--ink); }
  .pips span { margin-left: 4px; }
  .fact b { color: var(--ink); }
  .energy { display: grid; gap: 4px; font-size: 0.82rem; color: var(--muted); }
  .energy .bar { height: 10px; border-radius: 5px; background: var(--raised); overflow: hidden; }
  .energy .bar div { height: 100%; background: var(--mark); transition: width 120ms linear; }
  .energy.over { color: var(--stop); font-weight: 600; }
  .energy.over .bar div { background: var(--stop); }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .actions .go { flex: 1; min-width: 9rem; }
  .left { font-weight: 500; font-size: 0.82rem; opacity: 0.85; }

  .verdict { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }
  .verdict h2 { font-size: 1.9rem; }
  .verdict p { color: var(--muted); }
  .verdict p b { color: var(--ink); font-size: 1.1rem; }
  .bigstars { font-size: 1.9rem; }
  .facts { display: flex; gap: 16px; flex-wrap: wrap; font-size: 0.88rem; color: var(--muted); }
  .facts b { color: var(--ink); }
  .setter { display: flex; align-items: center; gap: 8px; font-size: 0.92rem; min-height: 32px; }
  .setter input { width: 20px; height: 20px; accent-color: var(--green); }
  .rival { font-size: 0.92rem; padding: 8px 12px; border-radius: 10px; background: var(--raised); }
  .vs { margin-top: 2px; }
  .shows { display: flex; flex-wrap: wrap; align-items: center; gap: 0 16px; font-size: 0.92rem; }
  .dock.result { max-height: calc(100dvh - 150px); overflow-y: auto; }
  .more { display: flex; flex-wrap: wrap; gap: 0 20px; margin: -4px 0; }
  .link { display: inline-flex; align-items: center; min-height: 44px; padding: 0; border: 0; background: none; color: var(--green); font-weight: 600; font-size: 0.95rem; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }

  /* Markers are made in script, so their styles are global. */
  :global(.m-start), :global(.m-flag), :global(.m-walker) { pointer-events: none; }
  :global(.m-start) { width: 22px; height: 22px; border-radius: 50%; background: var(--green); border: 3.5px solid #fff; box-shadow: 0 1px 5px rgb(0 0 0 / 0.5); }
  :global(.m-start span) { position: absolute; top: 22px; left: 50%; transform: translateX(-50%); font: 600 12px system-ui; color: var(--ink); text-shadow: 0 0 3px #fff, 0 0 3px #fff, 0 0 3px #fff; }
  :global(.m-flag svg) { width: 34px; height: 44px; filter: drop-shadow(0 1px 2px rgb(0 0 0 / 0.4)); display: block; }
  :global(.m-pin) { width: 34px; height: 34px; border-radius: 50%; background: #fff; border: 3px solid #1f4fa3; box-shadow: 0 2px 6px rgb(0 0 0 / 0.4); display: grid; place-items: center; cursor: grab; touch-action: none; }
  :global(.m-pin::after) { content: ''; position: absolute; inset: -9px; border-radius: 50%; }
  :global(.m-pin b) { font: 700 15px/1 system-ui, sans-serif; color: #1f4fa3; }
  :global(.m-pin.path) { background: var(--mark); border-color: var(--ink); }
  :global(.m-pin.path b) { color: var(--ink); }
  :global(.m-beacon) { display: flex; flex-direction: column; align-items: center; cursor: pointer; }
  :global(.m-beacon svg) { width: 30px; height: 30px; filter: drop-shadow(0 1px 2px rgb(0 0 0 / 0.4)); }
  :global(.m-beacon span) { font: 600 12px system-ui; color: var(--ink); text-shadow: 0 0 3px #fff, 0 0 3px #fff, 0 0 3px #fff; white-space: nowrap; }
  :global(.m-stop svg) { width: 26px; height: 26px; display: block; }
  :global(.m-walker) { width: 18px; height: 18px; border-radius: 50%; background: var(--ink); border: 3.5px solid var(--mark); box-shadow: 0 1px 5px rgb(0 0 0 / 0.5); }
</style>
