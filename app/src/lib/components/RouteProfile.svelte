<script lang="ts">
  /**
   * The shape of the walk: distance along the bottom, height up the side, and a
   * marker that follows the cursor.
   *
   * On an out-and-back route this is not a nicety — the line covers the same
   * ground twice, so the direction arrows cancel out and this marker is the
   * only thing that shows which way round the walk goes.
   *
   * Inline SVG rather than a charting library: one path, two axes and a marker
   * do not justify a dependency, and this way the colours are the map's own
   * (the same terracotta accent as the route pins, the same ink as the
   * line-icon halo).
   */
  import { elevationAt, joinedProfile, totalAscentM, type Point3 } from '$lib/map/profile';

  let {
    coords = [],
    /** The line as the stretches it was walked in, where there are gaps between them that were not. */
    stretches = [coords],
    onscrub,
    /** Where the hiker is, in metres along the line, or null. Not the scrub marker: that follows a finger. */
    positionM = null,
    /** The climb, where it is known better than from the line drawn. */
    climbM = null
  }: {
    coords?: Point3[];
    stretches?: Point3[][];
    onscrub?: (distanceM: number | null) => void;
    positionM?: number | null;
    climbM?: number | null;
  } = $props();

  const WIDTH = 640;
  const HEIGHT = 140;
  // The height labels are page text in a column of their own (below), so the plot needs no room for them.
  const PAD = { top: 8, right: 8, bottom: 18, left: 8 };

  let joined = $derived(joinedProfile(stretches));
  let points = $derived(joined.points);
  let totalM = $derived(joined.totalM);
  let lowest = $derived(points.length ? Math.min(...points.map((p) => p.elevationM)) : 0);
  let highest = $derived(points.length ? Math.max(...points.map((p) => p.elevationM)) : 0);
  // Cumulative ascent, not elevation range: a line that climbs, descends and
  // climbs again must not collapse to a single max-minus-min figure. Null
  // when no coordinate carries a height — guarded here even though the
  // {#if points.length} below already implies at least one does, because
  // that invariant belongs to profile.ts, not to this component's memory of it.
  // Rounded here, not just left to totalAscentM: the DEM sample is a float,
  // and an unrounded value ("≈ 380.59999999999997 m") both looks broken and
  // breaks the honesty constraint that ascent is never shown to more
  // precision than a whole metre (the route's line stats are rounded at build time
  // from the same source).
  let climb = $derived.by(() => {
    if (climbM !== null) return Math.round(climbM);
    const raw = stretches.map(totalAscentM).filter((up) => up !== null);
    return raw.length ? Math.round(raw.reduce((sum, up) => sum + up, 0)) : null;
  });
  let marker = $state<number | null>(null);

  const plotW = WIDTH - PAD.left - PAD.right;
  const plotH = HEIGHT - PAD.top - PAD.bottom;

  const x = (distanceM: number) => PAD.left + (totalM ? (distanceM / totalM) * plotW : 0);
  const y = (elevationM: number) => {
    const span = highest - lowest || 1;
    return PAD.top + plotH - ((elevationM - lowest) / span) * plotH;
  };

  let line = $derived(
    points
      .map((p, i) => `${i ? 'L' : 'M'}${x(p.distanceM).toFixed(1)} ${y(p.elevationM).toFixed(1)}`)
      .join(' ')
  );

  function report(distanceM: number | null): void {
    marker = distanceM;
    onscrub?.(distanceM);
  }

  function fromPointer(event: PointerEvent): void {
    if (!(event.currentTarget instanceof SVGSVGElement)) return;
    const box = event.currentTarget.getBoundingClientRect();
    // jsdom reports a zero-width box; guard so the component is testable.
    const usable = box.width || WIDTH;
    const fraction = (((event.clientX - box.left) / usable) * WIDTH - PAD.left) / plotW;
    report(Math.min(Math.max(fraction, 0), 1) * totalM);
  }

  function step(event: KeyboardEvent): void {
    const delta = totalM / 40;
    if (event.key === 'ArrowRight') report(Math.min((marker ?? 0) + delta, totalM));
    else if (event.key === 'ArrowLeft') report(Math.max((marker ?? 0) - delta, 0));
    else return;
    event.preventDefault();
  }

  // Nearest sampled point to the marker distance, for the dot on the line and
  // the elevation read out in the caption — not an interpolation, since the
  // underlying samples are themselves an approximation.
  let markerPoint = $derived.by(() => {
    if (marker === null || !points.length) return null;
    let nearest = points[0];
    for (const p of points) {
      if (Math.abs(p.distanceM - marker) < Math.abs(nearest.distanceM - marker)) nearest = p;
    }
    return nearest;
  });

  let here = $derived.by(() => {
    if (positionM === null) return null;
    const elevationM = elevationAt(points, positionM);
    return elevationM === null ? null : { x: x(positionM), y: y(elevationM) };
  });
