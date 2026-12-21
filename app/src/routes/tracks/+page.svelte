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
  import { GpxError, parseGpx } from '$lib/tracks/gpx';
  import {
    addTracks, deleteTrack, giveHeights, loadTracks, renameTrack, savedTracks, segmentCoords, setTrackVisible, trackGpx, trackLine,
    trackLocked
  } from '$lib/tracks/store';
  import { viewer } from '$lib/journal/store';
  import { trackRequest } from '$lib/tracks/request';
  import { trackOnMap, trackRegion } from '$lib/tracks/layer';
  import { guidance } from '$lib/map/guidance';
  import { openedTrack } from '$lib/tracks/opened';
  import { terrainReader } from '$lib/tracks/terrain-reader';

  let ready = $state(false);
  let openId = $state<string | null>(null);
  let problem = $state<string | null>(null);
  let note = $state<string | null>(null);
  let busy = $state(false);
  let confirming = $state(false);

  let open = $derived($savedTracks.find((t) => t.id === openId) ?? null);
  // Saved to an account and signed out: shown and used, but not changed.
  let locked = $derived(open ? trackLocked(open, $viewer) : false);
  // One line for the profile: the segments end to end. A gap shows as a step, not a climb.
  let coords = $derived(open ? open.segments.flatMap(segmentCoords) : []);
  let hasHeights = $derived(open?.ascentM != null);
  // Anywhere on the country map, in a region or not.
  let mapped = $derived(open ? trackOnMap(open) : false);

  onMount(async () => {
    await loadTracks().catch(() => {});
    openId = new URLSearchParams(location.search).get('id');
    ready = true;
  });

  // A track that came without heights (a planner's route) gets them from the map's terrain,
  // where the map covers it. Tried when the track is opened; with no signal and no downloaded
  // map it simply stays without, and is tried again next time.
  let { heights = heightsFromMap }: { heights?: (id: string) => Promise<void> } = $props();
  async function heightsFromMap(id: string): Promise<void> {
    const t = $savedTracks.find((x) => x.id === id);
    const region = t ? trackRegion(t) : null;
    if (t && region && t.ascentM === null) await giveHeights(id, terrainReader(region));
  }
  let reading = $state<string | null>(null);
  $effect(() => {
    const id = open?.id;
    if (!id || open?.ascentM != null || locked) return;
    reading = id;
    void heights(id).catch(() => {}).finally(() => { if (reading === id) reading = null; });
  });

  // A file opened from another app (in the Android app): show what became of it, once.
  $effect(() => {
    const o = $openedTrack;
    if (!o) return;
    openedTrack.set(null);
    confirming = false;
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
    if (!confirming) {
      confirming = true;
      setTimeout(() => (confirming = false), 4000);
      return;
    }
    const id = open.id;
    show(null);
    await deleteTrack(id);
  }
</script>

<svelte:head><title>My tracks · Spoorsny</title></svelte:head>

<div class="ks-page">
  {#if open}
    <button type="button" class="ks-btn ks-btn-small ks-btn-quiet all" onclick={() => show(null)}>‹ All tracks</button>
    <input class="name" aria-label="Track name" value={open.name} readonly={locked}
      onchange={(e) => void renameTrack(open!.id, e.currentTarget.value).catch(() => {})} />
    <p class="line">{trackLine(open)}</p>
    {#if hasHeights}
      <div class="profile"><RouteProfile {coords} /></div>
      {#if open.heightsFrom === 'map'}<p class="note">Heights read from the map: the file had none.</p>{/if}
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
      {#if mapped}<button type="button" class="ks-btn ks-btn-primary ks-btn-wide" onclick={() => void showOnMap()}>Show on map</button>{/if}
      <div class="pair">
        <button type="button" class="ks-btn" onclick={() => void follow(false)}>Follow</button>
        <button type="button" class="ks-btn" onclick={() => void follow(true)}>Follow in reverse</button>
      </div>
      <div class="pair">
        <button type="button" class="ks-btn ks-btn-quiet" onclick={() => void exportGpx()}>Export GPX</button>
        {#if !locked}<button type="button" class="ks-btn ks-btn-quiet ks-btn-danger" class:sure={confirming} onclick={() => void remove()}>{confirming ? 'Tap again to delete' : 'Delete'}</button>{/if}
      </div>
    </div>
    {#if locked}<p class="note">Sign in to change tracks saved to your account.</p>{/if}
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}
  {:else}
    <div class="top">
      <h1>My tracks</h1>
      <label class="import" class:busy>
        <input type="file" accept=".gpx,application/gpx+xml,application/xml,text/xml" aria-label="Import GPX file" onchange={onFile} disabled={busy} />
        <span class="ks-btn ks-btn-small ks-btn-primary">{busy ? 'Importing…' : 'Import GPX'}</span>
      </label>
    </div>
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}
    {#if note}<p class="note" role="status">{note}</p>{/if}
    {#if ready && $savedTracks.length === 0}
      <div class="ks-group"><p class="empty">Import a GPX file from a watch or another app to see it on the map and follow it. Tracks you record and save are kept here too. They stay on this device.</p></div>
    {/if}
    {#if $savedTracks.length}
      <ul class="ks-group">
        {#each $savedTracks as t (t.id)}
          <li>
            <button type="button" class="row" onclick={() => show(t.id)}>
              <span class="tname">{t.name}</span>
              <span class="tline">{trackLine(t)}</span>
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
  .tline, .note, .line { font-size: 0.9rem; color: var(--ks-page-muted); }
  .line { margin: 0.2rem 0 0.9rem; }
  .note { margin: 0.5rem 0; line-height: 1.4; }
  .key { padding: 0 0.25rem; font-size: 0.85rem; }
  .import { display: inline-block; position: relative; flex: none; }
  .import input { position: absolute; inset: 0; opacity: 0; width: 100%; height: 100%; cursor: pointer; }
  .import:focus-within span { outline: 2px solid var(--ks-focus); outline-offset: 2px; }
  .import.busy span { opacity: 0.55; }
  .all { margin: 0 0 0.5rem -0.75rem; }
  .name {
    width: 100%; box-sizing: border-box; font: inherit; font-size: 1.5rem; font-weight: 700; letter-spacing: -0.01em; color: inherit;
    padding: 0.35rem 0.6rem; margin-left: -0.6rem; background: transparent;
    border: 1px solid transparent; border-radius: 12px;
  }
  .name:hover, .name:focus { border-color: var(--ks-page-outline); }
  .profile { margin: 0.5rem 0; padding: 0.75rem; background: var(--ks-page-raised); border-radius: var(--ks-radius-card); }
  .actions { display: grid; gap: 0.6rem; margin-top: 1.25rem; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; }
  .sure { background: color-mix(in srgb, var(--ks-error) 14%, transparent); }
  .empty { margin: 0; line-height: 1.45; }
  .error { margin: 0.6rem 0 0; color: var(--ks-error); }
</style>
