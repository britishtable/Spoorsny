<script lang="ts">
  import { base } from '$app/paths';
  import { humanizeArea } from '$lib/data/areas';
  import CardBody from '$lib/components/CardBody.svelte';
  import { hikeNote, planNote } from '$lib/data/line-words';
  import { routeChips, textSection } from '$lib/map/card-shape';
  import type { CardSection, Chip } from '$lib/map/info-card';
  import { routeSlug } from '$lib/data/ids';
  import PageMeta from '$lib/components/PageMeta.svelte';
  import RouteReviews from '$lib/components/RouteReviews.svelte';
  import RouteReports from '$lib/components/RouteReports.svelte';
  import HikeLog from '$lib/components/HikeLog.svelte';
  import BeforeYouGo from '$lib/components/BeforeYouGo.svelte';
  import ReadyCheck from '$lib/components/ReadyCheck.svelte';
  import RouteReporting from '$lib/components/RouteReporting.svelte';
  import LocatorMap from '$lib/components/LocatorMap.svelte';
  import ProvenanceNote from '$lib/components/ProvenanceNote.svelte';
  import LivePosition from '$lib/components/LivePosition.svelte';
  import NearReportPrompt from '$lib/components/NearReportPrompt.svelte';
  import RouteProfile from '$lib/components/RouteProfile.svelte';
  import RoutePlan from '$lib/components/RoutePlan.svelte';
  import TrailFacts from '$lib/components/TrailFacts.svelte';
  import MapSummary from '$lib/components/MapSummary.svelte';
  import MultiDayHike from '$lib/components/MultiDayHike.svelte';
  import { closureLabel, hikeChips } from '$lib/data/multi-day';
  import { noticeState, routeClosure } from '$lib/data/notices';
  import { noWriteUp } from '$lib/data/summary';
  import RouteNotices from '$lib/components/RouteNotices.svelte';
  import { loadRouteLines } from '$lib/map/route-lines-data';
  import { resolvePlan, assemble, planStats, planSegments, type PlanChoice, type PlanSegment } from '$lib/data/plan';
  import { encodePlan, decodePlan } from '$lib/data/plan-params';
  import { livePosition, startLive, stopLive } from '$lib/position/live';
  import { createTracker } from '$lib/position/tracker';
  import type { RouteStatus } from '$lib/position/route-status';
  import { setPlanSegments } from '$lib/map/selection';
  import { summariseGrade, gradeProse } from '$lib/data/grade';
  import EstimateNote from '$lib/components/EstimateNote.svelte';
  import { roughness } from '$lib/map/walking-time';
  import type { PublicReport } from '$lib/reports/types';
  import type { PageData } from './$types';
  let { data }: { data: PageData } = $props();
  let r = $derived(data.route);
  let scrubDistanceM = $state<number | null>(null);

  let segments = $state<PlanSegment[]>([]);
  let wanted = $state<Partial<PlanChoice>>({});

  // The plan is resolved, never stored: a stale choice from the URL or from
  // the previous route can name a combination that does not join up, and
  // resolvePlan is the one place that decides what a legal plan is.
  let plan = $derived(resolvePlan(segments, wanted));
  let lineCoords = $derived(assemble(plan.chosen, plan.choice.reversed));

  // The figures, as chips. Distance and climb are the chosen plan's, so they agree with the plan's
  // own header after a pick. A multi-day hike's are the hike's, as its days below add up to; a line
  // drawn in pieces has figures of its own, where the plan has only its main line.
  let figures = $derived(
    routeChips(r, r.multiDay ? null : plan.choice.main && !r.lineStats?.pieces ? planStats(lineCoords) : r.lineStats, { estimate: !plan.choice.main })
  );
  // Where it starts, when our data names the place: the chosen approach's, once one is chosen.
  let start = $derived.by(() => {
    const from = /^From (.+)$/.exec(plan.chosen.find((s) => s.role === 'approach')?.name ?? '')?.[1];
    return from ? `at ${from}` : r.start;
  });
  let chips: Chip[] = $derived([...(r.multiDay ? hikeChips(r.multiDay) : []), ...figures, ...(start ? [{ label: 'Starts', value: start }] : [])]);
  // The estimate is among them until there is a plan to say it.
  let estimated = $derived(chips.find((c) => c.label === 'Time' && c.tone === 'muted')?.title);
  // Under the name: the guide's sentence about the grade, where its warnings are, or a grade too
  // long for a chip.
  let top = $derived({
    title: r.title,
    summary: gradeProse(r.grade) ?? (chips.some((c) => c.label === 'Grade') ? undefined : (r.grade ?? undefined)),
    chips
  });
  // The write-up, folded under its headings. First, the guide's time and height gain in full
  // where a chip says only part of one, or none of it.
  let writeUp = $derived.by(() => {
    const said = routeChips(r).map((c) => c.value);
    const full = [['Time', r.time], ['Height gain', r.heightGain]]
      .filter(([, text]) => text && !said.includes(text))
      .map(([label, text]) => `${label}: ${text}`);
    const sections = [
      textSection('Time and height in full', full),
      ...Object.entries(r.sections).map(([heading, text]) => textSection(heading || 'About', text))
    ].filter((s): s is CardSection => s !== null);
    return { title: r.title, sections };
  });

  // Publish the plan's segments to the map's shared selection store, so the
  // main map lights exactly the segments this plan is made of.
  $effect(() => setPlanSegments(plan.chosen.map((s) => s.segmentId)));

  // Read straight from the address bar rather than through $app/state, and
  // written back with history.replaceState below. The page needs no router
  // for this: the plan is a view of the current URL, not a navigation, and
  // going through goto() would push the map and profile through a full
  // re-render on every dropdown change. The trade is that Back does not step
  // through previous plans — reload and sharing, which are what the spec asks
  // for, both work.
  //
  // Re-read on every route id change, not just once on mount: SvelteKit
  // reuses this component across a `[id]` navigation (e.g. a Related link),
  // so without this a `reversed` choice made on route A would carry into
  // route B's first render while the address bar showed no `rev=1` for B.
  $effect(() => {
    r.id;
    wanted = decodePlan(new URLSearchParams(window.location.search));
  });

  // The route's drawn segments, fetched once per route. Only the geometry
  // comes from here; the metadata is already on r.segments from the build.
  $effect(() => {
    const id = r.id;
    const meta = r.segments;
    // Cleared immediately on every route change, not just when there is no
    // line to fetch: otherwise route A's segments keep driving route B's
    // plan, profile and setPlanSegments publication until B's fetch lands.
    segments = [];
    if (!r.hasLine) return;
    let abandoned = false;
    void (async () => {
      try {
        // Shared with the locator map below and the main map: one fetch for the session.
        const collection = await loadRouteLines();
        if (!abandoned) segments = planSegments(collection, id, meta);
      } catch {
        if (!abandoned) segments = [];
      }
    })();
    return () => {
      abandoned = true;
    };
  });

  // ---- reporting ----
  // RouteReporting owns the form and tells the page what the map should do.
  let pickHandler = $state<((p: [number, number]) => void) | null>(null);
  let spot = $state<[number, number] | null>(null);
  let mapEl = $state<HTMLElement>();
  let reporting: { open: () => Promise<void> } | undefined = $state();
  // The public, active reports only, as RouteReports hands them over: a pin is public.
  let pins = $state<PublicReport[]>([]);
  let ownReports = $state<Set<string>>(new Set());
  let reportList: { show: (id: string) => Promise<void> } | undefined = $state();

  // ---- live position ----
  const track = createTracker();
  let status = $state<RouteStatus | null>(null);
  // Writes status and never reads it: the previous fix lives in the tracker, not in reactive state.
  $effect(() => {
    status = track($livePosition, lineCoords, r.coords, Date.now());
  });
  let measured = $derived(status?.kind === 'rough' ? status.prevGood : status);
  let positionM = $derived(
    measured && (measured.kind === 'on' || measured.kind === 'off') ? measured.alongM : null
  );

  // Leaving this route stops the GPS, whether the page goes or SvelteKit reuses it for another
  // route. `here` changes only with the id, so a refreshed load of the same route stops nothing.
  let here = $derived(r.id);
  let liveToken: symbol | undefined;
  $effect(() => {
    void here;
    return () => {
      if (liveToken) stopLive(liveToken);
      liveToken = undefined;
    };
  });
  function toggleLive(): void {
    if ($livePosition.on) stopLive();
    else liveToken = startLive();
  }

  function choose(choice: PlanChoice): void {
    // State AND address bar, together, so the two can never disagree about
    // what is on screen. replaceState rather than pushState: a dropdown is an
    // adjustment, not a place, and stacking one history entry per fiddle would
    // make Back useless for leaving the page.
    wanted = choice;
    const params = encodePlan(choice);
    const query = params.toString();
    window.history.replaceState({}, '', query ? `?${query}` : window.location.pathname);
  }
