<script lang="ts">
  /**
   * Hikes: every walk the hiker did, in one list, by month or by area. Read from this device alone, so it
   * opens with no signal. What each row says, and how the rows are searched and put in groups, is
   * library/list.ts; this draws it, and puts lines on the map (library/store.ts).
   */
  import { onMount } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { goto, replaceState } from '$app/navigation';
  import { base } from '$app/paths';
  import EmptyState from '$lib/components/EmptyState.svelte';
  import LineRow from '$lib/components/LineRow.svelte';
  import type { Visibility } from '$lib/data/types';
  import { loadRouteTitles, routeRegions, routeTitles } from '$lib/friends/route-titles';
  import { hikeSummaryHref } from '$lib/hike/summary-view';
  import { journalLoaded } from '$lib/journal/store';
  import { filter, group, regions, rowOf, totals, years, type Filters, type GroupBy, type Row, type SortBy } from '$lib/library/list';
  import { hideAll, recordingsToSignInFor, setOnMap, showOnMap, waitingRecordings, walkedOwnHikes } from '$lib/library/store';
  import { REGIONS } from '$lib/map/region';
  import { NATIVE } from '$lib/native/flag';
  import { loadPhotos, photoCounts } from '$lib/photos/store';
  import { trackRequest } from '$lib/tracks/request';
  import { loadTracks, savedTracks } from '$lib/tracks/store';
  import type { Snapshot } from './$types';

  /** So many rows are drawn at first, and so many more each time the end of them comes near. */
  const STEP = 60;
  const SORTS: Record<SortBy, string> = { newest: 'Newest', longest: 'Longest', climb: 'Most climb' };
  const WHO: [Visibility, string][] = [['FRIENDS', 'Friends'], ['PRIVATE', 'Only you'], ['PUBLIC', 'Everyone']];
  const NOTHING: Filters = { text: '', year: null, region: null, photos: false, visibility: null };
  const regionLabel = (id: string) => REGIONS.find((r) => r.id === id)?.label ?? id;

  // What is asked of the list is kept in the address, so that Back returns to the same one. Read in the
  // browser: the page is prerendered as one shell.
  let asked = $state<Filters>({ ...NOTHING });
  let by = $state<GroupBy>('date');
  let sort = $state<SortBy>('newest');
  let read = $state(false);
  onMount(() => {
    const at = new URLSearchParams(location.search);
    asked = {
      text: at.get('q') ?? '',
      year: Number(at.get('year')) || null,
      region: at.get('region'),
      photos: at.has('photos'),
      visibility: WHO.find(([v]) => v === at.get('who'))?.[0] ?? null
    };
    by = at.get('group') === 'area' ? 'area' : 'date';
    const order = at.get('sort');
    if (order !== null && Object.hasOwn(SORTS, order)) sort = order as SortBy;
    void loadRouteTitles();
    void loadPhotos().catch(() => {});
    void loadTracks().catch(() => {}).finally(() => (read = true));
  });

  function ask(change: Partial<Filters>, how: { by?: GroupBy; sort?: SortBy } = {}): void {
    const searched = searching;
    asked = { ...asked, ...change };
    by = how.by ?? by;
    sort = how.sort ?? sort;
    drawn = {};
    // A search opens every area it finds something in; done with, they fold again.
    if (searching !== searched) opened = {};
    const to = new URLSearchParams();
    if (by !== 'date') to.set('group', by);
    if (sort !== 'newest') to.set('sort', sort);
    if (searching) to.set('q', asked.text.trim());
    if (asked.year !== null) to.set('year', String(asked.year));
    if (asked.region !== null) to.set('region', asked.region);
    if (asked.photos) to.set('photos', '1');
    if (asked.visibility !== null) to.set('who', asked.visibility);
    const query = to.toString();
    replaceState(`${location.pathname}${query ? `?${query}` : ''}`, {});
  }
  const clear = () => ask(NOTHING);

  let ready = $derived($journalLoaded && read);
  let searching = $derived(asked.text.trim() !== '');
  let rows = $derived($walkedOwnHikes.map((h) => rowOf(h, {
    routeTitle: $routeTitles, routeRegion: $routeRegions, regionLabel, photos: (id) => $photoCounts.get(id) ?? 0
  })));
  /** Few share a hike with everyone: it is offered only to those who have. */
  let who = $derived(WHO.filter(([v]) => v !== 'PUBLIC' || rows.some((r) => r.visibility === v)));
  let found = $derived(filter(rows, asked));
  let groups = $derived(group(found, by, sort));
  let filtered = $derived(asked.year !== null || asked.region !== null || asked.photos || asked.visibility !== null);

  /** The areas folded or unfolded by hand, by their key; any other is open when it is the only one, or in a search. */
  let opened = $state<Record<string, boolean>>({});
  const isOpen = (key: string) => opened[key] ?? (searching || groups.length === 1);
  export const snapshot: Snapshot<Record<string, boolean>> = { capture: () => $state.snapshot(opened), restore: (was) => (opened = was) };

  /** How many rows are drawn: of an area by its key, of all the months together by ''. */
  let drawn = $state<Record<string, number>>({});
  const most = (key: string) => drawn[key] ?? STEP;
  /** The months that have rows to draw, each with those. */
  let months = $derived.by(() => {
    if (by !== 'date') return [];
    let left = most('');
    return groups.flatMap((g) => {
      const now = g.rows.slice(0, Math.max(0, left));
      left -= now.length;
      return now.length ? [{ ...g, rows: now }] : [];
    });
  });
  /** Draws more of a list once its end is within a screen or so of the page's own scrolling part. */
  function more(end: HTMLElement, key: string) {
    const watch = new IntersectionObserver((seen) => {
      if (seen.some((e) => e.isIntersecting)) drawn[key] = most(key) + STEP;
    }, { root: end.closest('main'), rootMargin: '800px 0px' });
    watch.observe(end);
    return { destroy: () => watch.disconnect() };
  }

  let problem = $state<string | null>(null);
  /** The hikes whose line is being put on the map or taken off. */
  const turning = new SvelteSet<string>();
  let last: Promise<unknown> = Promise.resolve();
  /** One change of the map at a time: each looks at what is on it now, which the one before may still be writing. */
  function change(run: () => Promise<void>): Promise<boolean> {
    const done = last.then(run).then(() => { problem = null; return true; }, () => { problem = "Couldn't change the map. Try again."; return false; });
    last = done;
    return done;
  }

  let lines = $derived(new Map($walkedOwnHikes.map((h) => [h.hike.id, h.line?.id])));
  async function turn(row: Row, on: boolean): Promise<void> {
    const line = lines.get(row.id);
    if (!line || turning.has(row.id)) return;
    turning.add(row.id);
    await change(() => setOnMap(line, on));
    turning.delete(row.id);
  }
  let showable = $derived(found.filter((r) => r.hasLine && !r.waiting));
  async function showThese(): Promise<void> {
    const these = showable.flatMap((r) => lines.get(r.id) ?? []);
    if (!(await change(() => showOnMap(these)))) return;
    trackRequest.set({ ids: these });
    await goto(`${base}/`);
  }
