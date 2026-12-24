<script lang="ts">
  /**
   * A multi-day hike's facts, day by day: shared by the preview beside the map and the route's page,
   * so the two never word it differently. Everything here is the data's: the numbers its lines
   * measure (or, where a cited page publishes a day's distance, that figure, said as published and
   * with its source), the walker's waypoints as written, and each night's place's own write-up,
   * whole, with its sources. Nothing is written about a day that the data does not say.
   *
   * Given `onday`, each day is a button that chooses it (the map frames it); given `onplace`, a
   * night's place opens its card on the map. The page passes neither: it has no main map.
   */
  import { base } from '$app/paths';
  import { climb, closureLabel, dayDistance, dayPieces, farFromLine, hikeDistance, walkedLabel, type DayCollection, type MultiDayHike, type MultiDaySource } from '../data/multi-day';
  import type { Landmark } from '../map/landmarks';
  import { dayColour } from '../map/multi-day-layer';
  import { miniProfile } from '../map/mini-profile';
  import { profilePoints, type Point3 } from '../map/profile';

  let { hike, routeId, chosen = null, onday, onplace }: {
    hike: MultiDayHike;
    /** The route the hike is: its day lines are matched on it. */
    routeId: string;
    chosen?: number | null;
    onday?: (day: number | null) => void;
    onplace?: (place: Landmark) => void;
  } = $props();


  let walked = $derived(walkedLabel(hike.walked));
  let summary = $derived(
    [
      `${hike.days} ${hike.days === 1 ? 'day' : 'days'}`,
      hikeDistance(hike),
      climb(hike.ascentM, hike.publishedDistancesM !== null),
      // A line with a gap is never said to be mapped, whatever its stretches are drawn from.
      hike.partial ? 'the rest not drawn' : walked ?? (hike.basis === 'osm' ? 'line mapped on OpenStreetMap' : hike.basis === 'approximate' ? 'line approximate' : null)
    ].filter(Boolean).join(' · ')
  );
  // The pages the days' published distances come from, each once.
  let publishedBy = $derived(
    [...new Map(hike.dayList.flatMap((d) => (d.published ? [[d.published.source.url, d.published.source] as const] : []))).values()] as MultiDaySource[]
  );
  let anyApproximate = $derived(hike.dayList.some((d) => d.basis === 'approximate'));

  // The write-ups of the region, for each night's place: read once, the same file the map reads.
  let writeUps = $state.raw<Landmark[]>([]);
  $effect(() => {
    const region = hike.region;
    let gone = false;
    void fetch(`${base}/data/landmarks-${region}.json`)
      .then((r) => (r.ok ? r.json() : { landmarks: [] }))
      .then((d) => { if (!gone) writeUps = d.landmarks ?? []; })
      .catch(() => {});
    return () => { gone = true; };
  });
  const writeUpOf = (name: string) => writeUps.find((l) => l.name === name) ?? null;

  // Each day's own line, for its profile: from the same file the map draws the days from.
  let profiles = $state.raw<Record<number, ReturnType<typeof miniProfile>>>({});
  $effect(() => {
    const region = hike.region;
    const id = routeId;
    let gone = false;
    void fetch(`${base}/data/multi-day-${region}.geojson`)
      .then((r) => (r.ok ? (r.json() as Promise<DayCollection>) : null))
      .then((c) => {
        if (gone || !c) return;
        const out: Record<number, ReturnType<typeof miniProfile>> = {};
        for (const f of c.features) {
          const coords = f.geometry.coordinates;
          if (f.properties.routeId !== id || coords.length < 2 || coords.some((p) => p.length < 3)) continue;
          // Across a gap the profile steps from one stretch's height to the next: no ground is made up.
          const points: ReturnType<typeof profilePoints> = [];
          for (const piece of dayPieces(coords as Point3[], f.properties.gaps)) {
            const from = points.length ? points[points.length - 1].distanceM : 0;
            points.push(...profilePoints(piece).map((p) => ({ ...p, distanceM: p.distanceM + from })));
          }
          out[f.properties.day] = miniProfile(points, PROFILE_W, PROFILE_H);
        }
        profiles = out;
      })
      .catch(() => {});
    return () => { gone = true; };
  });
  const PROFILE_W = 72;
  const PROFILE_H = 26;
</script>

