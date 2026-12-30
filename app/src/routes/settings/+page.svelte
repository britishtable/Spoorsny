<script lang="ts">
  import { get } from 'svelte/store';
  import { base } from '$app/paths';
  import { hikes, routeNotes, viewer, replaceAll } from '$lib/journal/store';
  import { serialize, parse, merge, replaceEffect, exportableHikes, exportableNotes, exportableVisits, collectTracks, importTracks, trackIdsIn, type ExportedWords } from '$lib/journal/io';
  import { loadVisits, visitRecords } from '$lib/visits/store';
  import { loadLandmarkIndex } from '$lib/visits/landmark-index';
  import { adoptWhenSignedOut } from '$lib/library/adopt';
  import { deleteLinesOfRemoved } from '$lib/library/remove';
  import { loadTracks, trackRecords } from '$lib/tracks/store';
  import { downloadTrackFile } from '$lib/tracks/sync';
  import { NATIVE } from '$lib/native/flag';
  import { largerText } from '$lib/text-scale';
  import { pocketAlerts } from '$lib/hike/pocket';
  import { errorReports } from '$lib/errors/report';
  import {
    api, session, defaultHikeVisibility, setDefaultHikeVisibility, loadAccountSettings, searchable, setSearchable, SessionError,
    photoBytes, avatarUrl
  } from '$lib/account/session';
  import { photosWifiOnly } from '$lib/photos/settings';
  import { loadPhotos, photoRecords } from '$lib/photos/store';
  import { collectPhotos } from '$lib/photos/export';
  import { fullPhoto } from '$lib/photos/sync';
  import { saDate } from '$lib/journal/sa-date';
  import { ask, loadBlocked, unblockPerson, type BlockedPerson } from '$lib/friends/friends';
  import type { Visibility } from '$lib/data/types';
  import { premiumAnswer } from '$lib/premium/entitlement';
  import { BUYING } from '$lib/premium/store';
  import { concerns } from '$lib/premium/words';
  import { premiumRecord } from '$lib/premium/record';
  import DownloadedMaps from '$lib/components/DownloadedMaps.svelte';
  import PersonRow from '$lib/components/PersonRow.svelte';

  let mode = $state<'merge' | 'replace'>('merge');
  let pending = $state<string | null>(null);
  let fileName = $state<string | null>(null);
  let error = $state<string | null>(null);
  let exportError = $state(false);
  let exporting = $state(false);
  let leftOut = $state(0);
  let wordsLeftOut = $state(false);
  let premiumLeftOut = $state(false);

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
    // The places ticked, named where the list of places can be read (it is kept once it has been).
    await loadVisits().catch(() => {});
    const index = await loadLandmarkIndex(fetch, base);
    const names = new Map((index ?? []).map((r) => [r.id, r.name]));
    const words = me ? await ask((c) => c.GET('/api/v1/me/reactions-and-comments')).then((w) => w as ExportedWords, () => null) : undefined;
    wordsLeftOut = words === null;
    const premium = me ? await premiumRecord() : null;
    premiumLeftOut = premium?.missing ?? false;
    return serialize({
      hikes: exportableHikes([...get(hikes).values()], get(viewer)),
      routeNotes: exportableNotes([...get(routeNotes).values()], get(viewer)), tracks: found.tracks,
      visits: exportableVisits(get(visitRecords), get(hikes), get(viewer), names), words: words ?? undefined,
      premium: premium?.record
    });
  }

  async function exportData() {
    if (exporting) return;
    exportError = false;
    leftOut = 0;
    wordsLeftOut = false;
    premiumLeftOut = false;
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
        ? 'There is no recording log yet. Record a hike first.'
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

  // Friends and privacy: whether people can find this account by name, and who is blocked.
  let searchError = $state<string | null>(null);
  let savingSearch = $state(false);
  async function changeSearchable(e: Event) {
    const box = e.currentTarget as HTMLInputElement;
    searchError = null;
    savingSearch = true;
    try {
      await setSearchable(box.checked);
    } catch (err) {
      searchError = err instanceof SessionError ? err.message : "Couldn't save that. Try again.";
      box.checked = get(searchable);
    } finally {
      savingSearch = false;
    }
  }

  let blocked = $state<BlockedPerson[] | null>(null);
  let blockedNote = $state<string | null>(null);
  let unblockError = $state<string | null>(null);
  let unblocking = $state(false);
  $effect(() => {
    if (!$session) { blocked = null; return; }
    let abandoned = false;
    void loadAccountSettings();
    loadBlocked().then((list) => {
      if (!abandoned) { blocked = list; blockedNote = null; }
    }, (e: unknown) => {
      if (!abandoned) blockedNote = e instanceof Error && e.message ? e.message : "Couldn't load your blocked people.";
    });
    return () => { abandoned = true; };
  });
  async function unblock(p: BlockedPerson) {
    if (unblocking) return;
    unblocking = true;
    unblockError = null;
    try {
      await unblockPerson(p.id);
      blocked = (blocked ?? []).filter((b) => b.id !== p.id);
    } catch (e) {
      unblockError = e instanceof Error && e.message ? e.message : "Couldn't unblock them. Try again.";
    } finally {
      unblocking = false;
    }
  }

  // Photos: a zip of the full photos and what each is, downloaded on the web, shared in the app.
  void loadPhotos().catch(() => {});
  let photosHere = $derived($photoRecords.some((p) => !p.deleted && (p.owner === null || p.owner === $viewer)));
  let exportingPhotos = $state(false);
  let photosError = $state(false);
  let photosLeftOut = $state(0);
  // The phone's share sheet, loaded in the app only. Kept out of any try block: the bundler
  // leaves code inside one alone, and the website's bundle would then carry the phone's code.
  async function sharePhotosOnPhone(name: string, zip: Blob): Promise<boolean> {
    if (NATIVE) {
      const { shareBlob } = await import('$lib/native/export');
      await shareBlob(name, zip, 'Spoorsny photos');
      return true;
    }
    return false;
  }

  // Read afresh: the copy a page's picture left in the browser's cache can't be read by a script.
  async function myPicture(): Promise<Blob> {
    await loadAccountSettings(); // the link stops working after a while
    const url = get(avatarUrl);
    const res = url ? await fetch(url, { cache: 'reload' }) : null;
    if (!res?.ok) throw new Error('no picture');
    return res.blob();
  }

  async function exportPhotos() {
    if (exportingPhotos) return;
    exportingPhotos = true;
    photosError = false;
    photosLeftOut = 0;
    try {
      const me = get(session)?.id ?? null;
      const client = api();
      const ensure = me && client ? (id: string) => fullPhoto(client, me, id) : null;
      const { zip, leftOut } = await collectPhotos(get(viewer), ensure, get(avatarUrl) ? myPicture : null);
      photosLeftOut = leftOut;
      const name = `spoorsny-photos-${saDate(Date.now())}.zip`;
      if (!(await sharePhotosOnPhone(name, zip))) {
        const url = URL.createObjectURL(zip);
        const a = document.createElement('a');
        a.href = url; a.download = name; a.click();
        URL.revokeObjectURL(url);
      }
    } catch {
      photosError = true;
    } finally {
      exportingPhotos = false;
    }
  }

  /** "12.4 MB", in the words of the Photos group. */
  function photoSpace(bytes: number): string {
    if (bytes <= 0) return "You haven't added any photos yet.";
    if (bytes < 1_000_000) return 'Your photos use less than 1 MB of your account.';
    return `Your photos use ${(bytes / 1_000_000).toFixed(1)} MB of your account.`;
  }

  async function onFile(e: Event) {
    error = null;
    confirming = null; // the question was about the file before
    const file = (e.currentTarget as HTMLInputElement).files?.[0];
    fileName = file?.name ?? null;
    pending = file ? await file.text() : null;
  }

  /** What Replace would remove, shown before it runs; null when not asking. */
  let confirming = $state<ReturnType<typeof replaceEffect> | null>(null);
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  // A change of mode puts the question away: "Replace them" must never run a merge.
  $effect(() => { void mode; confirming = null; });

  async function applyImport(confirmed = false) {
    if (!pending) return;
    error = null;
    // As asked, whatever is chosen while it runs.
    const [text, how] = [pending, mode];
    try {
      const incoming = parse(text);
      if (how === 'replace' && !confirmed) {
        confirming = replaceEffect(current(), incoming, get(viewer));
        return;
      }
      confirming = null;
      const merged = () => merge(current(), incoming, how, get(viewer));
      // A hike that goes takes its line with it: left, that would come back as a hike of its own or a route to follow.
      if (how === 'replace') await deleteLinesOfRemoved(current().hikes, merged().hikes, trackIdsIn(text));
      await replaceAll(merged());
      // Tracks are only ever added: one the phone already has stays as it is.
      await importTracks(text);
      // A recording it brought without its hike gets one: signed in, by the sync.
      await adoptWhenSignedOut().catch(() => {});
      pending = null;
    } catch (err) {
      error = (err as Error).message;
    }
  }
</script>

<svelte:head><title>Settings · Spoorsny</title></svelte:head>

<div class="ks-page">
  <h1>Settings</h1>

  <DownloadedMaps />

  <!-- Signed out it is not mentioned: whether Premium is on sale is something the server says of an account. -->
  {#if BUYING && $session && concerns($premiumAnswer)}
    <h2 class="ks-group-title">Premium</h2>
    <div class="ks-group">
      <section>
        <p class="ks-row-title">Spoorsny Premium</p>
        <p class="ks-row-about">{$premiumAnswer?.premium ? 'You have Premium. See your plan and how to manage it.' : 'What it adds, and everything that stays free.'}</p>
        <a class="ks-btn ks-btn-small" href="{base}/premium">{$premiumAnswer?.state ? 'See your plan' : 'See Premium'}</a>
      </section>
    </div>
  {/if}

  <h2 class="ks-group-title">Hikes and notes</h2>
  <div class="ks-group">
    {#if $session}
      <section>
        <label class="ks-row-title" for="share-new">Share new hikes with</label>
        <p class="ks-row-about">Who sees the hikes you log from now on. Hikes already logged keep their setting, and your notes are only ever yours.</p>
        <select id="share-new" class="ks-input share" value={$defaultHikeVisibility} onchange={changeShare} disabled={sharing}>
          <option value="PRIVATE">Just me</option>
          <option value="FRIENDS">Friends</option>
          <option value="PUBLIC">Everyone</option>
        </select>
        {#if shareError}<p class="error" role="alert">{shareError}</p>{/if}
      </section>
      <section>
        <h3 class="ks-row-title">Friends and privacy</h3>
        <label class="switch">
          <span>Let people find me by name</span>
          <input type="checkbox" role="switch" class="ks-switch" checked={$searchable} disabled={savingSearch} onchange={changeSearchable} />
        </label>
        <p class="ks-row-about">Off: only people with your invite link can add you.</p>
        {#if searchError}<p class="error" role="alert">{searchError}</p>{/if}
        <h3 class="ks-row-title">Blocked people</h3>
        {#if blocked && blocked.length}
          <ul class="blocked">
            {#each blocked as p (p.id)}
              <li>
                <PersonRow person={{ ...p, mutualFriends: 0, relation: 'NONE' }} linked={false}>
                  <button type="button" class="ks-btn ks-btn-small" aria-label="Unblock {p.displayName}" disabled={unblocking} onclick={() => void unblock(p)}>Unblock</button>
                </PersonRow>
              </li>
            {/each}
          </ul>
        {:else if blocked}
          <p class="ks-row-about">You haven't blocked anyone.</p>
        {:else if blockedNote}
          <p class="ks-muted" role="status">{blockedNote}</p>
        {/if}
        {#if unblockError}<p class="error" role="alert">{unblockError}</p>{/if}
      </section>
    {/if}
    <section>
      <p class="ks-row-title">Export</p>
      <p class="ks-row-about">A file of your hikes, routes to follow, route notes and comments, to keep or to move to another phone.</p>
      <button class="ks-btn ks-btn-small" onclick={exportData} disabled={exporting}>Export my data</button>
      {#if leftOut > 0}<p class="ks-muted" role="status">{leftOut === 1
        ? "1 hike or route line wasn't on this device and couldn't be downloaded, so it's not in this file."
        : `${leftOut} hike or route lines weren't on this device and couldn't be downloaded, so they're not in this file.`}</p>{/if}
      {#if wordsLeftOut}<p class="ks-muted" role="status">Your comments and reactions couldn't be downloaded, so they're not in this file. Try again with signal.</p>{/if}
      {#if premiumLeftOut}<p class="ks-muted" role="status">What we keep about your Premium couldn't be downloaded, so it's not in this file. Try again with signal.</p>{/if}
      {#if exportError}<p class="error" role="alert">Couldn't export your data. Try again.</p>{/if}
    </section>
    <section>
      <p class="ks-row-title">Export photos</p>
      <p class="ks-row-about">A zip of your hikes' photos at full size, with a list of what each one is, and your profile picture if you have one.</p>
      <button class="ks-btn ks-btn-small" onclick={exportPhotos} disabled={exportingPhotos || !(photosHere || $avatarUrl)}>Export photos</button>
      {#if !photosHere && !$avatarUrl}<p class="ks-muted">No photos to export yet.</p>{/if}
      {#if photosLeftOut > 0}<p class="ks-muted" role="status">{photosLeftOut === 1
        ? "1 photo wasn't on this device and couldn't be downloaded. Try again with signal."
        : `${photosLeftOut} photos weren't on this device and couldn't be downloaded. Try again with signal.`}</p>{/if}
      {#if photosError}<p class="error" role="alert">Couldn't export your photos. Try again.</p>{/if}
    </section>
    <section>
      <p class="ks-row-title">Import</p>
      <p class="ks-row-about">Merge adds the file's hikes and notes to the ones here. Replace removes the ones here first, and asks before it does.</p>
      <label class="file">
        <input type="file" accept="application/json" aria-label="Import file" onchange={onFile} />
        <span class="ks-btn ks-btn-small">Choose file</span>
        <span class="chosen">{fileName ?? 'No file chosen'}</span>
      </label>
      <div class="ks-choice" role="radiogroup" aria-label="How to import">
        <label><input type="radio" bind:group={mode} value="merge" /> Merge</label>
        <label><input type="radio" bind:group={mode} value="replace" /> Replace</label>
      </div>
      <button class="ks-btn ks-btn-small ks-btn-primary" onclick={() => applyImport()} disabled={!pending || confirming !== null}>Apply import</button>
      {#if confirming}
        <div class="confirm" role="alertdialog" aria-labelledby="replace-title" aria-describedby="replace-about">
          <p class="ks-row-title" id="replace-title">Replace what's on this phone?</p>
          <p class="ks-row-about" id="replace-about">
            This removes {count(confirming.hikes, 'hike', 'hikes')} and {count(confirming.notes, 'route note', 'route notes')}
            from this phone and puts the file's in their place. A hike's line goes with it, unless the file has that line.
            {#if confirming.fromAccount > 0}
              {count(confirming.fromAccount, 'of them is', 'of them are')} saved to your account and will be deleted there too.
            {/if}
            It can't be undone: export your data first if you might want them back. Merge keeps everything.
          </p>
          <div class="confirm-actions">
            <button class="ks-btn ks-btn-small ks-btn-danger" onclick={() => applyImport(true)}>Replace them</button>
            <button class="ks-btn ks-btn-small" onclick={() => (confirming = null)}>Cancel</button>
          </div>
        </div>
      {/if}
      {#if error}<p class="error">{error}</p>{/if}
    </section>
  </div>

  <h2 class="ks-group-title">Reading</h2>
  <div class="ks-group">
    <section>
      <label class="switch">
        <span>Larger text</span>
        <input type="checkbox" role="switch" class="ks-switch" bind:checked={$largerText} />
      </label>
      <p class="ks-row-about">Makes the app's text bigger, on top of your phone's own size.</p>
    </section>
  </div>

  <h2 class="ks-group-title">Crash reports</h2>
  <div class="ks-group">
    <section>
      <label class="switch">
        <span>Send crash reports</span>
        <input type="checkbox" role="switch" class="ks-switch" bind:checked={$errorReports} />
      </label>
      <p class="ks-row-about">Sends what went wrong, with no position, hike or route line, or account details.</p>
    </section>
  </div>
  {#if NATIVE || ($session && $photoBytes !== null)}
    <h2 class="ks-group-title">Photos</h2>
    <div class="ks-group">
      {#if NATIVE}
        <section>
          <label class="switch">
            <span>Upload photos on Wi-Fi only</span>
            <input type="checkbox" role="switch" class="ks-switch" bind:checked={$photosWifiOnly} />
          </label>
          <p class="ks-row-about">Photos wait on your phone until you're on Wi-Fi. Hikes and routes to follow still go up on mobile data.</p>
        </section>
      {/if}
      {#if $session && $photoBytes !== null}
        <section>
          <p class="ks-row-about first">{photoSpace($photoBytes)}</p>
        </section>
      {/if}
    </div>
  {/if}

  {#if NATIVE}
    <h2 class="ks-group-title">Recording</h2>
    <div class="ks-group">
      <section>
        <p class="ks-row-about first">If a recorded line has gaps, the log shows what the phone did during it.</p>
        <button class="ks-btn ks-btn-small" onclick={shareLog}>Share recording log</button>
        {#if logNote}<p class="error" role="alert">{logNote}</p>{/if}
      </section>
      <section>
        <label class="switch">
          <span>Alerts in your pocket</span>
          <input type="checkbox" role="switch" class="ks-switch" bind:checked={$pocketAlerts} />
        </label>
        <p class="ks-row-about">Vibrates and shows a notification near a landmark or when you leave the route. Uses the recording's notification.</p>
      </section>
    </div>
  {/if}
</div>

<style>
  section { display: grid; gap: 0.6rem; justify-items: start; }
  section .ks-row-about { margin: -0.35rem 0 0.15rem; }
  section .ks-row-about.first { margin-top: 0; }
  /* The browser's file control is unseen over the app's own button: it still takes the tap. */
  h3.ks-row-title { font-size: inherit; }
  .share { margin-top: 0.6rem; }
  .switch { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
  .blocked { width: 100%; margin: 0; padding: 0; list-style: none; display: grid; gap: 0.5rem; }
  .file { position: relative; display: flex; align-items: center; gap: 0.75rem; max-width: 100%; }
  .file input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
  .file:focus-within .ks-btn { outline: 2px solid var(--ks-focus); outline-offset: 2px; }
  .chosen { min-width: 0; font-size: var(--ks-text-sm); color: var(--ks-page-muted); overflow-wrap: anywhere; }
  .error { margin: 0; color: var(--ks-error); font-size: var(--ks-text-md); }
  .confirm { display: grid; gap: 0.5rem; padding: 0.75rem; border-radius: 0.5rem; border: 1px solid var(--ks-error); width: 100%; box-sizing: border-box; }
  .confirm p { margin: 0; }
  .confirm-actions { display: flex; gap: 0.5rem; flex-wrap: wrap; }
</style>
