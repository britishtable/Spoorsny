<script lang="ts">
  import 'maplibre-gl/dist/maplibre-gl.css';
  import { onMount, onDestroy, untrack } from 'svelte';
  import { Map as MapLibre, Marker, ScaleControl, addProtocol, setWorkerUrl } from 'maplibre-gl';
  import { Protocol } from 'pmtiles';
  import type { Question } from '../content/types';
  import { at, isDone, lengthOf, LEVELS, pointsFor, type P } from '../engine/rules';
  import { pageOf, regionLabel, type Line } from '../lib/content';
  import { mapStyle } from '../lib/mapstyle';
  import { distanceWords, km, LETTERS, metres, STYLES } from '../lib/words';
  import { buzz, sound } from '../lib/sound';
  import LineSample from './LineSample.svelte';
  import Profile from './Profile.svelte';

  interface Props {
    q: Question;
    lines: Line[];
    /** "Daily round 12, 3 of 5", or "Practice, Cederberg". */
    label: string;
    /** Picks already made here, when a round is taken up again. */
    before?: number[];
    onpick: (picks: number[]) => void;
    nextLabel: string;
    onnext: () => void;
  }
  let { q, lines, label, before = [], onpick, nextLabel, onnext }: Props = $props();

  // The page makes a new Play for each question, so what it starts from never changes under it.
  let picks = $state.raw<number[]>(untrack(() => before));
  let chosen = $state<number | null>(null);
  let along = $state<number | null>(null);
  let mapGone = $state(false);
  let ready = $state(false);
  const done = $derived(isDone(picks, q.answer));
  const points = $derived(pointsFor(picks, q.answer));
  const right = $derived(lines[q.answer]);
  /** The line in the light: the right one once it is known, the one being tried until then. */
  const lit = $derived(done ? q.answer : chosen);
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const said = $derived.by(() => {
    if (along !== null) {
      const z = metres(at(right.path, along)[3]), where = `${km(along)} along, ${z} high.`;
      if (done || chosen === null) return where + (done ? '' : ' Pick a line to walk it on the map too.');
      return along > lengthOf(lines[chosen].path) + 50 ? `${where} Line ${LETTERS[chosen]} has already ended.` : where;
    }
    if (picks.length) return `Not ${LETTERS[picks[0]]}. Have another look: one more pick.`;
    if (chosen === null) return 'Tap a line on the map, or a letter here.';
    return `Slide a finger along the profile to walk line ${LETTERS[chosen]}.`;
  });

  function choose(i: number) {
    if (done || picks.includes(i)) return;
    chosen = i; sound.pick(); buzz(8);
  }
  function answer() {
    if (chosen === null || done) return;
    picks = [...picks, chosen];
    onpick(picks);
    chosen = null; along = null;
    if (!done) { sound.no(); buzz(30); return; }
    if (points) sound.yes(points); else sound.no();
    reveal();
  }

  // ---- the walk along the right line ---------------------------------------------------------
  let walking = 0;
  function reveal() {
    frame([q.answer]);
    if (still) return;
    const total = lengthOf(right.path), t0 = performance.now() + 500, dur = 4200;
    const step = (now: number) => {
      along = Math.max(0, Math.min(1, (now - t0) / dur)) * total;
      if (now - t0 < dur) walking = requestAnimationFrame(step);
    };
    walking = requestAnimationFrame(step);
  }
  function slide(m: number) { cancelAnimationFrame(walking); along = m; }

  // ---- the map -------------------------------------------------------------------------------
  let mapEl: HTMLDivElement;
  let map: MapLibre | null = null;
  let walker: Marker | null = null;
  const letters: HTMLElement[] = [], ends: HTMLElement[] = [];
  const lngLat = (p: P): [number, number] => [p[0], p[1]];

  function frame(which: number[], animate = true) {
    const pts = which.flatMap((i) => lines[i].path), xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    map?.fitBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: { top: 48, bottom: 46, left: 34, right: 34 }, maxZoom: 15, duration: animate && !still ? 700 : 0 });
  }

  /** A small arrowhead, pointing the way the line is walked. */
  function arrow(): ImageData {
    const c = document.createElement('canvas'); c.width = c.height = 30;
    const x = c.getContext('2d')!;
    // Open and long in the arms: a filled triangle this small reads as pointing three ways.
    x.beginPath(); x.moveTo(9, 4); x.lineTo(21, 15); x.lineTo(9, 26);
    x.lineJoin = x.lineCap = 'round';
    x.lineWidth = 8; x.strokeStyle = '#1b2420'; x.stroke(); x.lineWidth = 4; x.strokeStyle = '#fff'; x.stroke();
    return x.getImageData(0, 0, 30, 30);
  }

  onMount(() => {
    setWorkerUrl(`${import.meta.env.BASE_URL}maplibre/maplibre-gl-worker.mjs`);
    addProtocol('pmtiles', new Protocol().tile);
    const m = map = new MapLibre({
      container: mapEl, style: mapStyle(q.region), attributionControl: false,
      dragRotate: false, pitchWithRotate: false, touchPitch: false, maxZoom: 16
    });
    m.touchZoomRotate.disableRotation();
    m.addControl(new ScaleControl({ maxWidth: 90, unit: 'metric' }), 'bottom-left');
    frame(lines.map((_, i) => i), false);
    // With no map to be had, the lines, the letters and the scale are still there to play with.
    let drawn = false;
    m.on('sourcedata', (e) => { if (e.tile && !['lines'].includes(e.sourceId)) { drawn = true; mapGone = false; } });
    m.on('error', (e) => { if (!drawn) mapGone = true; if (import.meta.env.DEV) console.warn(e.error?.message); });
    m.once('style.load', () => {
      m.addImage('arrow', arrow(), { pixelRatio: 2 });
      m.addSource('lines', { type: 'geojson', data: { type: 'FeatureCollection', features: lines.map((l, i) => ({ type: 'Feature', properties: { i }, geometry: { type: 'LineString', coordinates: l.path.map(lngLat) } })) } });
      lines.forEach((_, i) => {
        const base = { source: 'lines', filter: ['==', ['get', 'i'], i] as ['==', ['get', string], number] };
        m.addLayer({ id: `case-${i}`, type: 'line', ...base, layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': '#fff', 'line-width': 8 } });
        m.addLayer({ id: `line-${i}`, type: 'line', ...base, layout: { 'line-join': 'round' }, paint: { 'line-color': STYLES[i].color, 'line-width': 4.5, ...(STYLES[i].dash ? { 'line-dasharray': [...STYLES[i].dash!] } : {}) } });
        m.addLayer({ id: `way-${i}`, type: 'symbol', ...base, layout: { 'symbol-placement': 'line', 'symbol-spacing': 70, 'icon-image': 'arrow', 'icon-size': 1, 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true } });
      });
      ready = true;
    });
    lines.forEach((l, i) => {
      const e = document.createElement('div');
      e.className = 'm-end'; e.style.borderColor = STYLES[i].color;
      ends.push(e);
      new Marker({ element: e }).setLngLat(lngLat(l.path[l.path.length - 1])).addTo(m);
    });
    lines.forEach((l, i) => {
      const e = document.createElement('div');
      e.className = 'm-letter'; e.textContent = LETTERS[i]; e.style.setProperty('--c', STYLES[i].color);
      e.addEventListener('click', (ev) => { ev.stopPropagation(); choose(i); });
      letters.push(e);
      // The buttons below say the same to a screen reader, so the map's letters stay out of its way.
      new Marker({ element: e }).setLngLat(lngLat(l.path[0])).addTo(m);
      e.removeAttribute('role'); e.removeAttribute('tabindex'); e.setAttribute('aria-hidden', 'true');
    });
    // A tap near a line picks it: the nearest within a finger's width.
    m.on('click', (ev) => {
      let best = 26, who = -1;
      lines.forEach((l, i) => {
        if (picks.includes(i)) return;
        let a = m.project(lngLat(l.path[0]));
        for (const p of l.path) {
          const b = m.project(lngLat(p)), dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
          const t = l2 ? Math.max(0, Math.min(1, ((ev.point.x - a.x) * dx + (ev.point.y - a.y) * dy) / l2)) : 0;
          const d = Math.hypot(ev.point.x - a.x - t * dx, ev.point.y - a.y - t * dy);
          if (d < best) { best = d; who = i; }
          a = b;
        }
      });
      if (who >= 0) choose(who);
    });
    // A bigger or smaller sheet changes the room there is: frame the lines again when it settles.
    const fit = new ResizeObserver(() => { m.resize(); frame(done ? [q.answer] : lines.map((_, i) => i), false); });
    fit.observe(mapEl);
    // For the smoke test (tools/smoke.mjs, which opens the page with ?smoke).
    if (location.search.includes('smoke')) (window as unknown as Record<string, unknown>).__which = { q, lines, map: m };
    return () => fit.disconnect();
  });
  onDestroy(() => { cancelAnimationFrame(walking); map?.remove(); map = null; });

  $effect(() => {
    const on = lit, out = picks, over = done;
    if (!map) return;
    lines.forEach((_, i) => {
      const faded = i !== on && (over || out.includes(i));
      letters[i]?.classList.toggle('faded', faded); letters[i]?.classList.toggle('lit', i === on);
      ends[i]?.classList.toggle('faded', faded);
      if (!ready || !map) return;
      const o = faded ? 0.25 : 1;
      map.setPaintProperty(`case-${i}`, 'line-color', i === on ? '#f2c230' : '#fff');
      map.setPaintProperty(`case-${i}`, 'line-width', i === on ? 13 : 8);
      map.setPaintProperty(`case-${i}`, 'line-opacity', o);
      map.setPaintProperty(`line-${i}`, 'line-opacity', o);
      map.setLayoutProperty(`way-${i}`, 'visibility', faded ? 'none' : 'visible');
    });
    if (ready && on !== null) for (const l of ['case', 'line', 'way']) map.moveLayer(`${l}-${on}`);
  });
  $effect(() => {
    const m = along, i = lit;
    if (!map) return;
    if (m === null || i === null) { walker?.remove(); walker = null; return; }
    const p = lngLat(at(lines[i].path, m));
    if (walker) { walker.setLngLat(p); return; }
    const e = document.createElement('div'); e.className = 'm-walker';
    walker = new Marker({ element: e }).setLngLat(p).addTo(map);
  });
</script>

<div class="screen">
  <header>
    <a class="back" href="#/" aria-label="Back to the start page">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" /></svg>
    </a>
    <div>
      <h1>{done ? right.title : 'Which route is this?'}</h1>
      <p class="muted">{label}. {regionLabel(q.region)}, {LEVELS[q.level - 1].toLowerCase()}</p>
    </div>
  </header>

  <div class="mapbox">
    <div class="map" bind:this={mapEl}></div>
    <p class="key" aria-hidden="true"><b>A</b> start <i></i> end</p>
    <!-- Written out rather than in MapLibre's own box, which opens over the lines and the scale on a phone. -->
    <p class="by"><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>, Copernicus DEM</p>
    {#if mapGone}<p class="gone">The map did not load, but the lines are here to play with.</p>{/if}
  </div>

  <section class="dock">
    <Profile path={right.path} {along} onslide={slide} />
    {#if !done}
      <p class="said" aria-live="polite">{said}</p>
      <div class="choices" role="group" aria-label="The four lines">
        {#each lines as _, i}
          <button aria-pressed={chosen === i} disabled={picks.includes(i)} onclick={() => choose(i)} aria-label="Line {LETTERS[i]}{picks.includes(i) ? ', not this one' : ''}">
            <b>{LETTERS[i]}</b>
            {#if picks.includes(i)}<span class="no">not this</span>{:else}<LineSample {i} />{/if}
          </button>
        {/each}
      </div>
      <button class="btn btn-primary btn-wide" disabled={chosen === null} onclick={answer}>{chosen === null ? 'Pick a line' : `It's ${LETTERS[chosen]}`}</button>
    {:else}
      <div class="told">
        <p aria-live="polite"><b>{points === 2 ? `Yes, ${LETTERS[q.answer]}, first time.` : points === 1 ? `Yes, ${LETTERS[q.answer]}, second time.` : `It was ${LETTERS[q.answer]}.`}</b>
          <span class="muted">{points ? `${points} ${points === 1 ? 'point' : 'points'}` : 'No points this time'}</span></p>
        <p>{distanceWords(right)}, <span class="nb">{metres(right.up)} up</span>{#if !right.back}, <span class="nb">{metres(right.down)} down</span>{/if}.{#if right.back} The profile is the way out.{/if}</p>
        <details>
          <summary>The other three lines</summary>
          <ul>
            {#each lines as l, i}
              {#if i !== q.answer}<li><b>{LETTERS[i]}</b> <span><a href={pageOf(l)} target="_blank" rel="noopener">{l.title}</a>, <span class="muted">{distanceWords(l)}, {metres(l.up)} up</span></span></li>{/if}
            {/each}
          </ul>
        </details>
        {#if right.mm}<p class="credit muted">Route from <a href={right.mm} target="_blank" rel="noopener">Mountain Meanders</a>, CC BY-SA 2.5 ZA.</p>{/if}
      </div>
      <div class="actions">
        <a class="btn" href={pageOf(right)} target="_blank" rel="noopener">Open this route on Spoorsny</a>
        <button class="btn btn-primary" onclick={onnext}>{nextLabel}</button>
      </div>
    {/if}
  </section>
</div>

<style>
  .screen { position: fixed; inset: 0; display: flex; flex-direction: column; }
  header { flex: none; display: flex; align-items: center; gap: 8px; padding: max(6px, env(safe-area-inset-top)) 12px 6px 4px; background: var(--paper); }
  header > div { min-width: 0; }
  header p { font-size: 0.82rem; line-height: 1.3; }
  h1 { font-size: 1.2rem; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .back { flex: none; width: 48px; height: 48px; display: grid; place-items: center; color: var(--ink); border-radius: 50%; }
  .back svg { width: 24px; height: 24px; }
  .mapbox { position: relative; flex: 1; min-height: 150px; }
  .map { position: absolute; inset: 0; background: #f3f2ec; }
  .key { position: absolute; top: 8px; left: 8px; display: flex; align-items: center; gap: 5px; font-size: 0.76rem; padding: 3px 9px 3px 4px; border-radius: 999px; background: rgb(246 246 242 / 0.9); pointer-events: none; }
  .key b { width: 18px; height: 18px; border-radius: 50%; background: var(--ink); color: #fff; display: grid; place-items: center; font-size: 0.68rem; }
  .key i { width: 10px; height: 10px; margin-left: 5px; background: #fff; border: 2.5px solid var(--ink); }
  .by { position: absolute; right: 0; bottom: 0; font-size: 0.68rem; line-height: 1.3; padding: 2px 6px; background: rgb(246 246 242 / 0.85); border-radius: 6px 0 0 0; }
  .by a { color: var(--ink); }
  .gone { position: absolute; bottom: 34px; left: 8px; right: 8px; text-align: center; font-size: 0.84rem; padding: 4px 8px; border-radius: 8px; background: rgb(246 246 242 / 0.92); }

  .dock { flex: none; background: var(--paper); box-shadow: var(--shadow); z-index: 2; padding: 10px 12px max(12px, env(safe-area-inset-bottom)); display: grid; gap: 8px; max-height: 66vh; overflow-y: auto; }
  .said { font-size: 0.92rem; min-height: 1.45em; }
  .choices { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
  .choices button { min-height: 56px; border: 2px solid var(--line); border-radius: 12px; background: #fff; display: grid; place-items: center; align-content: center; gap: 4px; padding: 4px; cursor: pointer; }
  .choices b { font-size: 1.1rem; line-height: 1; }
  .choices button[aria-pressed='true'] { border-color: var(--ink); background: var(--mark); box-shadow: inset 0 0 0 1px var(--ink); }
  .choices button[aria-pressed='true'] :global(svg) { background: #fff; border-radius: 3px; }
  .choices button:disabled { cursor: default; background: var(--raised); color: var(--muted); }
  .choices button:disabled b { text-decoration: line-through; }
  .no { font-size: 0.74rem; line-height: 1; }

  .told { display: grid; gap: 4px; }
  .nb { white-space: nowrap; }
  .credit { font-size: 0.8rem; }
  summary { min-height: 40px; display: flex; align-items: center; cursor: pointer; color: var(--green); font-weight: 600; font-size: 0.92rem; }
  summary::before { content: '+'; width: 1.1em; font-weight: 700; }
  details[open] summary::before { content: '–'; }
  ul { list-style: none; margin: 0 0 4px; padding: 0; font-size: 0.92rem; }
  li { display: flex; gap: 10px; align-items: baseline; padding: 6px 0; }
  .actions { display: flex; flex-direction: column; gap: 8px; }

  @media (min-width: 800px), (orientation: landscape) and (max-height: 560px) {
    .screen { display: grid; grid-template: auto 1fr / minmax(320px, 420px) 1fr; }
    .mapbox { grid-column: 2; grid-row: 1 / 3; }
    .dock { max-height: none; align-content: start; box-shadow: none; padding: 12px 16px; }
  }

  /* Markers are made in script, so their styles are global. */
  :global(.m-letter) { width: 28px; height: 28px; border-radius: 50%; background: var(--c); color: #fff; border: 2.5px solid #fff; box-shadow: 0 1px 5px rgb(0 0 0 / 0.5); display: grid; place-items: center; font: 700 14px/1 system-ui, sans-serif; cursor: pointer; z-index: 2; }
  :global(.m-letter::after) { content: ''; position: absolute; inset: -12px; border-radius: 50%; }
  :global(.m-letter.lit) { border-color: var(--mark); z-index: 3; }
  :global(.m-end) { width: 13px; height: 13px; background: #fff; border: 3px solid; box-shadow: 0 0 0 1.5px #fff; pointer-events: none; z-index: 1; }
  :global(.m-letter.faded), :global(.m-end.faded) { opacity: 0.35 !important; }
  :global(.m-walker) { width: 20px; height: 20px; border-radius: 50%; background: var(--ink); border: 4px solid var(--mark); box-shadow: 0 1px 5px rgb(0 0 0 / 0.5); pointer-events: none; z-index: 4; }
</style>