</script>

<PageMeta title={r.seo?.title ?? `${r.title} · Spoorsny`} description={r.seo?.description} />

<div class="page">
  <!-- The hiking area by name, linked to its page of routes; the side of the mountain after it. -->
  {#if r.seo}
    <p class="crumb"><a href="{base}/area/{r.seo.area.id}">{r.seo.area.name}</a>{#if r.seo.area.side}{' / '}{r.seo.area.side}{/if}</p>
  {:else}
    <p class="crumb">{r.area.map(humanizeArea).join(' / ')}</p>
  {/if}

  <h1>{r.title}</h1>
  <!-- A hike under a closure notice says so under its name, before its figures: the notice itself
       is the first thing in the hike's facts below. -->
  {#if r.multiDay?.closure}<p class="closure-line" data-testid="route-closure">{closureLabel(r.multiDay.closure)}</p>
  {:else if routeClosure($noticeState.file.notices, r.id)}<p class="closure-line" data-testid="route-closure">{routeClosure($noticeState.file.notices, r.id)}</p>{/if}
  <!-- Closures and notices published on the site (notices.json), so they arrive without an app release. -->
  <RouteNotices routeId={r.id} />
  <div class="top"><CardBody card={top} short quality />{#if estimated}<EstimateNote note={estimated} />{/if}</div>
  <!-- Spoorsny's own few sentences about the route, once someone has written them (data/route-summaries.json). -->
  {#if r.summary}<p class="summary" data-testid="route-summary">{r.summary}</p>{/if}

  <!-- The on-trail actions straight under the figures: at a trailhead, Start hike is the reason
       the page is open, and it must not sit below the whole write-up. -->
  <div class="act">
  <HikeLog routeId={r.id} route={r} coords={lineCoords} lineNote={r.multiDay ? null : hikeNote(r.lineStats)} hasLocation={r.coords !== null} onreport={() => reporting?.open()} graded={r.graded} gradeLevel={summariseGrade(r.grade).level}
    plan={plan.choice.main
      ? {
          approach: plan.choice.approach ?? undefined,
          main: plan.choice.main,
          exit: plan.choice.exit ?? undefined,
          reversed: plan.choice.reversed
        }
      : undefined}>
    {#snippet ready()}<ReadyCheck coords={r.coords} line={lineCoords} />{/snippet}
  </HikeLog>
  </div>
  <!-- After the actions, before the map. Keyed: another route starts with nothing of the last one's. -->
  {#key r.id}<BeforeYouGo ids={r.trailheads} coords={r.coords} line={lineCoords} exposure={r.exposure} />{/key}

  <!-- Two groups in reading order: what is looked at (map, plan, profile) and what is read.
       On a wide screen they stand side by side; a route with no map keeps the one column. -->
  <div class="cols" class:two={!!r.coords || r.hasLine}>
  <div class="side">
  <!-- Every route states how its position is known, in the same component the
       map's preview panel uses, so the two can never word it differently. -->
  {#if r.coords}
    <div bind:this={mapEl}>
    <!-- Keyed: the map is built once in onMount, so a route-to-route navigation must build a
         new one, or route A's position, line, pins and markers stay on route B's page. -->
    {#key r.id}
    <LocatorMap
      coords={r.coords}
      title={r.title}
      accuracyM={r.coordsAccuracyM}
      routeId={r.id}
      hasLine={r.hasLine}
      {scrubDistanceM}
      {lineCoords}
      onpick={pickHandler ?? undefined}
      {spot}
      reports={pins}
      onreport={(id) => reportList?.show(id)}
      position={$livePosition.fix}
    />
    {/key}
    </div>
    <LivePosition {status} on={$livePosition.on} problem={$livePosition.problem} ontoggle={toggleLive} />
    {#key r.id}<NearReportPrompt fix={$livePosition.fix} active={pins} own={ownReports} />{/key}
  {/if}
  <!-- A multi-day hike's figures and profiles are its days' (below): the whole line's plan and
       profile would give one distance for a walk of several, and contradict a published one. -->
  {#if !r.multiDay}
    <RoutePlan {plan} onchange={choose} estimate={r.publishedTime === false} rough={roughness(r)} note={planNote(r.lineStats, r.publishedLength)} shape={r.shape} />
    {#if r.hasLine}
      <RouteProfile coords={lineCoords} onscrub={(d) => (scrubDistanceM = d)} {positionM} />
    {/if}
  {/if}
  </div>
  <div class="read">
  <ProvenanceNote route={r} />
  {#if r.multiDay}{#key r.id}<MultiDayHike hike={r.multiDay} routeId={r.id} />{/key}{/if}
  <!-- Unfolded: where the line comes from and how approximate it is must be on screen beside
       Start hike, not behind a tap. -->
  {#if r.trail}<TrailFacts trail={r.trail} source={r.source} />{/if}
  {#if noWriteUp(r)}<p class="no-writeup" data-testid="no-writeup">The guide's page for this route has no write-up.</p>{/if}
  <!-- The write-up, folded under its headings: a tap away, not an essay to scroll past. -->
  <div class="guide"><CardBody card={writeUp} /></div>
  <!-- After what is written, so it never reads as correcting it. -->
  {#if r.mapSummary}<div class="worked"><MapSummary summary={r.mapSummary} /></div>{/if}

  {#if r.sharesPath?.length}
    <h2>Shares its path with</h2>
    <ul>{#each r.sharesPath as other}<li><a href="{base}/route/{routeSlug(other)}">{other.title}</a></li>{/each}</ul>
  {/if}

  {#if r.related.length}
    <!-- The guide relates some routes to forty others: a few are listed, more are a tap away. -->
    {#if r.related.length > 6}
      <details class="related">
        <summary>Related routes ({r.related.length})</summary>
        <ul>{#each r.related as rel}<li><a href="{base}/route/{routeSlug(rel)}">{rel.title}</a></li>{/each}</ul>
      </details>
    {:else}
      <h2>Related</h2>
      <ul>{#each r.related as rel}<li><a href="{base}/route/{routeSlug(rel)}">{rel.title}</a></li>{/each}</ul>
    {/if}
  {/if}

  <RouteReports bind:this={reportList} routeId={r.id} onactive={(list, own) => { pins = list; ownReports = own; }} />

  <RouteReviews routeId={r.id} />

  {#key r.id}
    <RouteReporting bind:this={reporting} routeId={r.id} {lineCoords} hasLocation={r.coords !== null}
      onmapmode={(h) => (pickHandler = h)} onspot={(p) => (spot = p)}
      onmapview={() => mapEl?.scrollIntoView?.({ block: 'center', behavior: 'smooth' })} />
  {/key}

  <p class="src">
    {#if r.source === 'mountain-meanders' && r.adaptedFrom}
      Source: <a href={r.sourceUrl}>Mountain Meanders</a>, adapted from the page "{r.adaptedFrom}", edited to describe one route. CC BY-SA 2.5 ZA.
    {:else if r.source === 'mountain-meanders'}
      Source: <a href={r.sourceUrl}>Mountain Meanders</a>, CC BY-SA 2.5 ZA.
    {:else if r.source === 'openstreetmap'}
      Line: <a href={r.sourceUrl}>OpenStreetMap</a> contributors, ODbL.
    {:else}
      Line built by Spoorsny; its sources are listed above.
    {/if}
  </p>
  </div>
  </div>
</div>

<style>
  .no-writeup { color: var(--ks-page-muted); font-style: italic; }
  .closure-line { margin: 0 0 0.5rem; font-weight: 700; color: var(--ks-error); }
  .page { padding: 0.5rem 1rem 3rem; max-width: 60rem; margin: 0 auto; }
  .crumb { margin: 0.25rem 0 0; font-size: var(--ks-text-md); color: var(--ks-page-muted); }
  .crumb a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
  .summary { max-width: 68ch; margin: 0.9rem 0 0; line-height: 1.55; }
  h1 { margin: 0.2rem 0 0; font-size: var(--ks-text-xl); line-height: 1.15; letter-spacing: -0.01em; }
  h2 { margin: 1.75rem 0 0.4rem; font-size: var(--ks-text-lg); line-height: 1.25; }
  /* Prose keeps a reading measure: the page is as wide as its map and profile, but a line of
     text that wide ran to 150 characters. */
  .read > p, .read > ul, .guide, .top { max-width: 68ch; }
  .read > p { margin: 0.6rem 0; line-height: 1.55; }
  .act { max-width: 30rem; }
  .act :global(.hikelog) { margin-top: 1rem; }
  .guide { margin: 1.25rem 0 0; }
  .worked { max-width: 68ch; }
  .read > ul, .related ul { line-height: 1.6; padding-left: 1.2rem; }
  .related { margin: 1.75rem 0 0; max-width: 68ch; }
  .related summary { min-height: 44px; display: flex; align-items: center; font-size: var(--ks-text-lg); font-weight: 700; }
  .related summary::after { content: '▾'; margin-left: 0.5rem; font-size: var(--ks-text-md); color: var(--ks-page-muted); }
  .related[open] summary::after { content: '▴'; }
  .related summary::-webkit-details-marker { display: none; }
  .src { margin-top: 2rem; font-size: var(--ks-text-sm); opacity: 0.7; }
  /* A wide screen: the map leads, taller, with the plan and the profile under it, and the words
     run beside them in their reading measure. The markup keeps the phone's order (map, plan,
     profile, then the words), so the side column is placed second by the grid, not by the source. */
  @media (min-width: 64rem) {
    .page:has(.two) { max-width: 78rem; }
    .two { display: grid; grid-template-columns: minmax(0, 68ch) minmax(0, 1fr); column-gap: 3rem; align-items: start; }
    .two > .side { grid-column: 2; grid-row: 1; --ks-locator-height: 26rem; }
    .two > .read { grid-column: 1; grid-row: 1; }
    .two > .read > :global(:first-child) { margin-top: 1rem; }
  }
</style>