<section class="hike" aria-label="The hike, day by day">
  {#if hike.closure}
    {@const label = closureLabel(hike.closure)}
    <!-- First, before any number: a closed or restricted trail must never read as open. -->
    <div class="closure" role="note" aria-label={label}>
      <p class="closure-head">{label}</p>
      <p class="closure-text">{hike.closure.text}</p>
      <p class="from">From <a href={hike.closure.source.url} target="_blank" rel="noopener">{hike.closure.source.title}</a></p>
    </div>
  {/if}
  <p class="summary">{summary}</p>

  <h3>Days</h3>
  <ol class="days">
    {#each hike.dayList as d (d.day)}
      {@const dist = dayDistance(d)}
      {@const place = d.sleep ? writeUpOf(d.sleep.name) : null}
      {@const profile = profiles[d.day]}
      <li class="day" class:chosen={chosen === d.day}>
        {#snippet body()}
          <span class="badge" style:--day={dayColour(d.day)} aria-hidden="true">{d.day}</span>
          <span class="what">
            <span class="n">Day {d.day}</span>
            <span class="way">{d.from} to {d.to}</span>
            <span class="fig"><span class="nw">{dist.text}</span>{' · '}<span class="nw">{climb(d.ascentM, d.published !== null)}</span>{#if d.basis === 'approximate'}{' · '}<span class="approx">approximate line</span>{/if}</span>
          </span>
          {#if profile}
            <svg class="profile" viewBox="0 0 {PROFILE_W} {PROFILE_H}" width={PROFILE_W} height={PROFILE_H} aria-hidden="true">
              <path class="area" d={profile.area} /><path class="line" d={profile.line} />
            </svg>
          {/if}
        {/snippet}
        {#if onday}
          <button type="button" class="pick" aria-pressed={chosen === d.day} onclick={() => onday(chosen === d.day ? null : d.day)}>
            {@render body()}
          </button>
        {:else}
          <div class="pick">{@render body()}</div>
        {/if}
        {#if d.note}
          <p class="day-note">
            {d.note.text}
            {#if d.note.source}<span class="from">From <a href={d.note.source.url} target="_blank" rel="noopener">{d.note.source.title}</a></span>{/if}
          </p>
        {/if}
        {#if d.sleep}
          <p class="sleep">
            <span class="label">Sleep:</span>
            {#if place && onplace}
              <button type="button" class="place" onclick={() => onplace(place)}>{d.sleep.name}</button>
            {:else}
              <span class="place-name">{d.sleep.name}</span>
            {/if}
            {#if place}
              <!-- The whole write-up, not its first sentence: a hut's lock, key or booking is in its later ones. -->
              <span class="first">{place.text}</span>
              {#if place.sources.length}
                <span class="from">From {#each place.sources as s, i}{#if i > 0}{', '}{/if}<a href={s.url} target="_blank" rel="noopener">{s.title}</a>{/each}</span>
              {/if}
            {/if}
          </p>
        {/if}
      </li>
    {/each}
  </ol>
  {#if publishedBy.length}
    <p class="note">
      Day distances as published by
      {#each publishedBy as s, i}{#if i > 0}{', '}{/if}<a href={s.url} target="_blank" rel="noopener">{s.title}</a>{/each}.
    </p>
  {/if}
  {#if anyApproximate}<p class="note approx">An approximate line is a guess at the way, drawn dashed on the map.</p>{/if}
  {#if hike.partial}<p class="note">Part of this hike is not mapped. No line is drawn there, and its distance and climb are not in the figures above.</p>{/if}

  {#if hike.waypoints.length}
    <h3>On the ground</h3>
    <ol class="waypoints">
      {#each hike.waypoints as w (`${w.name}@${w.lon},${w.lat}`)}
        {@const far = farFromLine(w.offM)}
        <li class:warning={w.warning}>
          {#if w.warning}<span class="tag">Warning</span>{/if}
          <span class="wp-name">{w.name}</span>
          {#if w.note}<span class="wp-note">{w.note}</span>{/if}
          <span class="wp-meta">Day {w.day}{#if far}{` · ${far}`}{/if}</span>
        </li>
      {/each}
    </ol>
  {/if}

  {#if hike.text}<p class="text">{hike.text}</p>{/if}
  {#if hike.variants}
    <p class="variants">
      {hike.variants.text}
      {#if hike.variants.source}<span class="from">(<a href={hike.variants.source.url} target="_blank" rel="noopener">{hike.variants.source.title}</a>)</span>{/if}
    </p>
  {/if}

  {#if hike.permits.length}
    <h3>Permits and bookings</h3>
    <ul class="permits">
      {#each hike.permits as p (p.who)}
        <li>
          <a href={p.url} target="_blank" rel="noopener">{p.who}</a>
          {#if p.email}<span> · <a href="mailto:{p.email}">{p.email}</a></span>{/if}
          {#if p.phone}<span> · <a href="tel:{p.phone.replace(/\s+/g, '')}">{p.phone}</a></span>{/if}
          {#if p.note}<p class="permit-note">{p.note}</p>{/if}
        </li>
      {/each}
    </ul>
  {/if}

  {#if hike.sources.length}
    <h3>Sources</h3>
    <ul class="sources">
      {#each hike.sources as s (s.url)}<li><a href={s.url} target="_blank" rel="noopener">{s.title}</a></li>{/each}
    </ul>
  {/if}
</section>

<style>
  .hike { margin: 0.75rem 0; max-width: 68ch; }
  .summary { margin: 0 0 0.5rem; font-weight: 600; font-variant-numeric: tabular-nums; }
  h3 { margin: 1rem 0 0.35rem; font-size: var(--ks-text-md); }
  ol, ul { margin: 0; padding: 0; list-style: none; }

  .days { display: grid; gap: 2px; }
  .pick {
    display: flex; gap: 0.6rem; align-items: center; width: 100%; box-sizing: border-box; min-height: 48px;
    padding: 6px 8px; border: 0; border-radius: var(--ks-radius-row); background: transparent;
    color: inherit; font: inherit; text-align: left;
  }
  button.pick { cursor: pointer; }
  @media (hover: hover) { button.pick:hover { background: color-mix(in srgb, currentColor 8%, transparent); } }
  button.pick:active { background: color-mix(in srgb, currentColor 14%, transparent); }
  button.pick:focus-visible { outline-offset: -2px; }
  /* The chosen day: the list's selected-row treatment, an inset bar in the day's own colour. */
  button.pick[aria-pressed='true'] {
    background: color-mix(in srgb, currentColor 12%, transparent);
    box-shadow: inset 3px 0 0 0 currentColor;
  }
  /* The day's number in its map colour: the same mark the map draws on the day's line. */
  .badge {
    flex: none; display: grid; place-items: center; width: 24px; height: 24px; border-radius: 50%;
    background: var(--day); color: #fff; box-shadow: 0 0 0 2px var(--ks-page);
    font-size: var(--ks-text-sm); font-weight: 700; font-variant-numeric: tabular-nums;
  }
  .what { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; line-height: 1.3; }
  .n { font-size: var(--ks-text-xs); font-weight: 600; color: var(--ks-page-muted); }
  .way { font-weight: 600; }
  .fig { font-size: var(--ks-text-sm); font-variant-numeric: tabular-nums; }
  .nw { white-space: nowrap; }
  .profile { flex: none; color: var(--ks-page-muted); }
  .profile .area { fill: color-mix(in srgb, currentColor 18%, transparent); }
  .profile .line { fill: none; stroke: currentColor; stroke-width: 1.4; }

  .sleep, .day-note { margin: 0 0 0.4rem calc(8px + 24px + 0.6rem); font-size: var(--ks-text-sm); line-height: 1.45; }
  /* A closure: set apart by its colour, a rule down its side and its own heading, as a warning is. */
  .closure {
    margin: 0 0 0.75rem; padding: 0.5rem 0.75rem; border-left: 3px solid var(--ks-error);
    background: color-mix(in srgb, var(--ks-error) 8%, transparent); border-radius: 0 6px 6px 0;
  }
  .closure p { margin: 0; line-height: 1.45; }
  .closure-head { font-weight: 700; color: var(--ks-error); }
  .closure .closure-text { margin: 0.2rem 0; font-size: var(--ks-text-md); }
  .label { color: var(--ks-page-muted); }
  .place {
    display: inline; min-height: 0; padding: 0; border: 0; background: none; color: var(--ks-accent-text); font: inherit;
    font-weight: 600; text-decoration: underline; text-underline-offset: 0.15em; cursor: pointer;
  }
  @media (hover: hover) { .place:hover { text-decoration-thickness: 2px; } }
  /* A word to tap, made 44 px tall for a finger without moving the text around it. */
  @media (pointer: coarse) { .place { position: relative; } .place::after { content: ''; position: absolute; inset: -12px -4px; } }
  .place-name { font-weight: 600; }
  .first { display: block; }
  .from { display: block; font-size: var(--ks-text-md); color: var(--ks-page-muted); }
  .sleep .from, .day-note .from { font-size: var(--ks-text-sm); }

  .note { margin: 0.5rem 0 0; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
  .approx { color: var(--ks-caveat); }

  .waypoints { display: grid; gap: 0.3rem; }
  .waypoints li { display: flex; flex-wrap: wrap; gap: 0.15rem 0.5rem; align-items: baseline; padding: 4px 8px; line-height: 1.35; }
  .wp-name { font-weight: 600; }
  .wp-note { flex-basis: 100%; font-size: var(--ks-text-md); }
  .wp-meta { font-size: var(--ks-text-sm); color: var(--ks-page-muted); font-variant-numeric: tabular-nums; }
  /* A warning is set apart three ways: its own colour, a rule down its side, and the word itself. */
  .waypoints li.warning { border-left: 3px solid var(--ks-error); background: color-mix(in srgb, var(--ks-error) 8%, transparent); border-radius: 0 6px 6px 0; }
  .tag {
    font-size: var(--ks-text-xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--ks-error);
  }
  .text, .variants { margin: 0.75rem 0 0; line-height: 1.5; }
  .permit-note { margin: 0.15rem 0 0; }
  .permits li, .sources li { margin: 0.25rem 0; font-size: var(--ks-text-md); line-height: 1.4; }
</style>
