<script lang="ts">
  /**
   * My tracks: the tracks kept on this device, imported from GPX files or saved from a
   * recording. Each can be shown on the map, followed, renamed, exported and deleted.
   */
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { goto } from '$app/navigation';
  import { NATIVE } from '$lib/native/flag';
  import RouteProfile from '$lib/components/RouteProfile.svelte';
  import EmptyState from '$lib/components/EmptyState.svelte';
  import { GpxError, parseGpx } from '$lib/tracks/gpx';
  import {
    addTracks, deleteTrack, giveHeights, wantsMapHeights, loadTracks, renameTrack, savedTracks, setTrackVisible, trackGpx, trackLine,
    trackLocked, walkedOf, walkedStretches
  } from '$lib/tracks/store';
  import {
    byHand, HIKE_DESCRIPTION_MAX, HIKE_TITLE_MAX, isLocked, logHike, setSummary, SHARE_WITH, updateHike, viewer, visibilityOf, visibleHikes
  } from '$lib/journal/store';
  import { hikeSummaryHref, makeSummary, summaryAfterHideEnds, trackOf } from '$lib/hike/summary-view';
  import { defaultHikeVisibility, session } from '$lib/account/session';
  import { isToCome, whoSees } from '$lib/friends/own-hikes';
  import { saDate } from '$lib/journal/sa-date';
  import type { Hike, Visibility } from '$lib/data/types';
  import type { SavedTrack } from '$lib/tracks/store';
  import { trackRequest } from '$lib/tracks/request';
  import { trackOnMap, trackRegion } from '$lib/tracks/layer';
  import { guidance } from '$lib/map/guidance';
  import { openedTrack } from '$lib/tracks/opened';
  import { terrainReader } from '$lib/tracks/terrain-reader';
  import { tapAgain } from '$lib/tap-again.svelte';
  import HikePhotos from '$lib/components/HikePhotos.svelte';
  import SharedLine from '$lib/components/SharedLine.svelte';
  import RouteFirstSwitch from '$lib/components/RouteFirstSwitch.svelte';

  let ready = $state(false);
  let openId = $state<string | null>(null);
  // A link from a photo's pin on the map: opens its viewer.
  let photoId = $state<string | null>(null);
  let problem = $state<string | null>(null);
  let note = $state<string | null>(null);
  let busy = $state(false);
  // A hike's track asks in words, and waits for the answer; any other on a second tap.
  let confirming = $state(false);
  const deleting = tapAgain();

  let open = $derived($savedTracks.find((t) => t.id === openId) ?? null);
  // None yet: one sentence and one way on. In the app that is Record (on the map, where the
  // recorder is) and Import stays a plain button; on the website, which cannot record, it is
  // Import, and the header's own Import GPX steps aside so there are not two.
  let none = $derived(ready && $savedTracks.length === 0);
  let fileInput = $state<HTMLInputElement | null>(null);
  // Saved to an account and signed out: shown and used, but not changed.
  let locked = $derived(open ? trackLocked(open, $viewer) : false);
  // Its segments end to end for the profile. The ground between two is not counted: it shows as a step.
  let stretches = $derived(open ? walkedStretches(open) : []);
  let hasHeights = $derived(open?.ascentM != null);
  // Anywhere on the country map, in a region or not.
  let mapped = $derived(open ? trackOnMap(open) : false);
  // Came from the account without its points: nothing that needs them until they arrive.
  let waiting = $derived(open?.needsFile === true);

  /** The hike walked on a track, if any. */
  const hikeOf = (t: SavedTrack, all: Hike[]): Hike | null => all.find((x) => x.trackId === t.id) ?? null;
  let openHike = $derived(open ? hikeOf(open, $visibleHikes) : null);
  // A hike is added or changed only where both it and its track may be changed.
  let hikeEditable = $derived(!locked && (openHike === null || !isLocked(openHike, $viewer)));
  // Deleting a hike's track changes the hike too: only where both may be changed.
  let deletable = $derived(hikeEditable);

  // The hike form: editing the track's hike, or adding one filled in from the track.
  let editing = $state(false);
  let fTitle = $state('');
  let fDescription = $state('');
  let fVisibility = $state<Visibility>('FRIENDS');
  let fHideEnds = $state(true);
  let fRouteFirst = $state(false);
  /** Who it was shared with when the form opened, and whether the hiker has chosen since. */
  let fOpened: Visibility | null = null;
  let fPicked = $state(false);
  // A new hike follows the account's default until they do: it may still be on its way when the form opens.
  $effect(() => { if (editing && !openHike && !fPicked && !savingHike) fVisibility = $defaultHikeVisibility; });
  let savingHike = $state(false);
  function openHikeForm() {
    if (!open) return;
    const hk = openHike;
    fTitle = hk ? hk.title : open.name;
    fDescription = hk?.description ?? '';
    fOpened = hk ? visibilityOf(hk) : null;
    fVisibility = fOpened ?? $defaultHikeVisibility;
    fPicked = false;
    // Nothing on this page to measure the ends against: hidden, the safer way.
    fHideEnds = hk?.hideEnds ?? true;
    fRouteFirst = hk?.routeFirst ?? false;
    problem = null;
    editing = true;
  }
  async function saveHike(e: SubmitEvent) {
    e.preventDefault();
    if (!open || savingHike) return;
    savingHike = true;
    problem = null;
    const visibility = fVisibility;
    const fields = {
      title: fTitle.trim(), description: fDescription, hideEnds: fHideEnds,
      ...(visibility !== 'PRIVATE' && fRouteFirst !== (openHike?.routeFirst ?? false) ? { routeFirst: fRouteFirst } : {})
    };
    try {
      if (openHike) {
        const before = openHike;
        // Its summary follows: hiding the ends takes them out of it, and showing them puts back the
        // line, though never a time once hidden. Worked out before anything is saved, and when
        // hiding, saved first: a failure then leaves the hike as it was, never hidden with its
        // summary still showing the ends.
        const next = before.summary && before.hideEnds !== fields.hideEnds
          ? summaryAfterHideEnds({ ...before, ...fields }, before.summary, trackOf(before, [open]))
          : null;
        if (next && fields.hideEnds) await setSummary(before.id, next);
        await updateHike(before.id, visibility === fOpened ? fields : { ...fields, visibility });
        if (next && !fields.hideEnds) await setSummary(before.id, next);
      } else {
        const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
        await logHike({
          ...fields, visibility, routeId: null, trackId: open.id, notes: '',
          date: open.startedAt === null ? null : saDate(open.startedAt),
          startedAt: iso(open.startedAt), finishedAt: iso(open.endedAt)
        });
      }
      editing = false;
    } catch {
      problem = "Couldn't save the hike. Try again.";
    } finally {
      savingHike = false;
    }
  }

  // A hike finished before summaries, or logged from a track: one made from the track.
  let summarising = $state(false);
  async function summarise() {
    const hk = openHike;
    const t = open && openHike ? trackOf(openHike, [open]) : null;
    if (!hk || !t || summarising) return;
    summarising = true;
    problem = null;
    try {
      await setSummary(hk.id, await makeSummary(hk, t));
    } catch {
      problem = "Couldn't make the summary. Try again.";
    } finally {
      summarising = false;
    }
  }

  onMount(async () => {
    await loadTracks().catch(() => {});
    const q = new URLSearchParams(location.search);
    openId = q.get('id');
    photoId = q.get('photo');
    ready = true;
  });

  // A track that came without heights (a planner's route), or a phone's recording (its GPS
  // heights wander), gets them from the map's terrain, where the map covers it. Tried when the track is opened; with no signal and no downloaded
  // map it simply stays without, and is tried again next time.
  let { heights = heightsFromMap }: { heights?: (id: string) => Promise<void> } = $props();
  async function heightsFromMap(id: string): Promise<void> {
    const t = $savedTracks.find((x) => x.id === id);
    const region = t ? trackRegion(t) : null;
    if (t && region && wantsMapHeights(t)) await giveHeights(id, terrainReader(region));
  }
  let reading = $state<string | null>(null);
  $effect(() => {
    const id = open?.id;
    if (!id || !open || !wantsMapHeights(open) || locked) return;
    reading = id;
    void heights(id).catch(() => {}).finally(() => { if (reading === id) reading = null; });
  });

  // A file opened from another app (in the Android app): show what became of it, once.
  $effect(() => {
    const o = $openedTrack;
    if (!o) return;
    openedTrack.set(null);
    confirming = false;
    deleting.reset();
    openId = o.id ?? null;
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
      const saved = await addTracks(parseGpx(await file.text(), file.name), 'imported');
      if (saved.length === 1) show(saved[0].id);
      else note = `Imported ${saved.length} tracks.`;
    } catch (err) {
      problem = err instanceof GpxError ? err.message : "Couldn't import that file. Try again.";
    } finally {
      busy = false;
      input.value = '';
    }
  }

  function show(id: string | null) {
    openId = id;
    confirming = false;
    deleting.reset();
    editing = false;
    problem = null;
  }

  async function showOnMap() {
    if (!open) return;
    if (!open.visible) await setTrackVisible(open.id, true);
    trackRequest.set({ id: open.id });
    await goto(`${base}/`);
  }

  /** Guidance along the track, on the map where there is one for it. */
  async function follow(reverse: boolean) {
    if (!open) return;
    guidance.set({ kind: 'track', id: open.id, label: open.name, reverse });
    if (mapped) {
      if (!open.visible) await setTrackVisible(open.id, true);
      trackRequest.set({ id: open.id });
    }
    await goto(`${base}/`);
  }

  // The phone's share sheet, loaded in the app only. Kept out of any try block: the bundler
  // leaves code inside one alone, and the website's bundle would then carry the phone's code.
  async function shareOnPhone(name: string, gpx: string, title: string): Promise<boolean> {
    if (NATIVE) {
      const { shareFile } = await import('$lib/native/export');
      await shareFile(name, gpx, title);
      return true;
    }
    return false;
  }

  // The file is the owner's own, so it is whole: said where it is exported, since from there it may be sent on.
  let exportNote = $derived(
    `The GPX file has the whole track, where it starts and ends included${open?.startedAt != null ? ', and its times' : ''}${openHike?.hideEnds ? ', even though your hike hides the ends' : ''}.`
  );

  async function exportGpx() {
    if (!open) return;
    const name = `${open.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'track'}.gpx`;
    const gpx = trackGpx(open);
    try {
      if (await shareOnPhone(name, gpx, open.name)) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([gpx], { type: 'application/gpx+xml' }));
      a.download = name;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      problem = "Couldn't export the track. Try again.";
    }
  }

  async function remove() {
    if (!open) return;
    if (openHike) {
      if (!confirming) {
        confirming = true;
        return;
      }
    } else if (!deleting.tap()) return;
    const t = open;
    const hk = openHike;
    show(null);
    try {
      // The hike first: if it cannot let go of the line, nothing is deleted. It keeps everything
      // else; one with no route or title takes the track's name.
      if (hk) await updateHike(hk.id, { trackId: null, ...(hk.routeId === null && !hk.title.trim() ? { title: t.name } : {}) });
      await deleteTrack(t.id);
    } catch {
      problem = "Couldn't delete the track. Try again.";
    }
  }
