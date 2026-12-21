<script lang="ts">
  import { get } from 'svelte/store';
  import { hikes, routeNotes, viewer, replaceAll } from '$lib/journal/store';
  import { serialize, parse, merge, exportableHikes, collectTracks, importTracks } from '$lib/journal/io';
  import { loadTracks, trackRecords } from '$lib/tracks/store';
  import { downloadTrackFile } from '$lib/tracks/sync';
  import { NATIVE } from '$lib/native/flag';
  import { api, session, defaultHikeVisibility, setDefaultHikeVisibility, SessionError } from '$lib/account/session';
  import type { Visibility } from '$lib/data/types';
  import DownloadedMaps from '$lib/components/DownloadedMaps.svelte';

  let mode = $state<'merge' | 'replace'>('merge');
  let pending = $state<string | null>(null);
  let fileName = $state<string | null>(null);
  let error = $state<string | null>(null);
  let exportError = $state(false);
  let exporting = $state(false);
  let leftOut = $state(0);

  function current() {
    return { hikes: [...get(hikes).values()], routeNotes: [...get(routeNotes).values()] };
  }

  async function exportJson(): Promise<string> {
    await loadTracks();
    const me = get(session)?.id ?? null;
    const client = api();
    const ensure = me && client
      ? async (id: string) => {
          await downloadTrackFile(client, me, id);
          return get(trackRecords).find((t) => t.id === id);
        }
      : null;
    const found = await collectTracks(get(trackRecords), get(viewer), ensure);
    leftOut = found.leftOut;
    return serialize({
      hikes: exportableHikes([...get(hikes).values()], get(viewer)),
      routeNotes: [...get(routeNotes).values()], tracks: found.tracks
    });
  }

  async function exportData() {
    if (exporting) return;
    exportError = false;
    leftOut = 0;
    exporting = true;
    let json: string;
    try {
      json = await exportJson();
    } catch {
      exportError = true;
      exporting = false;
      return;
    }
    if (NATIVE) {
      try {
        const { shareExport } = await import('$lib/native/export');
        await shareExport(json);
      } catch {
        exportError = true;
      } finally {
        exporting = false;
      }
      return;
    }
    exporting = false;
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = 'spoorsny-data.json'; a.click();
    URL.revokeObjectURL(url);
  }

  // The Android recorder's own account of the last two recordings: when it started and stopped,
  // how late each batch of positions came, and the phone's power state. For explaining gaps.
  let logNote = $state<string | null>(null);
  async function shareLog() {
    logNote = null;
    try {
      const { shareRecordingLog } = await import('$lib/native/track-health');
      await shareRecordingLog();
    } catch (e) {
      logNote = (e as { code?: string }).code === 'NO_LOG'
        ? 'There is no recording log yet. Record a track first.'
        : "Couldn't share the recording log. Try again.";
    }
  }

  // Who sees the hikes logged from now on. A failed save says why and shows the old choice again.
  let shareError = $state<string | null>(null);
  let sharing = $state(false);
  async function changeShare(e: Event) {
    const select = e.currentTarget as HTMLSelectElement;
    shareError = null;
    sharing = true;
    try {
      await setDefaultHikeVisibility(select.value as Visibility);
    } catch (err) {
      shareError = err instanceof SessionError ? err.message : "Couldn't save that. Try again.";
      select.value = get(defaultHikeVisibility);
    } finally {
      sharing = false;
    }
  }

  async function onFile(e: Event) {
    error = null;
    const file = (e.currentTarget as HTMLInputElement).files?.[0];
    fileName = file?.name ?? null;
    pending = file ? await file.text() : null;
  }

  async function applyImport() {
    if (!pending) return;
    try {
      const incoming = parse(pending);
      await replaceAll(merge(current(), incoming, mode, get(viewer)));
      // Tracks are only ever added: one the phone already has stays as it is.
      await importTracks(pending);
      pending = null;
    } catch (err) {
      error = (err as Error).message;
    }
  }
</script>

<div class="ks-page">
  <h1>Settings</h1>

  <DownloadedMaps />

  <h2 class="ks-group-title">Your hikes and notes</h2>
  <div class="ks-group">
    {#if $session}
      <section>
        <label class="ks-row-title" for="share-new">Share new hikes with</label>
        <p class="ks-row-about">Who sees the hikes you log from now on. Hikes already logged keep their setting, and your notes are only ever yours.</p>
        <select id="share-new" value={$defaultHikeVisibility} onchange={changeShare} disabled={sharing}>
          <option value="PRIVATE">Just me</option>
          <option value="FRIENDS">Friends</option>
          <option value="PUBLIC">Everyone</option>
        </select>
        {#if shareError}<p class="error" role="alert">{shareError}</p>{/if}
      </section>
    {/if}
    <section>
      <p class="ks-row-title">Export</p>
      <p class="ks-row-about">A file of your hikes, route notes and tracks, to keep or to move to another phone.</p>
      <button class="ks-btn ks-btn-small" onclick={exportData} disabled={exporting}>Export my data</button>
      {#if leftOut > 0}<p class="ks-muted" role="status">{leftOut === 1
        ? "1 track wasn't on this device and couldn't be downloaded, so it's not in this file."
        : `${leftOut} tracks weren't on this device and couldn't be downloaded, so they're not in this file.`}</p>{/if}
      {#if exportError}<p class="error" role="alert">Couldn't export your data. Try again.</p>{/if}
    </section>
    <section>
      <p class="ks-row-title">Import</p>
      <p class="ks-row-about">Merge adds the file's hikes and notes to the ones here. Replace removes the ones here first.</p>
      <label class="file">
        <input type="file" accept="application/json" aria-label="Import file" onchange={onFile} />
        <span class="ks-btn ks-btn-small">Choose file</span>
        <span class="chosen">{fileName ?? 'No file chosen'}</span>
      </label>
      <div class="ks-choice" role="radiogroup" aria-label="How to import">
        <label><input type="radio" bind:group={mode} value="merge" /> Merge</label>
        <label><input type="radio" bind:group={mode} value="replace" /> Replace</label>
      </div>
      <button class="ks-btn ks-btn-small ks-btn-primary" onclick={applyImport} disabled={!pending}>Apply import</button>
      {#if error}<p class="error">{error}</p>{/if}
    </section>
  </div>

  {#if NATIVE}
    <h2 class="ks-group-title">Track recording</h2>
    <div class="ks-group">
      <section>
        <p class="ks-row-about first">If a recorded track has gaps, the log shows what the phone did during it.</p>
        <button class="ks-btn ks-btn-small" onclick={shareLog}>Share recording log</button>
        {#if logNote}<p class="error" role="alert">{logNote}</p>{/if}
      </section>
    </div>
  {/if}
</div>

<style>
  section { display: grid; gap: 0.6rem; justify-items: start; }
  section .ks-row-about { margin: -0.35rem 0 0.15rem; }
  section .ks-row-about.first { margin-top: 0; }
  /* The browser's file control is unseen over the app's own button: it still takes the tap. */
  .file { position: relative; display: flex; align-items: center; gap: 0.75rem; max-width: 100%; }
  .file input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
  .file:focus-within .ks-btn { outline: 2px solid var(--ks-focus); outline-offset: 2px; }
  .chosen { min-width: 0; font-size: 0.88rem; color: var(--ks-page-muted); overflow-wrap: anywhere; }
  .error { margin: 0; color: var(--ks-error); font-size: 0.9rem; }
</style>
