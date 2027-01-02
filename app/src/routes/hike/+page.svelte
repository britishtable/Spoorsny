<script lang="ts">
  /**
   * What a hike came to: the figures, its line on a small map over the line planned, the profile,
   * and the places passed; and what the hiker can do with it (HikeActions). Read from the journal on this
   * device, so it opens offline. A hike finished before summaries, with its line here, can be given one.
   */
  import { onMount, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { deletedWords, isOwn, sharedHikeHref, standingOf } from '$lib/friends/own-hikes';
  import HikePhotos from '$lib/components/HikePhotos.svelte';
  import SharedLine from '$lib/components/SharedLine.svelte';
  import CardBody from '$lib/components/CardBody.svelte';
  import LocatorMap from '$lib/components/LocatorMap.svelte';
  import RouteProfile from '$lib/components/RouteProfile.svelte';
  import { session, verified } from '$lib/account/session';
  import { renderShareCard, shareHike } from '$lib/hike/share-image';
  import { cutOf, hidesEnds, pictureNote, pictureOf, type Cut } from '$lib/hike/share-picture';
  import { canReview, hikeName, isLocked, journalLoaded, journalUnreadable, setSummary, viewer, visibleHikes } from '$lib/journal/store';
  import { saDate } from '$lib/journal/sa-date';
  import HikesUnread from '$lib/components/HikesUnread.svelte';
  import MoveFailed from '$lib/components/MoveFailed.svelte';
  import NotTaken from '$lib/components/NotTaken.svelte';
  import { linesReady } from '$lib/library/lines-ready';
  import { moveState } from '$lib/library/move-stores';
  import { ownHikes } from '$lib/library/store';
  import { oldHeights, wantsMapHeights, type SavedTrack } from '$lib/tracks/store';
  import { mapHeightsFor } from '$lib/tracks/heights';
  import { trackRegion } from '$lib/tracks/layer';
  import { terrainReader } from '$lib/tracks/terrain-reader';
  import {
    clockTime, hikeDay, makeSummary, mapLines, profileLine, routeTitle, summaryChips, summaryNow, trackOf, withWalked
  } from '$lib/hike/summary-view';
  import HikeActions from './HikeActions.svelte';

  // The hike named in the address (?id=), read in the browser: the page is prerendered as one shell.
  let id = $state<string | null>(null);
  // A link from a photo's pin on the map opens its viewer.
  let photoId = $state<string | null>(null);
  const linesRead = linesReady();
  let tracksRead = $derived($linesRead);
  onMount(() => {
    const read = () => {
      const at = new URLSearchParams(location.search);
      id = at.get('id') ?? '';
      photoId = at.get('photo');
    };
    read();
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  });

  let hike = $derived(id ? ($visibleHikes.find((h) => h.id === id) ?? null) : null);
  // Its line, as the lists have it.
  let line = $derived(hike && tracksRead ? ($ownHikes.find((o) => o.hike.id === hike.id)?.line ?? null) : null);
  let saved = $derived(hike && line ? trackOf(hike, [line]) : null);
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
  let kept = $derived(hike && summaryNow(hike, track));
  // The figures are of all of the hike's part of the recording, read from it where it is here.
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
  let heading = $derived(routeName ?? (hike ? hikeName(hike) : ''));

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
  let askFor = $derived(hides ? `${hike!.id} ${hike!.pending} ${hike!.line?.uploaded} ${hike!.line?.partWaiting} ${$session?.id}` : null);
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
  /** The hike deleted from this page. */
  let deletedId = $state<string | null>(null);
  function deleted(): void {
    deletedId = id;
    // In place of this page, which Back would find empty. Deleted, whatever comes of going there: the page says so.
    void goto(`${base}/hikes`, { replaceState: true }).catch(() => {});
  }

  function back(): void {
    if (history.length > 1) history.back();
    else location.assign(`${base}/`);
  }
</script>

<svelte:head><title>{heading || 'Hike'} · Spoorsny</title></svelte:head>

<div class="ks-page">
  <button type="button" class="ks-btn ks-btn-small ks-btn-quiet back" onclick={back}>‹ Back</button>
  {#if !hike}
    {#if $moveState === 'failed'}
      <h1>Hike</h1>
      <MoveFailed />
    {:else if $journalUnreadable}
      <h1>Hike</h1>
      <HikesUnread />
    {:else if id === null || (id && !$journalLoaded)}
      <p class="ks-muted" role="status">Loading…</p>
    {:else if deletedId === id}
      <h1>Hike deleted</h1>
      <p role="status">{deletedWords($session !== null)}</p>
      <p><a href="{base}/hikes">Hikes</a></p>
    {:else}
      <h1>Hike</h1>
      <p>This hike isn't on this device.</p>
      <p class="note">It may have been deleted, or saved to an account you are not signed in to.</p>
    {/if}
  {:else}
    <h1>{heading}</h1>
    {#if hike.date}<p class="day">{hikeDay(hike.date)}</p>{/if}
    <NotTaken {hike} />
    {#if summary}<CardBody card={{ title: heading, chips }} short />{/if}
    <!-- As written: friends read the same on their page of it. -->
    {#if hike.description.trim()}<p class="description">{hike.description}</p>{/if}
    {#if summary}
      {#if lines}
        <div class="map">
          <!-- It draws its lines once: where the hike starts or ends elsewhere, it is another map. -->
          {#key `${hike.line?.part?.from} ${hike.line?.part?.to}`}
            <LocatorMap coords={lines.coords} title={heading} routeId={hike.routeId ?? ''} lines={{ track: lines.track, route: lines.route }} />
          {/key}
        </div>
      {/if}
      {#if summary.profile && summary.profile.length > 1}
        <div class="profile"><RouteProfile coords={profileLine(summary.profile)} climbM={track ? summary.actual.ascentM : null} /></div>
      {/if}
    {:else if track}
      <p>No summary yet. One can be made from the hike's line.</p>
      <button type="button" class="ks-btn ks-btn-primary ks-btn-wide" disabled={making} onclick={() => void make()}>
        {making ? 'Making…' : 'Make a summary'}
      </button>
      {#if problem}<p class="error" role="alert">{problem}</p>{/if}
    {:else if tracksRead && !line?.needsFile}
      <p>This hike has no summary.</p>
    {/if}
    {#if tracksRead}{#key hike.id}<HikeActions {hike} {line} name={heading} ondeleted={deleted} />{/key}{/if}
    {#if summary}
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
    {/if}
    {#if sharable}
      <section class="friends" aria-labelledby="friends-title">
        <h2 class="ks-group-title" id="friends-title">With your friends</h2>
        {#if mineAlone}<p>{standing === 'private' ? 'Only you can see this hike.' : 'Only you can see this hike until you share it.'}</p>
        {:else}<SharedLine {hike} />{/if}
        {#if standing === 'shared'}
          <a class="ks-btn ks-btn-wide see" href={sharedHikeHref(base, hike.id)}>See it as your friends do</a>
        {/if}
      </section>
    {/if}
    {#if canReview(hike, saDate(Date.now()))}
      {#key hike.id}<HikePhotos {hike} {track} editable={!isLocked(hike, $viewer)} openId={photoId} />{/key}
    {/if}
  {/if}
</div>

<style>
  .back { margin: 0 0 0.5rem -0.75rem; }
  .ks-page h1 { margin-bottom: 0.2rem; }
  .day { margin: 0 0 0.6rem; color: var(--ks-page-muted); }
  .note { font-size: var(--ks-text-md); color: var(--ks-page-muted); line-height: 1.4; }
  .description { margin: 0.9rem 0; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
  .profile { margin: 1rem 0; }
  .passed li { display: flex; justify-content: space-between; gap: 1rem; }
  .ptime { font-variant-numeric: tabular-nums; color: var(--ks-page-muted); }
  .share { margin-top: 0.75rem; }
  .see { margin-top: 0.6rem; }
  .error { margin: 0.6rem 0 0; color: var(--ks-error); }
</style>
