<script lang="ts">
  /**
   * What a hike came to: the figures, the track on a small map over the line planned, the profile,
   * and the places passed. Read from the journal on this device, so it opens offline. A hike
   * finished before summaries, with its track here, can be given one.
   */
  import { onMount, tick, untrack } from 'svelte';
  import { base } from '$app/paths';
  import { deletedWords, isOwn, sharedHikeHref, standingOf } from '$lib/friends/own-hikes';
  import HikePhotos from '$lib/components/HikePhotos.svelte';
  import SharedLine from '$lib/components/SharedLine.svelte';
  import DeleteHike from '$lib/components/DeleteHike.svelte';
  import HikeSharing from '$lib/components/HikeSharing.svelte';
  import CardBody from '$lib/components/CardBody.svelte';
  import LocatorMap from '$lib/components/LocatorMap.svelte';
  import RouteProfile from '$lib/components/RouteProfile.svelte';
  import { session, verified } from '$lib/account/session';
  import { renderShareCard, shareHike } from '$lib/hike/share-image';
  import { cutOf, hidesEnds, pictureNote, pictureOf, type Cut } from '$lib/hike/share-picture';
  import { canReview, isLocked, journalLoaded, localDate, ownTitle, setSummary, viewer, visibleHikes } from '$lib/journal/store';
  import { loadTracks, trackRecords, oldHeights, wantsMapHeights, type SavedTrack } from '$lib/tracks/store';
  import { mapHeightsFor } from '$lib/tracks/heights';
  import { trackRegion } from '$lib/tracks/layer';
  import { terrainReader } from '$lib/tracks/terrain-reader';
  import {
    clockTime, hikeDay, makeSummary, mapLines, profileLine, routeTitle, summaryChips, trackOf, withWalked
  } from '$lib/hike/summary-view';

  // The hike named in the address (?id=), read in the browser: the page is prerendered as one shell.
  let id = $state<string | null>(null);
  // A link from a photo's pin on the map opens its viewer.
  let photoId = $state<string | null>(null);
  let tracksRead = $state(false);
  onMount(() => {
    const read = () => {
      const at = new URLSearchParams(location.search);
      id = at.get('id') ?? '';
      photoId = at.get('photo');
    };
    read();
    window.addEventListener('popstate', read);
    void loadTracks().catch(() => {}).finally(() => (tracksRead = true));
    return () => window.removeEventListener('popstate', read);
  });

  let hike = $derived(id ? ($visibleHikes.find((h) => h.id === id) ?? null) : null);
  let saved = $derived(hike && tracksRead ? trackOf(hike, $trackRecords) : null);
  // A phone's own heights wander: the map's, where it can be read. Only for this page: opening a hike changes
  // nothing kept, or an old copy of it here could undo what was changed on another phone.
  let ground = $state.raw<{ of: SavedTrack['segments']; heights: (number | null)[][]; terrain: number | undefined } | null>(null);
  $effect(() => {
    const t = saved;
    if (!t || (!wantsMapHeights(t) && t.heightsFrom !== 'map') || ground?.of === t.segments) return;
    const region = trackRegion(t);
    if (!region) return;
    const read = terrainReader(region);
    if (!wantsMapHeights(t) && !oldHeights(t, read.edition)) return;
    let gone = false;
    void mapHeightsFor(t, read).then(
      (heights) => { if (heights && !gone) ground = { of: t.segments, heights, terrain: read.edition }; },
      () => {}
    );
    return () => { gone = true; };
  });
  let track = $derived(saved && ground?.of === saved.segments ? { ...saved, mapHeights: ground.heights, heightsFrom: 'map' as const, terrain: ground.terrain } : saved);
  let kept = $derived(hike?.summary ?? null);
  // The figures are the whole recording's, read from it where it is here.
  let summary = $derived(kept && track ? withWalked(kept, track) : kept);

  // The route's name, read once per route; the hike's own until then, or with no route.
  let routeId = $derived(hike?.routeId ?? null);
  let routeName = $state<string | null>(null);
  $effect(() => {
    const id = routeId;
    routeName = null;
    if (id === null) return;
    let gone = false;
    void routeTitle(id).then((t) => { if (!gone) routeName = t; });
    return () => { gone = true; };
  });
  let heading = $derived(routeName ?? (hike ? (hike.title.trim() || (hike.routeId ? 'Hike' : ownTitle(hike))) : ''));

  let chips = $derived(summary ? summaryChips(summary) : []);
  let lines = $derived(summary ? mapLines(summary) : null);

  let making = $state(false);
  let problem = $state<string | null>(null);
  async function make(): Promise<void> {
    if (!hike || !track || making) return;
    making = true;
    problem = null;
    try {
      await setSummary(hike.id, await makeSummary(hike, track));
    } catch {
      problem = "Couldn't make the summary. Try again.";
    } finally {
      making = false;
    }
  }

  let sharing = $state(false);
  let shareProblem = $state<string | null>(null);
  // A hike that hides its ends is pictured as the server cuts it. Asked for as the page opens, so what the
  // picture will leave out is said before it is shared; and again when the sign-in or what is synced changes.
  let hides = $derived(!!hike && !!summary && hidesEnds(hike, summary));
  let askFor = $derived(hides ? `${hike!.id} ${hike!.pending} ${$trackRecords.find((t) => t.id === hike!.trackId)?.pending} ${$session?.id}` : null);
  let cut = $state.raw<Cut | null>(null);
  let asking: Promise<Cut> | null = null;
  function askCut(): Promise<Cut> {
    const run = cutOf(hike!);
    asking = run;
    void run.then((c) => { if (asking === run) { asking = null; cut = c; } });
    return run;
  }
  $effect(() => {
    if (askFor === null) return;
    cut = null;
    untrack(() => void askCut());
    return () => { asking = null; };
  });

  /** An image of the hike as others may see it: the title, the day, and the line and figures pictureOf allows. */
  async function share(): Promise<void> {
    if (!hike || !summary || sharing) return;
    sharing = true;
    shareProblem = null;
    // The light chrome's tokens, which hold in either scheme: a shared image looks the same.
    const css = getComputedStyle(document.documentElement);
    const token = (name: string) => css.getPropertyValue(name).trim();
    const title = heading;
    const of = hike;
    const came = summary;
    try {
      // One not answered yet is waited for; one that failed is asked for again.
      const got = hides ? (cut !== null && typeof cut !== 'string' ? cut : await (asking ?? askCut())) : null;
      const blob = await renderShareCard({
        title,
        date: of.date ? hikeDay(of.date) : '',
        ...pictureOf(of, came, got),
        colours: {
          page: token('--ks-surface'),
          ink: token('--ks-ink'),
          accent: token('--ks-accent-fill'),
          mark: token('--ks-mark')
        }
      });
      await shareHike(blob, title);
    } catch {
      shareProblem = "Couldn't share the image. Try again.";
    } finally {
      sharing = false;
    }
  }

  // Who it is shared with, and what was said on it: once finished, for the one whose account it is. An account that
  // has not confirmed its address has no friends yet.
  let sharable = $derived(!!hike && isOwn(hike, $session?.id ?? null) && $verified !== false && standingOf(hike) !== 'going');
  let standing = $derived(hike ? standingOf(hike) : null);
  let mineAlone = $derived(standing === 'private' || standing === 'unconfirmed');
  /** Choosing who sees it, here. */
  let choosing = $state(false);
  let chooser = $state<HTMLButtonElement>();
  async function closeChoosing(): Promise<void> {
    choosing = false;
    await tick();
    chooser?.focus();
  }
  /** The hike deleted from this page. */
  let deletedId = $state<string | null>(null);

  // Where its day, notes and description are changed: its route's page.
  let editHref = $derived(hike && hike.routeId !== null && !isLocked(hike, $viewer) ? `${base}/route/${hike.routeId}` : null);

  function back(): void {
    if (history.length > 1) history.back();
    else location.assign(`${base}/`);
  }
