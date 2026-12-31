<script lang="ts">
  /**
   * Routes to follow: the lines the hiker means to walk, imported from GPX files, apart from the walks they did
   * (Hikes); and a recording left when its hike was deleted. Each can be shown on the map, followed, renamed, exported and deleted, and once walked is made a
   * hike, which then has the line. The list and the open route are one page: the route is in the address (?id=).
   */
  import { tick } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';
  import { base } from '$app/paths';
  import { afterNavigate, goto } from '$app/navigation';
  import EmptyState from '$lib/components/EmptyState.svelte';
  import HideEndsSwitch from '$lib/components/HideEndsSwitch.svelte';
  import LineRow from '$lib/components/LineRow.svelte';
  import MoveFailed from '$lib/components/MoveFailed.svelte';
  import RouteFirstSwitch from '$lib/components/RouteFirstSwitch.svelte';
  import RouteProfile from '$lib/components/RouteProfile.svelte';
  import { defaultHikeVisibility, session } from '$lib/account/session';
  import type { Visibility } from '$lib/data/types';
  import { whoSees } from '$lib/friends/own-hikes';
  import { EndsChoice } from '$lib/hike/ends-choice.svelte';
  import { endsOf } from '$lib/hike/ends-nearby';
  import { hikeSummaryHref } from '$lib/hike/summary-view';
  import { saDate } from '$lib/journal/sa-date';
  import { HIKE_DESCRIPTION_MAX, HIKE_TITLE_MAX, isLocked, SHARE_WITH, viewer } from '$lib/journal/store';
  import { exportLine, followLine, showLine } from '$lib/library/line-actions';
  import { routeRowOf } from '$lib/library/list';
  import { routeHref } from '$lib/library/pages';
  import { linesReady } from '$lib/library/lines-ready';
  import { moveState } from '$lib/library/move-stores';
  import { routeProblem } from '$lib/library/route-problem';
  import { addRoutes, deleteRoute, ownRouteRecords, renameRoute, timesOn, walkedRoute } from '$lib/library/routes';
  import { ownRoutes, setOnMap } from '$lib/library/store';
  import { GpxError, parseGpx } from '$lib/tracks/gpx';
  import { trackOnMap, trackRegion } from '$lib/tracks/layer';
  import { openedTrack } from '$lib/tracks/opened';
  import { giveHeights, lineFigures, walkedStretches, wantsMapHeights, type SavedTrack } from '$lib/tracks/store';
  import { terrainReader } from '$lib/tracks/terrain-reader';

  let { heights = heightsFromMap }: { heights?: (id: string) => Promise<void> } = $props();

  // Which lines are routes is known only once the hikes are read too: until then a hike's line would be taken for one.
  const ready = linesReady();

  let openId = $state<string | null>(null);
  let problem = $state<string | null>(null);
  let note = $state<string | null>(null);
  let busy = $state(false);
  /** Asking whether to delete the open route. */
  let asking = $state(false);
  let deleting = $state(false);
  let deleteButton = $state<HTMLButtonElement>();
  let keepButton = $state<HTMLButtonElement>();

  afterNavigate(({ type }) => {
    const id = new URLSearchParams(location.search).get('id');
    if (id === openId) return;
    openId = id;
    asking = false;
    walking = false;
    // Where the page itself went, or a file opened from another app led here, what is said is of that.
    if (type !== 'goto') problem = note = null;
  });

  /** The route just made a hike, held here until the hike's page is: it is no longer in the list. */
  let leaving = $state.raw<SavedTrack | null>(null);
  let open = $derived(leaving ?? ($ready ? ($ownRoutes.find((t) => t.id === openId) ?? null) : null));
  let row = $derived(open ? routeRowOf(open) : null);
  /** Why each route the account has not taken was not, by its id. */
  let unsent = $derived(new Map($ownRouteRecords.flatMap((r): [string, string][] => {
    const why = routeProblem(r);
    return why === null ? [] : [[r.id, `Couldn't sync: ${why}`]];
  })));
  let none = $derived($ownRoutes.length === 0);
  let fileInput = $state<HTMLInputElement | null>(null);
  // Saved to an account and signed out: shown and used, but not changed.
  let locked = $derived(open ? isLocked(open, $viewer) : false);
  // Its segments end to end for the profile. The ground between two is not counted: it shows as a step.
  let stretches = $derived(open ? walkedStretches(open) : []);
  // Anywhere on the country map, in a region or not.
  let mapped = $derived(open ? trackOnMap(open) : false);
  // Came from the account without its points: nothing that needs them until they arrive.
  let waiting = $derived(row?.waiting === true);

  // "I walked this": a hike with this line, on the day asked.
  let walking = $state(false);
  let walkedButton = $state<HTMLButtonElement>();
  let dayField = $state<HTMLInputElement>();
  let saving = $state(false);
  let today = $state('');
  let fDay = $state('');
  let fTitle = $state('');
  let fDescription = $state('');
  let fWho = $state<Visibility>('FRIENDS');
  let fPicked = $state(false);
  let fRouteFirst = $state(false);
  const fEnds = new EndsChoice(() => false);
  // It follows the account's default until the hiker chooses: that may still be on its way when the form opens.
  $effect(() => { if (walking && !fPicked && !saving) fWho = $defaultHikeVisibility; });
  /** The file's own times, when it is a recording of the day asked: the hike's too. Of another day they are of another walk. */
  let times = $derived(open ? timesOn(open, fDay) : null);
  async function openForm() {
    if (!open) return;
    today = saDate(Date.now());
    // The file's own day when it has times; never one ahead, as a wrong clock can give.
    const walked = open.startedAt === null ? today : saDate(open.startedAt);
    fDay = walked < today ? walked : today;
    fTitle = open.name.slice(0, HIKE_TITLE_MAX);
    fDescription = '';
    fPicked = false;
    fRouteFirst = false;
    fEnds.reset();
    problem = null;
    asking = false;
    walking = true;
    await tick();
    dayField?.focus();
  }
  async function closeForm() {
    walking = false;
    problem = null;
    await tick();
    walkedButton?.focus();
  }
  async function saveHike(e: SubmitEvent) {
    e.preventDefault();
    if (!open || saving) return;
    saving = true;
    problem = null;
    leaving = open;
    try {
      const hike = await walkedRoute(open.id, fDay, fWho, {
        title: fTitle.trim(), description: fDescription,
        ...(fWho === 'PRIVATE' ? {} : { ...fEnds.patch, ...(fRouteFirst ? { routeFirst: true } : {}) })
      });
      // In place of the route's address, which is no longer one: Back is to the list. Saved, whatever comes of going there.
      await goto(hikeSummaryHref(base, hike.id), { replaceState: true }).catch(() => {});
    } catch {
      problem = "Couldn't save the hike. Try again.";
    } finally {
      saving = false;
      leaving = null;
    }
  }

  // A route that came without heights (a planner's) gets them from the map's terrain, where the map covers
  // it. Tried when the route is opened; with no signal and no downloaded map it simply stays without, and is
  // tried again next time.
  async function heightsFromMap(id: string): Promise<void> {
    const t = $ownRoutes.find((x) => x.id === id);
    const region = t ? trackRegion(t) : null;
    if (region) await giveHeights(id, terrainReader(region));
  }
  let reading = $state<string | null>(null);
  $effect(() => {
    const id = open?.id;
    if (!id || !open || locked) return;
    // Heights it has from the map are read again where the map's have been put right since, with nothing said.
    if (!wantsMapHeights(open)) {
      if (open.heightsFrom === 'map') void heights(id).catch(() => {});
      return;
    }
    reading = id;
    void heights(id).catch(() => {}).finally(() => { if (reading === id) reading = null; });
  });

  // A file opened from another app (in the Android app): say what became of it, once.
  $effect(() => {
    const o = $openedTrack;
    if (!o) return;
    openedTrack.set(null);
    problem = o.problem ?? null;
    note = o.note ?? null;
  });

  async function onFile(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file || busy) return;
    problem = null;
    note = null;
    busy = true;
    try {
      const saved = await addRoutes(parseGpx(await file.text(), file.name));
      if (saved.length === 1) await goto(routeHref(base, saved[0].id));
      else note = `Imported ${saved.length} routes.`;
    } catch (err) {
      problem = err instanceof GpxError ? err.message : "Couldn't import that file. Try again.";
    } finally {
      busy = false;
      input.value = '';
    }
  }

  /** The routes being put on the map or taken off. */
  const busyOnMap = new SvelteSet<string>();
  async function turning(id: string, run: () => Promise<void>): Promise<void> {
    if (busyOnMap.has(id)) return;
    busyOnMap.add(id);
    problem = null;
    try {
      await run();
    } catch {
      problem = "Couldn't change the map. Try again.";
    } finally {
      busyOnMap.delete(id);
    }
  }

  const showOnMap = (t: SavedTrack) => turning(t.id, () => showLine(t.id));
  const follow = (t: SavedTrack, reverse: boolean) => turning(t.id, () => followLine(t, t.name, reverse));

  async function exportGpx(t: SavedTrack) {
    problem = null;
    try {
      await exportLine(t, t.name, 'route');
    } catch {
      problem = "Couldn't export the route. Try again.";
    }
  }

  async function rename(field: HTMLTextAreaElement) {
    if (!open) return;
    const was = open.name;
    problem = null;
    try {
      await renameRoute(open.id, field.value.replace(/\s+/g, ' '));
    } catch {
      problem = "Couldn't rename the route. Try again.";
      field.value = was;
    }
  }

  async function ask() {
    problem = null;
    asking = true;
    await tick();
    keepButton?.focus();
  }
  async function cancel() {
    if (deleting) return;
    asking = false;
    problem = null;
    await tick();
    deleteButton?.focus();
  }
  async function remove() {
    if (!open || deleting || saving) return;
    deleting = true;
    problem = null;
    try {
      await deleteRoute(open.id);
    } catch {
      problem = "Couldn't delete the route. Try again.";
      return;
    } finally {
      deleting = false;
    }
    await goto(`${base}/routes`, { replaceState: true });
  }