</script>

{#if points.length}
  <figure class="profile">
    <div class="plot">
    <!-- Page text, not SVG text: in the 640-wide viewBox a label shrank to about 5 px on a phone.
         Hidden from a screen reader, which hears the same range in the slider's label. -->
    <div class="axis" aria-hidden="true">
      <span style:top="{(y(highest) / HEIGHT) * 100}%">{Math.round(highest)} m</span>
      {#if Math.round(highest) !== Math.round(lowest)}<span style:top="{(y(lowest) / HEIGHT) * 100}%">{Math.round(lowest)} m</span>{/if}
    </div>
    <svg
      viewBox="0 0 {WIDTH} {HEIGHT}"
      role="slider"
      tabindex="0"
      aria-label="Elevation profile: {(totalM / 1000).toFixed(1)} km{climb !== null
        ? `, about ${climb} m of climb`
        : ''}. Use the arrow keys to move the marker along the walk."
      aria-valuemin="0"
      aria-valuemax={totalM}
      aria-valuenow={marker ?? undefined}
      aria-valuetext={markerPoint
        ? `${(markerPoint.distanceM / 1000).toFixed(2)} km, ${Math.round(markerPoint.elevationM)} m`
        : 'no point selected'}
      onpointermove={fromPointer}
      onpointerleave={() => report(null)}
      onkeydown={step}
    >
      <path class="fill" d="{line} L{x(totalM)} {PAD.top + plotH} L{PAD.left} {PAD.top + plotH} Z" />
      <path class="line" data-testid="profile-line" d={line} />
      {#if here}
        <!-- The map's own bull's-eye, on a drop line to the axis. -->
        <g data-testid="profile-here">
          <line class="here-line" x1={here.x} y1={here.y} x2={here.x} y2={PAD.top + plotH} />
          <circle class="here" cx={here.x} cy={here.y} r="10" />
          <circle class="here-core" cx={here.x} cy={here.y} r="3.5" />
        </g>
      {/if}
      {#if markerPoint}
        <line
          class="guide"
          x1={x(markerPoint.distanceM)}
          y1={PAD.top}
          x2={x(markerPoint.distanceM)}
          y2={PAD.top + plotH}
        />
        <circle class="marker" cx={x(markerPoint.distanceM)} cy={y(markerPoint.elevationM)} r="4" />
      {/if}
    </svg>
    </div>
    <figcaption>
      {(totalM / 1000).toFixed(1)} km{#if climb !== null}{' '}· ≈ {climb} m of climb{/if}
      {#if markerPoint}
        · at {(markerPoint.distanceM / 1000).toFixed(2)} km: {Math.round(markerPoint.elevationM)} m
      {/if}
    </figcaption>
  </figure>
{/if}

<style>
  .profile {
    margin: 1rem 0;
  }
  svg {
    width: 100%;
    height: auto;
    display: block;
    touch-action: none;
  }
  svg:focus-visible {
    outline: 2px solid var(--ks-focus);
    outline-offset: 2px;
  }
  /* Area wash at ~10% opacity: the series colour, never saturated. */
  .fill {
    fill: color-mix(in srgb, var(--ks-accent-text) 10%, transparent);
    stroke: none;
  }
  .line {
    fill: none;
    stroke: var(--ks-accent-text);
    stroke-width: 2;
    stroke-linejoin: round;
    stroke-linecap: round;
  }
  /* Recessive guide, hairline, one step off the surface. */
  .guide {
    stroke: currentColor;
    stroke-width: 1;
    opacity: 0.35;
  }
  /* End-marker: >=8px, filled with the series colour, ringed in the surface
     colour so it stays legible where it sits on the line. */
  .marker {
    fill: var(--ks-accent-text);
    stroke: var(--ks-page);
    stroke-width: 2;
  }
  .here-line { stroke: var(--ks-here); stroke-width: 2; }
  .here { fill: #1d4ed8; stroke: #fff; stroke-width: 3; }
  .here-core { fill: #fff; }
  .plot {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    column-gap: 0.4rem;
  }
  .axis {
    position: relative;
    min-width: 3.4em;
    font-size: var(--ks-text-xs);
    line-height: 1;
    color: var(--ks-page-muted);
    font-variant-numeric: tabular-nums;
  }
  .axis span {
    position: absolute;
    right: 0;
    transform: translateY(-50%);
    white-space: nowrap;
  }
  figcaption {
    font-size: var(--ks-text-sm);
    opacity: 0.75;
    padding-top: 0.3rem;
    font-variant-numeric: tabular-nums;
  }
</style>