</script>

<svelte:head><title>{heading || 'Hike'} · Spoorsny</title></svelte:head>

<div class="ks-page">
  <button type="button" class="ks-btn ks-btn-small ks-btn-quiet back" onclick={back}>‹ Back</button>
  {#if !hike}
    {#if id === null || (id && !$journalLoaded)}
      <p class="ks-muted" role="status">Loading…</p>
    {:else if deletedId === id}
      <h1>Hike deleted</h1>
      <p role="status">{deletedWords($session !== null)}</p>
      <p><a href="{base}/">Go to the map</a></p>
    {:else}
      <h1>Hike</h1>
      <p>This hike isn't on this device.</p>
      <p class="note">It may have been deleted, or saved to an account you are not signed in to.</p>
    {/if}
  {:else}
    <h1>{heading}</h1>
    {#if hike.date}<p class="day">{hikeDay(hike.date)}</p>{/if}
    {#if summary}
      <CardBody card={{ title: heading, chips }} short />
      {#if lines}
        <div class="map">
          <LocatorMap coords={lines.coords} title={heading} routeId={hike.routeId ?? ''} lines={{ track: lines.track, route: lines.route }} />
        </div>
      {/if}
      {#if summary.profile && summary.profile.length > 1}
        <div class="profile"><RouteProfile coords={profileLine(summary.profile)} climbM={track ? summary.actual.ascentM : null} /></div>
      {/if}
      {#if summary.passed.length}
        <h2 class="ks-group-title">Landmarks passed</h2>
        <ul class="ks-group passed">
          {#each summary.passed as p, i (i)}
            <li><span class="pname">{p.name}</span>{#if p.at !== null}{' '}<span class="ptime">{clockTime(p.at)}</span>{/if}</li>
          {/each}
        </ul>
      {/if}
      <button type="button" class="ks-btn ks-btn-primary ks-btn-wide share" disabled={sharing} onclick={() => void share()}>
        {sharing ? 'Making image…' : 'Share'}
      </button>
      {#if hides && cut !== null}<p class="note" role="status">{pictureNote(cut)}</p>{/if}
      {#if shareProblem}<p class="error" role="alert">{shareProblem}</p>{/if}
    {:else if track}
      <p>No summary yet. One can be made from the hike's track.</p>
      <button type="button" class="ks-btn ks-btn-primary ks-btn-wide" disabled={making} onclick={() => void make()}>
        {making ? 'Making…' : 'Make a summary'}
      </button>
      {#if problem}<p class="error" role="alert">{problem}</p>{/if}
    {:else if tracksRead}
      <p>This hike has no summary.</p>
    {/if}
    {#if sharable}
      <section class="friends" aria-labelledby="friends-title">
        <h2 class="ks-group-title" id="friends-title">With your friends</h2>
        {#if mineAlone}<p>{standing === 'private' ? 'Only you can see this hike.' : 'Only you can see this hike until you share it.'}</p>
        {:else}<SharedLine {hike} />{/if}
        {#if choosing}<HikeSharing {hike} onclose={() => void closeChoosing()} />
        {:else}
          <button bind:this={chooser} type="button" class="ks-btn ks-btn-wide" onclick={() => (choosing = true)}>{mineAlone ? 'Share this hike' : 'Change who sees it'}</button>
        {/if}
        {#if standing === 'shared'}
          <a class="ks-btn ks-btn-wide see" href={sharedHikeHref(base, hike.id)}>See it as your friends do</a>
        {/if}
      </section>
    {/if}
    {#if canReview(hike, localDate())}
      {#key hike.id}<HikePhotos {hike} {track} editable={!isLocked(hike, $viewer)} openId={photoId} />{/key}
    {/if}
    {#if editHref}<p><a class="edit" href={editHref}>Edit this hike</a></p>{/if}
    <!-- One still going is discarded, not deleted: from the banner, which ends its recording too. -->
    {#if standing !== 'going'}{#key hike.id}<div class="delete"><DeleteHike {hike} ondeleted={() => (deletedId = id)} /></div>{/key}{/if}
  {/if}
</div>

<style>
  .back { margin: 0 0 0.5rem -0.75rem; }
  .ks-page h1 { margin-bottom: 0.2rem; }
  .day { margin: 0 0 0.6rem; color: var(--ks-page-muted); }
  .note { font-size: var(--ks-text-md); color: var(--ks-page-muted); line-height: 1.4; }
  .profile { margin: 1rem 0; }
  .passed li { display: flex; justify-content: space-between; gap: 1rem; }
  .ptime { font-variant-numeric: tabular-nums; color: var(--ks-page-muted); }
  .share { margin-top: 0.75rem; }
  .edit { display: inline-block; padding: 0.6rem 0; color: var(--ks-accent-text); font-weight: 600; text-underline-offset: 2px; }
  .see { margin-top: 0.6rem; }
  .delete { margin-top: 1rem; }
  .error { margin: 0.6rem 0 0; color: var(--ks-error); }
</style>