</script>

<svelte:head><title>{open?.name ?? 'Routes to follow'} · Spoorsny</title></svelte:head>

<div class="ks-page">
  {#if open && row}
    <a class="ks-btn ks-btn-small ks-btn-quiet all" href="{base}/routes">‹ Routes to follow</a>
    <!-- One line of text on as many lines as it needs: a long name is read whole. -->
    <textarea class="name" rows="1" aria-label="Route name" value={open.name} readonly={locked}
      onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }}
      onchange={(e) => void rename(e.currentTarget)}></textarea>
    <p class="line">{row.says}</p>
    {#if unsent.has(open.id)}<p class="error">{unsent.get(open.id)}</p>{/if}
    {#if walking}
      <form onsubmit={saveHike}>
        <label class="field"><span>Day</span>
          <input bind:this={dayField} class="ks-input" type="date" required min="1950-01-01" max={today} bind:value={fDay} /></label>
        <label class="field"><span>Title</span>
          <input class="ks-input" bind:value={fTitle} maxlength={HIKE_TITLE_MAX} /></label>
        <label class="field"><span>Description</span>
          <textarea class="ks-input" bind:value={fDescription} maxlength={HIKE_DESCRIPTION_MAX} rows="4"></textarea></label>
        <div class="field">
          <span id="who">Who can see this hike</span>
          <div class="ks-choice" role="radiogroup" aria-labelledby="who" onchange={() => (fPicked = true)}>
            {#each Object.entries(SHARE_WITH) as [v, label] (v)}<label><input type="radio" name="who" value={v} bind:group={fWho} />{label}</label>{/each}
          </div>
          <p class="hint">{whoSees(fWho, { byHand: times === null, signedOut: !$session })}</p>
        </div>
        {#if fWho !== 'PRIVATE'}<HideEndsSwitch bind:checked={fEnds.hidden} hike={null} ends={endsOf(open)} /><RouteFirstSwitch bind:checked={fRouteFirst} />{/if}
        <div class="pair">
          <button type="button" class="ks-btn ks-btn-quiet" disabled={saving} onclick={() => void closeForm()}>Cancel</button>
          <button type="submit" class="ks-btn ks-btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save hike'}</button>
        </div>
      </form>
    {/if}
    {#if waiting}
      <!-- No points yet: no profile to draw. -->
    {:else if open.ascentM !== null}
      <div class="profile"><RouteProfile {stretches} climbM={lineFigures(open).ascentM} /></div>
      {#if open.heightsFrom === 'map' && open.source === 'imported'}<p class="note">Heights read from the map: the file had none.</p>{/if}
    {:else if reading === open.id}
      <p class="note">Reading heights from the map…</p>
    {:else}
      <p class="note">No heights in this route</p>
    {/if}
    {#if open.marks.length}<p class="note">{open.marks.length} marked {open.marks.length === 1 ? 'spot' : 'spots'}</p>{/if}
    {#if !mapped}
      <p class="note">This route is outside the country Spoorsny maps, so the map can't show it. It is kept here, and can still be followed and exported.</p>
    {/if}
    <div class="actions">
      {#if mapped}<button type="button" class="ks-btn ks-btn-wide" class:ks-btn-primary={!walking} disabled={waiting} onclick={() => void showOnMap(open)}>Show on map</button>{/if}
      <div class="pair">
        <button type="button" class="ks-btn" disabled={waiting} onclick={() => void follow(open, false)}>Follow</button>
        <button type="button" class="ks-btn" disabled={waiting} onclick={() => void follow(open, true)}>Follow in reverse</button>
      </div>
      {#if !locked && !walking}<button bind:this={walkedButton} type="button" class="ks-btn ks-btn-wide" onclick={() => void openForm()}>I walked this</button>{/if}
      <div class="pair">
        <button type="button" class="ks-btn ks-btn-quiet" aria-describedby="export-note" disabled={waiting} onclick={() => void exportGpx(open)}>Export GPX</button>
        {#if !locked && !asking}<button bind:this={deleteButton} type="button" class="ks-btn ks-btn-quiet ks-btn-danger" disabled={saving} onclick={() => void ask()}>Delete</button>{/if}
      </div>
      <!-- The file is the hiker's own, so it is whole: said where it is exported, since from there it may be sent on. -->
      <p class="hint" id="export-note">The GPX file has the whole route, where it starts and ends included{open.startedAt !== null ? ', and its times' : ''}.</p>
      {#if asking && !locked}
        <div class="ks-ask-box" role="alertdialog" tabindex="-1" aria-labelledby="del-q" onkeydown={(e) => { if (e.key === 'Escape') void cancel(); }}>
          <p id="del-q">Delete this route? It is removed from every device you use.</p>
          <div class="pair">
            <button bind:this={keepButton} type="button" class="ks-btn" onclick={() => void cancel()}>Cancel</button>
            <button type="button" class="ks-btn ks-btn-danger sure" disabled={deleting || saving} onclick={() => void remove()}>Delete</button>
          </div>
        </div>
      {/if}
    </div>
    {#if locked}<p class="note">Sign in to change routes saved to your account.</p>{/if}
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}
  {:else}
    <div class="top">
      <h1>Routes to follow</h1>
      <!-- With none yet, importing is the empty page's one action, and this button steps aside. -->
      <label class="import" class:busy hidden={!$ready || none}>
        <input bind:this={fileInput} type="file" accept=".gpx,application/gpx+xml,application/xml,text/xml" aria-label="Import GPX file" onchange={onFile} disabled={busy} />
        <span class="ks-btn ks-btn-small ks-btn-primary">{busy ? 'Importing…' : 'Import GPX'}</span>
      </label>
    </div>
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}
    {#if note}<p class="note" role="status">{note}</p>{/if}
    {#if $moveState === 'failed'}
      <MoveFailed />
    {:else if !$ready}
      <p class="ks-muted" role="status">Loading…</p>
    {:else if none}
      <EmptyState text="No routes to follow yet. A route to follow is a line you mean to walk: a GPX file from a friend, a guidebook or a route planner."
        action={{ label: busy ? 'Importing…' : 'Import GPX', busy, run: () => fileInput?.click() }} />
    {:else}
      <ul class="ks-group">
        {#each $ownRoutes as t (t.id)}
          {@const r = routeRowOf(t)}
          <LineRow testid="route-row" href={routeHref(base, t.id)} title={t.name} says={[r.says, ...(unsent.has(t.id) ? [unsent.get(t.id)!] : [])]} shape={r.shape}
            line={{ onMap: t.visible, waiting: r.waiting }} busy={busyOnMap.has(t.id)} onshow={(on) => void turning(t.id, () => setOnMap(t.id, on))} />
        {/each}
      </ul>
    {/if}
  {/if}
</div>

<style>
  .top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem 1rem; margin-bottom: 1rem; }
  .top h1 { margin: 0.25rem 0; }
  .note, .line { font-size: var(--ks-text-md); color: var(--ks-page-muted); }
  .line { margin: 0.2rem 0 0.9rem; font-variant-numeric: tabular-nums; }
  .note { margin: 0.5rem 0; line-height: 1.4; }
  .hint { margin: 0; font-size: var(--ks-text-sm); line-height: 1.4; color: var(--ks-page-muted); }
  .import { display: inline-block; position: relative; flex: none; }
  .import[hidden] { display: none; }
  .import input { position: absolute; inset: 0; opacity: 0; width: 100%; height: 100%; cursor: pointer; }
  .import:focus-within span { outline: 2px solid var(--ks-focus); outline-offset: 2px; }
  .import.busy span { opacity: 0.55; }
  .all { margin: 0 0 0.5rem -0.75rem; }
  .name {
    width: 100%; box-sizing: border-box; font: inherit; font-size: var(--ks-text-xl); font-weight: 700; letter-spacing: -0.01em; color: inherit;
    padding: 0.35rem 0.6rem; margin-left: -0.6rem; background: transparent;
    border: 1px solid transparent; border-radius: 12px; line-height: 1.2; resize: none; field-sizing: content;
  }
  .name:hover, .name:focus { border-color: var(--ks-page-outline); }
  .profile { margin: 1rem 0; }
  .actions { display: grid; gap: 0.6rem; margin-top: 1.25rem; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; }
  .sure { background: color-mix(in srgb, var(--ks-error) 14%, transparent); }
  form { display: grid; gap: 1.1rem; margin: 0.5rem 0 1.75rem; }
  .field { display: grid; gap: 0.3rem; justify-items: start; }
  .field > span { font-weight: 600; }
  .field textarea { resize: vertical; line-height: 1.4; padding-top: 0.6rem; }
  .ks-ask-box p { margin: 0 0 0.6rem; line-height: 1.4; }
  /* One under the other where the answer would not fit on one line. */
  .ks-ask-box .pair { grid-template-columns: repeat(auto-fit, minmax(min(100%, calc(8.5rem * var(--ks-text-scale, 1))), 1fr)); }
  .error { margin: 0.6rem 0 0; color: var(--ks-error); }
</style>