</script>

<svelte:head><title>Hikes · Spoorsny</title></svelte:head>

{#snippet list(of: Row[])}
  <ul class="ks-group">
    {#each of as row (row.id)}
      <LineRow testid="hike-row" href={hikeSummaryHref(base, row.id)} title={row.title} shape={row.shape}
        says={[`${row.day}${row.figures ? ` · ${row.figures}` : ''}`, `${row.about}${row.waiting ? ' · Downloading…' : ''}`]}
        line={row.hasLine ? { onMap: row.onMap, waiting: row.waiting } : null} busy={turning.has(row.id)} onshow={(on) => void turn(row, on)} />
    {/each}
  </ul>
{/snippet}

<!-- Made anew for each step: one still in reach once more rows are in asks again. -->
{#snippet end(key: string)}
  {#key most(key)}<div use:more={key}></div>{/key}
{/snippet}

{#snippet chip(label: string, on: boolean, run: () => void)}
  <button type="button" class="chip" aria-pressed={on} onclick={run}>{label}</button>
{/snippet}

<!-- Recordings that are in no list yet: they become hikes by themselves (library/adopt.ts), or once signed in. -->
{#snippet waiting()}
  {@const toAdd = $waitingRecordings - $recordingsToSignInFor}
  {#if toAdd > 0}<p class="waiting">{toAdd === 1 ? '1 recording is' : `${toAdd} recordings are`} still to be added here.</p>{/if}
  {#if $recordingsToSignInFor > 0}<p class="waiting">Sign in to add {$recordingsToSignInFor === 1 ? '1 recording' : `${$recordingsToSignInFor} recordings`} here.</p>{/if}
{/snippet}

<div class="ks-page">
  <h1>Hikes</h1>
  {#if !ready}
    <p class="ks-muted" role="status">Loading…</p>
  {:else if rows.length === 0}
    {#if NATIVE}
      <EmptyState text="No hikes yet. A hike is a walk you did: one you recorded, or one you logged by hand from a route's page."
        action={{ label: 'Record', href: `${base}/` }} />
    {:else}
      <EmptyState text="No hikes yet. A hike is a walk you did: one you recorded in the app, or one you logged by hand from a route's page."
        action={{ label: 'Open the map', href: `${base}/` }} />
    {/if}
    {@render waiting()}
  {:else}
    <p class="totals">{totals(rows)}</p>
    {@render waiting()}
    <input class="ks-input" type="search" placeholder="Search hikes" aria-label="Search hikes" autocomplete="off"
      value={asked.text} oninput={(e) => ask({ text: e.currentTarget.value })} />
    <div class="chips" role="group" aria-label="Filters">
      {@render chip('All', !filtered, () => ask({ ...NOTHING, text: asked.text }))}
      {#each years(rows) as y (y)}{@render chip(String(y), asked.year === y, () => ask({ year: asked.year === y ? null : y }))}{/each}
      {#each regions(rows) as r (r.id)}{@render chip(r.label, asked.region === r.id, () => ask({ region: asked.region === r.id ? null : r.id }))}{/each}
      {#if rows.some((r) => r.photos > 0)}{@render chip('With photos', asked.photos, () => ask({ photos: !asked.photos }))}{/if}
      {#each who as [v, label] (v)}{@render chip(label, asked.visibility === v, () => ask({ visibility: asked.visibility === v ? null : v }))}{/each}
    </div>
    <div class="order">
      <fieldset>
        <legend>Group by</legend>
        <div class="ks-choice">
          <label><input type="radio" name="group" checked={by === 'date'} onchange={() => ask({}, { by: 'date' })} />Date</label>
          <label><input type="radio" name="group" checked={by === 'area'} onchange={() => ask({}, { by: 'area' })} />Area</label>
        </div>
      </fieldset>
      <select class="ks-input" aria-label="Sort" value={sort} onchange={(e) => ask({}, { sort: e.currentTarget.value as SortBy })}>
        {#each Object.entries(SORTS) as [key, label] (key)}<option value={key}>{label}</option>{/each}
      </select>
    </div>
    <div class="map">
      <button type="button" class="ks-btn ks-btn-small" disabled={showable.length === 0} onclick={() => void showThese()}>Show these on the map</button>
      <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" disabled={!$savedTracks.some((t) => t.visible)} onclick={() => void change(hideAll)}>Hide all</button>
    </div>
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}

    {#if found.length === 0}
      <div class="none"><EmptyState text="No hikes match." action={{ label: 'Show every hike', run: clear }} /></div>
    {:else if by === 'date'}
      {#each months as g (g.key)}
        <section aria-labelledby="month-{g.key}">
          <div class="head"><h2 id="month-{g.key}">{g.heading}</h2><span class="note">{g.note}</span></div>
          {@render list(g.rows)}
        </section>
      {/each}
      {#if most('') < found.length}{@render end('')}{/if}
    {:else}
      <div class="ks-group areas">
        {#each groups as g (g.key)}
          <details open={isOpen(g.key)}>
            <!-- Opened and folded from here alone, so that what the page thinks is open is. -->
            <!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
            <summary onclick={(e) => { e.preventDefault(); opened[g.key] = !isOpen(g.key); }}>
              <span class="area">{g.heading}</span><span class="note">{g.note}</span>
            </summary>
            {#if isOpen(g.key)}
              {@render list(g.rows.slice(0, most(g.key)))}
              {#if most(g.key) < g.rows.length}{@render end(g.key)}{/if}
            {/if}
          </details>
        {/each}
      </div>
    {/if}
  {/if}
</div>

<style>
  .ks-page h1:has(+ .totals) { margin-bottom: 0.15rem; }
  .totals { margin: 0 0 1rem; color: var(--ks-page-muted); font-variant-numeric: tabular-nums; }
  .waiting { margin: 0 0 1rem; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
  :global(.empty) + .waiting { margin-top: 1rem; }
  /* One row that scrolls sideways, to the page's own edges; wrapped where there is the room (and no finger to swipe). */
  .chips {
    display: flex; gap: 6px; margin: 0.4rem calc(-1 * var(--ks-page-side)); padding: 3px var(--ks-page-side);
    overflow-x: auto; scrollbar-width: none;
  }
  .chips::-webkit-scrollbar { display: none; }
  .chip {
    flex: none; min-height: 44px; padding: 0 0.95rem; border: 0; border-radius: 999px; background: var(--ks-page-tonal); color: inherit;
    font: inherit; font-size: var(--ks-text-sm); white-space: nowrap; cursor: pointer;
  }
  @media (hover: hover) { .chip:hover { background: var(--ks-page-tonal-strong); } }
  .chip[aria-pressed='true'] { background: var(--ks-accent-fill); color: #fff; }
  .chip:focus-visible { outline: 2px solid var(--ks-focus); outline-offset: 1px; }
  @media (min-width: 48rem) { .chips { flex-wrap: wrap; overflow: visible; } }
  .order { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem 0.75rem; }
  fieldset { display: flex; align-items: center; gap: 0.6rem; min-width: 0; margin: 0; padding: 0; border: 0; }
  /* A legend sits beside its choice only when it floats out of the fieldset's border. */
  legend { float: left; padding: 0; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
  .order select { width: auto; font-size: var(--ks-text-sm); }
  .map { display: flex; flex-wrap: wrap; gap: 0.4rem; margin-top: 0.75rem; }
  .head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 0.75rem; margin: 1.5rem 0 0.25rem; }
  h2 { margin: 0; font-size: var(--ks-text-md); font-weight: 700; }
  .note { font-size: var(--ks-text-sm); color: var(--ks-page-muted); font-variant-numeric: tabular-nums; }
  .areas { margin-top: 1rem; }
  .areas > details { padding: 0.35rem 0; }
  summary { display: flex; align-items: center; gap: 0.6rem; min-height: 48px; list-style: none; cursor: pointer; }
  summary::-webkit-details-marker { display: none; }
  summary:focus-visible { outline: 2px solid var(--ks-focus); outline-offset: 2px; }
  summary::after {
    content: ''; flex: none; width: 0.45rem; height: 0.45rem; margin: 0 0.25rem;
    border: solid var(--ks-page-muted); border-width: 0 2px 2px 0; transform: rotate(45deg);
  }
  details[open] > summary::after { transform: rotate(225deg); }
  .area { flex: 1; min-width: 0; font-weight: 600; }
  .none { margin-top: 1.75rem; }
  .error { margin: 0.6rem 0 0; color: var(--ks-error); }
</style>