</script>

<svelte:head><title>My tracks · Spoorsny</title></svelte:head>

<div class="ks-page">
  {#if open}
    <button type="button" class="ks-btn ks-btn-small ks-btn-quiet all" onclick={() => show(null)}>‹ All tracks</button>
    <input class="name" aria-label="Track name" value={open.name} readonly={locked}
      onchange={(e) => void renameTrack(open!.id, e.currentTarget.value).catch(() => {})} />
    <p class="line">{waiting ? 'Downloading…' : trackLine(open)}</p>
    {#if openHike}<p class="hike">Hike · {SHARE_WITH[visibilityOf(openHike)]}</p>{#if !editing}<SharedLine hike={openHike} known />{/if}{/if}
    {#if editing}
      <form class="hike-form" onsubmit={saveHike}>
        <label class="field"><span>Title</span>
          <input class="ks-input" bind:value={fTitle} maxlength={HIKE_TITLE_MAX} /></label>
        <label class="field"><span>Description</span>
          <textarea class="ks-input" bind:value={fDescription} maxlength={HIKE_DESCRIPTION_MAX} rows="4"></textarea></label>
        <label class="field"><span>Share with</span>
          <select class="ks-input" bind:value={fVisibility} onchange={() => (fPicked = true)}>
            {#each Object.entries(SHARE_WITH) as [v, label] (v)}<option value={v}>{label}</option>{/each}
          </select></label>
        <p class="ends-shown ks-muted">{whoSees(fVisibility, openHike ? { byHand: byHand(openHike), from: isToCome(openHike) ? openHike.date : null, signedOut: !$session }
          : { byHand: open.startedAt === null && open.endedAt === null, signedOut: !$session })}</p>
        <label class="check"><span>Hide where it starts and ends</span><input type="checkbox" role="switch" class="ks-switch" bind:checked={fHideEnds} /></label>
        {#if !fHideEnds && fVisibility !== 'PRIVATE'}<p class="ends-shown ks-muted">Everyone you share this hike with will see exactly where it starts and ends, even if your other hikes hide that place.</p>{/if}
        {#if fVisibility !== 'PRIVATE'}<RouteFirstSwitch bind:checked={fRouteFirst} />{/if}
        <div class="pair">
          <button type="button" class="ks-btn ks-btn-quiet" onclick={() => (editing = false)}>Cancel</button>
          <button type="submit" class="ks-btn ks-btn-primary" disabled={savingHike}>{savingHike ? 'Saving…' : 'Save hike'}</button>
        </div>
      </form>
    {:else if hikeEditable || openHike}
      <div class="hike-acts">
        {#if hikeEditable}<button type="button" class="ks-btn ks-btn-small" onclick={openHikeForm}>{openHike ? 'Edit hike' : 'Add as a hike'}</button>{/if}
        {#if openHike?.summary}
          <a class="ks-btn ks-btn-small" href={hikeSummaryHref(base, openHike.id)}>Summary</a>
        {:else if openHike && trackOf(openHike, [open])}
          <button type="button" class="ks-btn ks-btn-small" disabled={summarising} onclick={() => void summarise()}>{summarising ? 'Making…' : 'Make a summary'}</button>
        {/if}
      </div>
    {/if}
    {#if openHike}
      {#key openHike.id}<HikePhotos hike={openHike} track={open} editable={hikeEditable} openId={photoId} />{/key}
    {/if}
    {#if waiting}
      <!-- No points yet: no profile to draw. -->
    {:else if hasHeights}
      <div class="profile"><RouteProfile {stretches} climbM={walkedOf(open).ascentM} /></div>
      {#if open.heightsFrom === 'map'}<p class="note">{open.mapHeights ? "Profile and climb on the map's heights: a phone's GPS heights wander too far to draw. The track keeps its own." : 'Heights read from the map: the file had none.'}</p>{/if}
    {:else if reading === open.id}
      <p class="note">Reading heights from the map…</p>
    {:else}
      <p class="note">No heights in this track</p>
    {/if}
    {#if open.marks.length}<p class="note">{open.marks.length} marked {open.marks.length === 1 ? 'spot' : 'spots'}</p>{/if}
    {#if !mapped}
      <p class="note">This track is outside the country Spoorsny maps, so the map can't show it. It is kept here, and can still be followed and exported.</p>
    {/if}
    <div class="actions">
      {#if mapped}<button type="button" class="ks-btn ks-btn-primary ks-btn-wide" disabled={waiting} onclick={() => void showOnMap()}>Show on map</button>{/if}
      <div class="pair">
        <button type="button" class="ks-btn" disabled={waiting} onclick={() => void follow(false)}>Follow</button>
        <button type="button" class="ks-btn" disabled={waiting} onclick={() => void follow(true)}>Follow in reverse</button>
      </div>
      <div class="pair">
        <button type="button" class="ks-btn ks-btn-quiet" aria-describedby="export-note" disabled={waiting} onclick={() => void exportGpx()}>Export GPX</button>
        {#if deletable && !(confirming && openHike)}<button type="button" class="ks-btn ks-btn-quiet ks-btn-danger" class:sure={deleting.asking} aria-disabled={deleting.quiet} onclick={() => void remove()}>{deleting.asking ? 'Tap again to delete' : 'Delete'}</button>{/if}
      </div>
      <p class="note export-note" id="export-note">{exportNote}</p>
      {#if confirming && openHike && deletable}
        <div class="ks-ask-box confirm" role="alertdialog" aria-labelledby="del-q">
          <p id="del-q">This also removes the line from your hike. Delete the track?</p>
          <div class="pair">
            <button type="button" class="ks-btn" onclick={() => (confirming = false)}>Cancel</button>
            <button type="button" class="ks-btn ks-btn-danger sure" onclick={() => void remove()}>Delete the track</button>
          </div>
        </div>
      {/if}
    </div>
    {#if !deletable}<p class="note">Sign in to change tracks saved to your account.</p>{/if}
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}
  {:else}
    <div class="top">
      <h1>My tracks</h1>
      <label class="import" class:busy hidden={none && !NATIVE}>
        <input bind:this={fileInput} type="file" accept=".gpx,application/gpx+xml,application/xml,text/xml" aria-label="Import GPX file" onchange={onFile} disabled={busy} />
        <span class="ks-btn ks-btn-small" class:ks-btn-primary={!none}>{busy ? 'Importing…' : 'Import GPX'}</span>
      </label>
    </div>
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}
    {#if note}<p class="note" role="status">{note}</p>{/if}
    {#if none}
      <EmptyState text="No tracks yet. Record a hike or import a GPX file."
        action={NATIVE ? { label: 'Record', href: `${base}/` } : { label: busy ? 'Importing…' : 'Import GPX', run: () => fileInput?.click() }} />
    {/if}
    {#if $savedTracks.length}
      <ul class="ks-group">
        {#each $savedTracks as t (t.id)}
          {@const hk = hikeOf(t, $visibleHikes)}
          <li>
            <button type="button" class="row" onclick={() => show(t.id)}>
              <span class="tname">{t.name}</span>
              <span class="tline">{t.needsFile ? 'Downloading…' : trackLine(t)}</span>
              {#if hk}<span class="tline">Hike · {SHARE_WITH[visibilityOf(hk)]}</span>{/if}
            </button>
            <input type="checkbox" role="switch" class="ks-switch" aria-label="Show {t.name} on the map" checked={t.visible}
              onchange={(e) => void setTrackVisible(t.id, e.currentTarget.checked)} />
          </li>
        {/each}
      </ul>
      <p class="note key">The switch shows a track on the map.</p>
    {/if}
  {/if}
</div>

<style>
  .top { display: flex; align-items: center; justify-content: space-between; gap: 1rem; margin-bottom: 1.1rem; }
  .top h1 { margin: 0.25rem 0; }
  ul { margin-top: 0.5rem; }
  li { display: flex; align-items: center; gap: 0.75rem; padding-top: 0.25rem; padding-bottom: 0.25rem; }
  .row {
    flex: 1; min-width: 0; display: grid; gap: 0.15rem; text-align: left; padding: 0.55rem 0;
    border: 0; background: transparent; color: inherit; font: inherit; min-height: 56px;
  }
  .tname { font-weight: 600; overflow-wrap: anywhere; }
  .tline, .note, .line { font-size: var(--ks-text-md); color: var(--ks-page-muted); }
  .line { margin: 0.2rem 0 0.9rem; }
  .note { margin: 0.5rem 0; line-height: 1.4; }
  .export-note { margin: 0; font-size: var(--ks-text-sm); }
  .key { font-size: var(--ks-text-sm); }
  .import { display: inline-block; position: relative; flex: none; }
  .import[hidden] { display: none; }
  .import input { position: absolute; inset: 0; opacity: 0; width: 100%; height: 100%; cursor: pointer; }
  .import:focus-within span { outline: 2px solid var(--ks-focus); outline-offset: 2px; }
  .import.busy span { opacity: 0.55; }
  .all { margin: 0 0 0.5rem -0.75rem; }
  .name {
    width: 100%; box-sizing: border-box; font: inherit; font-size: var(--ks-text-xl); font-weight: 700; letter-spacing: -0.01em; color: inherit;
    padding: 0.35rem 0.6rem; margin-left: -0.6rem; background: transparent;
    border: 1px solid transparent; border-radius: 12px;
  }
  .name:hover, .name:focus { border-color: var(--ks-page-outline); }
  .profile { margin: 1rem 0; }
  .actions { display: grid; gap: 0.6rem; margin-top: 1.25rem; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; }
  .sure { background: color-mix(in srgb, var(--ks-error) 14%, transparent); }
  .hike { margin: 0 0 0.6rem; font-weight: 600; }
  .hike-acts { display: flex; flex-wrap: wrap; gap: 0.6rem; }
  .ends-shown { margin: 0; line-height: 1.4; font-size: var(--ks-text-sm); }
  .hike-form { display: grid; gap: 1.1rem; margin: 0.5rem 0 1.75rem; }
  .field { display: grid; gap: 0.3rem; font-weight: 600; }
  .field textarea { resize: vertical; line-height: 1.4; padding-top: 0.6rem; }
  .check { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; font-weight: 600; }
  .confirm { margin-top: 0.2rem; }
  .confirm p { margin: 0 0 0.6rem; line-height: 1.4; }
  /* One under the other where the answer would not fit on one line. */
  .confirm .pair { grid-template-columns: repeat(auto-fit, minmax(min(100%, calc(8.5rem * var(--ks-text-scale, 1))), 1fr)); }
  .error { margin: 0.6rem 0 0; color: var(--ks-error); }
</style>
