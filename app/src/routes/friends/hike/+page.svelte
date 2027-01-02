<script lang="ts">
  /**
   * A hike someone shared, as the server gives it to this reader: the line (without its hidden ends),
   * the figures, their description and review, and their photos. Needs an account and signal; nothing
   * of it is kept on the device. The reader's own hike comes as their friends are given it, with who it is shared
   * with and a way to change that; one that nobody else can open says so instead, and offers to share it.
   */
  import { onMount, tick, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { session } from '$lib/account/session';
  import { blockPerson, blockQuestion, FriendsError } from '$lib/friends/friends';
  import {
    figures, forgetFriendHike, forgetHikesOf, hikeName, sharedDay, sharedHike, type SharedHike
  } from '$lib/friends/hikes';
  import { markSeen, refreshNews } from '$lib/friends/news';
  import DeleteHike from '$lib/components/DeleteHike.svelte';
  import { deletedWords, isOwn, sharedWith, standingOf } from '$lib/friends/own-hikes';
  import { loadRouteTitles, routeTitles } from '$lib/friends/route-titles';
  import { hikeSummaryHref, routeLine } from '$lib/hike/summary-view';
  import { visibleHikes } from '$lib/journal/store';
  import { lineNotSent } from '$lib/hike/line-not-sent';
  import { answerWords } from '$lib/reviews/reviews';
  import Comments from '$lib/components/Comments.svelte';
  import WellDone from '$lib/components/WellDone.svelte';
  import Avatar from '$lib/components/Avatar.svelte';
  import CardBody from '$lib/components/CardBody.svelte';
  import HikeSharing from '$lib/components/HikeSharing.svelte';
  import EmptyState from '$lib/components/EmptyState.svelte';
  import LocatorMap from '$lib/components/LocatorMap.svelte';
  import NotTaken from '$lib/components/NotTaken.svelte';
  import PersonMenu from '$lib/components/PersonMenu.svelte';
  import ReportDialog from '$lib/components/ReportDialog.svelte';
  import SharedPhotos from '$lib/components/SharedPhotos.svelte';

  // The hike named in the address (?id=), read in the browser: the page is prerendered as one shell.
  let id = $state<string | null>(null);
  onMount(() => {
    const read = () => (id = new URLSearchParams(location.search).get('id') ?? '');
    read();
    window.addEventListener('popstate', read);
    void loadRouteTitles();
    return () => window.removeEventListener('popstate', read);
  });

  type State =
    | { at: 'loading' }
    | { at: 'gone' }
    | { at: 'offline' }
    | { at: 'refused'; message: string }
    | { at: 'here'; hike: SharedHike };
  let view = $state<State>({ at: 'loading' });
  let asked = 0;
  /** `again`: the same hike as is showing, which stays on the page until the answer comes, and with no signal after it. */
  async function load(hikeId: string, again = false) {
    const mine = ++asked;
    if (!again) view = { at: 'loading' };
    try {
      const found = await sharedHike(hikeId);
      if (mine === asked) view = found ? { at: 'here', hike: found } : { at: 'gone' };
    } catch (e) {
      if (mine !== asked || (again && view.at === 'here')) return;
      // The server answered and said no (an address not yet confirmed): its words. Anything else is no signal.
      view = e instanceof FriendsError && e.status && e.status < 500 ? { at: 'refused', message: e.message } : { at: 'offline' };
    }
  }
  // Asked again when the reader changes: nothing of one account's view is left for the next.
  let reader = $derived($session?.id ?? null);
  $effect(() => {
    if (id === null) return;
    asked++;
    if (!id || !reader) { view = { at: 'gone' }; return; }
    untrack(() => void load(id!));
  });

  // The reader's own, as the journal on this device has it: who it is shared with is read from there, and changed there.
  let own = $derived(id ? ($visibleHikes.find((x) => x.id === id && isOwn(x, reader)) ?? null) : null);
  let standing = $derived(own ? standingOf(own) : null);
  /** Nobody else can open it, whatever the server last heard. */
  let kept = $derived(standing !== null && standing !== 'shared');
  // A change made here reaches the server a moment later (or once there is signal): then the page is asked for again.
  let unsent = $derived(own?.pending ?? false);
  let waited = false;
  $effect(() => {
    const now = unsent;
    untrack(() => {
      if (waited && !now && id && reader && !kept) void load(id, view.at === 'here' && view.hike.id === id);
    });
    waited = now;
  });
  /** The reader's own, deleted from this page. */
  let deletedId = $state<string | null>(null);
  function deleted() {
    deletedId = id;
    void refreshNews();
  }
  let sharing = $state(false);
  let changer = $state<HTMLElement>();
  async function closeSharing() {
    sharing = false;
    await tick();
    changer?.focus();
  }
  $effect(() => { void id; untrack(() => { sharing = false; }); });

  let hike = $derived(view.at === 'here' ? view.hike : null);
  let heading = $derived(hike ? hikeName(hike, $routeTitles) : own ? hikeName(own, $routeTitles) : 'Hike');
  // Shown to its owner: what was said on it has been seen.
  let looking = $derived(hike?.mine && !kept ? hike.id : null);
  $effect(() => {
    const seen = looking;
    if (seen !== null) untrack(() => void markSeen(seen).then(refreshNews));
  });
  // A friend's: once its comments are read, what came after the reader's own is no longer new.
  function onread(mine: boolean) {
    if (mine && hike && !hike.mine) void markSeen(hike.id).then(refreshNews);
  }
  let firstName = $derived(hike ? hike.person.displayName.trim().split(/\s+/)[0] : '');
  let chips = $derived(hike ? figures(hike) : []);
  let reviewWords = $derived(hike?.review ? answerWords({ ...hike.review, displayName: '', reviewId: '', month: null, dateRecorded: false }) : []);
  let hasReview = $derived(!!hike?.review && (reviewWords.length > 0 || !!hike.review.note || !!hike.review.safetyNote));

  // Photos the reader has just reported are gone from the page, and from the map with them.
  let reported = $state<string[]>([]);
  let photos = $derived((hike?.photos ?? []).filter((p) => !reported.includes(p.id)));
  let pins = $derived(photos.flatMap((p) => (p.pin ? [{ id: p.id, at: p.pin }] : [])));
  let openPhoto = $state<string | null>(null);

  // With no track sent, the route's own line, when the hike is on a route that has one.
  // No line is sent both when there is no track and when all of it lies in the hidden ends: the caption says neither.
  let theirRoute = $state<[number, number][] | null>(null);
  $effect(() => {
    const h = hike;
    theirRoute = null;
    if (!h || h.line || !h.routeId) return;
    let stale = false;
    void routeLine(h.routeId).then((l) => { if (!stale) theirRoute = l; });
    return () => { stale = true; };
  });
  const middle = (all: [number, number][]) => {
    const lons = all.map((p) => p[0]);
    const lats = all.map((p) => p[1]);
    return { lon: (Math.min(...lons) + Math.max(...lons)) / 2, lat: (Math.min(...lats) + Math.max(...lats)) / 2, zoom: 13 };
  };
  let map = $derived.by(() => {
    if (!hike) return null;
    if (hike.line?.length) {
      const b = hike.bbox;
      const coords = b ? { lon: (b[0] + b[2]) / 2, lat: (b[1] + b[3]) / 2, zoom: 13 } : middle(hike.line.flat());
      return { coords, lines: { track: hike.line, route: null }, routeOnly: false };
    }
    if (theirRoute) return { coords: middle(theirRoute), lines: { track: [], route: theirRoute }, routeOnly: true };
    return null;
  });

  const list = `${base}/friends?tab=hikes`;

  // Block: asked first, in the words the Friends page uses.
  let confirming = $state(false);
  let busy = $state(false);
  /** What is said on a hike is for its owner and their friends: nobody else is shown it, or told that it is there. */
  let inCompany = $derived(!!hike && (hike.mine || hike.person.relation === 'FRIEND'));
  /** Counts blocks made from the comments, so that who said well done is asked again. */
  let blocks = $state(0);
  async function onblocked(personId: string) {
    forgetHikesOf(personId);
    if (personId === hike?.person.id) await goto(list);
    else blocks++;
    void refreshNews();
  }
  let problem = $state<string | null>(null);
  async function block() {
    if (!hike || busy) return;
    busy = true;
    problem = null;
    try {
      await blockPerson(hike.person.id);
      forgetHikesOf(hike.person.id);
      void refreshNews();
      await goto(list);
    } catch (e) {
      problem = e instanceof FriendsError ? e.message : 'Something went wrong. Try again.';
    } finally {
      busy = false;
    }
  }

  // Report: once it has gone through the hike is out of the list, and closing the dialog goes back there.
  let reporting = $state<HTMLElement | null>(null);
  let sent = false;
  function onsent({ blocked }: { blocked: boolean }) {
    if (!hike) return;
    sent = true;
    forgetFriendHike(hike.id);
    if (blocked) forgetHikesOf(hike.person.id);
    void refreshNews();
  }
  async function closeReport() {
    const opener = reporting;
    reporting = null;
    if (sent) { await goto(list); return; }
    await tick();
    if (opener?.isConnected) opener.focus();
  }

  function back(): void {
    if (history.length > 1) history.back();
    else location.assign(list);
  }
</script>

<svelte:head><title>{heading} · Spoorsny</title></svelte:head>

{#snippet ownPanel(words: string)}
  <section class="own" aria-label="Your hike">
    <!-- A line held back from it is said here too, with its button: this is where who sees the hike is changed. -->
    {#if own}<NotTaken hike={own} />{/if}
    <p class="lead">{words}</p>
    {#if own && standing !== 'going'}
      {#if standing === 'shared' || standing === 'later'}
        <p>{sharedWith(own)}.{own.visibility === 'PUBLIC' ? ' Only you and your friends see who said well done, and the comments.' : ''}</p>
      {/if}
      {#if own.syncError}<p class="error">Couldn't send it: {own.syncError}</p>
      {:else}
        {#if lineNotSent(own.line)}<p class="error">{lineNotSent(own.line)}</p>{/if}
        {#if own.pending}<p role="status">{standing === 'private' || standing === 'unconfirmed' ? 'Not sent yet. If the hike was shared before, it still is until then.' : 'Your changes are not sent yet. They go when you have signal.'}</p>{/if}
      {/if}
      {#if sharing}<HikeSharing hike={own} onclose={() => void closeSharing()} />{/if}
    {/if}
    {#if !sharing}
      <div class="own-acts">
        {#if own && standing !== 'going'}
          {@const mineAlone = standing === 'private' || standing === 'unconfirmed'}
          <button bind:this={changer} type="button" class="ks-btn ks-btn-small" class:ks-btn-primary={mineAlone}
            onclick={() => (sharing = true)}>{mineAlone ? 'Share this hike' : 'Change who sees it'}</button>
        {/if}
        {#if own}<a class="ks-btn ks-btn-small ks-btn-quiet" href={hikeSummaryHref(base, own.id)}>Your own page</a>{/if}
        {#if own && standing !== 'going'}<DeleteHike hike={own} ondeleted={deleted} />{/if}
      </div>
    {/if}
  </section>
{/snippet}

<div class="ks-page">
  <button type="button" class="ks-btn ks-btn-small ks-btn-quiet back" onclick={back}>‹ Back</button>
  {#if id !== null && deletedId === id}
    <h1>Hike deleted</h1>
    <p role="status">{deletedWords(true)}</p>
    <p><a href="{base}/profile">Your profile</a></p>
  {:else if own && kept}
    <h1>{heading}</h1>
    {@render ownPanel(standing === 'private' ? 'Only you can see this hike. Nobody can say something on it until you share it.'
      : standing === 'going' ? 'You are still on this hike. Friends can see it once you end it.'
      : standing === 'later' ? 'Nobody else can see this hike before its day.'
      : 'Only you can see this hike until you share it. When you logged it by hand, friends were not shown hikes like it.')}
  {:else if id === null || view.at === 'loading'}
    <p class="ks-muted" role="status">Loading…</p>
  {:else if view.at === 'gone' && own}
    <h1>{heading}</h1>
    {@render ownPanel(own.pending ? 'Your friends can see this hike once it has been sent.' : "Your friends can't open this hike at the moment.")}
  {:else if view.at === 'gone'}
    <h1>Hike</h1>
    <p>This hike isn't available. It may have been removed, or it isn't shared with you.</p>
  {:else if view.at === 'offline'}
    <h1>Hike</h1>
    <EmptyState text={own ? 'What your friends see needs signal.' : "Friends' hikes need signal."} action={{ label: 'Try again', run: () => id && void load(id) }} />
  {:else if view.at === 'refused'}
    <h1>Hike</h1>
    <p class="error" role="alert">{view.message}</p>
  {:else if hike}
    <div class="top">
      <div class="title">
        <h1>{heading}</h1>
        <p class="by"><Avatar person={hike.person} size={28} /><a href="{base}/profile?id={encodeURIComponent(hike.person.id)}">{hike.person.displayName}</a>{hike.date ? ` · ${sharedDay(hike.date)}` : hike.loggedByHand ? ' · Date not recorded' : ''}{hike.loggedByHand ? ' · Logged by hand' : ''}</p>
      </div>
      {#if !hike.mine}
        <PersonMenu person={hike.person} blockLabel="Block {firstName}" reportLabel="Report this hike"
          onblock={() => (confirming = true)} onreport={(opener) => { confirming = false; reporting = opener; }} />
      {/if}
    </div>
    {#if hike.mine}
      {@render ownPanel(own?.visibility === 'PUBLIC' ? 'Your hike, as others see it.' : 'Your hike, as your friends see it.')}
    {/if}
    {#if confirming}
      <div class="ks-ask-box confirm" role="group" aria-label="Block {hike.person.displayName}">
        <div>
          <p>{blockQuestion(hike.person.displayName)}</p>
          <div class="pair">
            <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={() => (confirming = false)}>Cancel</button>
            <button type="button" class="ks-btn ks-btn-small ks-btn-danger" disabled={busy} onclick={() => void block()}>Block</button>
          </div>
        </div>
      </div>
    {/if}
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}

    {#if map}
      <div class="map">
        {#key map.routeOnly}
          <LocatorMap coords={map.coords} title={heading} routeId="" lines={map.lines} {pins} onpin={(photoId) => (openPhoto = photoId)} />
        {/key}
        {#if hike.loggedByHand}<p class="caption">{map.routeOnly
          ? `The route's line. ${hike.mine ? 'You' : firstName} logged this hike by hand.` : `${hike.mine ? 'You' : firstName} added this line from a file.`}</p>
        {:else if map.routeOnly}<p class="caption">The route's line, not {hike.mine ? 'your' : `${firstName}'s`} own line.</p>{/if}
      </div>
    {/if}

    {#if chips.length}<CardBody card={{ title: heading, chips }} short />{/if}
    {#if hike.endsHidden}<p class="ends">Where the line starts and ends is left off, and the figures are for the part shown.</p>{/if}

    {#if inCompany}{#key blocks}<WellDone target={{ type: 'HIKE', id: hike.id }} canReact={!hike.mine} />{/key}{/if}

    {#if hike.description}<p class="description">{hike.description}</p>{/if}

    {#if hasReview && hike.review}
      <section class="review">
        <h2>{hike.mine ? 'Your review' : `${firstName}'s review`}</h2>
        {#if reviewWords.length}<p class="ans">{reviewWords.join(', ')}</p>{/if}
        <!-- The space is explicit {' '}: Svelte 5 trims whitespace at an element's edge. -->
        {#if hike.review.safetyNote}<p class="text"><span class="ks-muted">What happened:</span>{' '}{hike.review.safetyNote}</p>{/if}
        {#if hike.review.note}<p class="text">{hike.review.note}</p>{/if}
      </section>
    {/if}

    <SharedPhotos {photos} reportable={!hike.mine} bind:open={openPhoto} onreported={(photoId) => (reported = [...reported, photoId])} />

    {#if inCompany}<Comments target={{ type: 'HIKE', id: hike.id }} {onread} onblocked={(personId) => void onblocked(personId)} />{/if}
  {/if}
</div>

{#if reporting && hike}
  <ReportDialog target={{ type: 'HIKE', id: hike.id, label: `${hike.person.displayName}'s hike` }} blockUserId={hike.person.id}
    onclose={() => void closeReport()} {onsent} />
{/if}

<style>
  .back { margin-bottom: 0.5rem; }
  .top { display: flex; align-items: flex-start; justify-content: space-between; gap: 0.75rem; }
  .title { min-width: 0; }
  h1 { margin: 0; overflow-wrap: anywhere; }
  .by a { color: inherit; padding: 0.35rem 0; }
  .by :global(.avatar) { display: inline-grid; vertical-align: middle; margin-right: 0.5rem; }
  .by { margin: 0.25rem 0 0; color: var(--ks-page-muted); overflow-wrap: anywhere; }
  .own { margin: 1rem 0 1.25rem; display: grid; gap: 0.5rem; }
  .own p { margin: 0; line-height: 1.45; }
  .own .lead { font-weight: 600; }
  .own-acts { display: flex; flex-wrap: wrap; gap: 0.5rem; }
  .confirm { margin-top: 0.75rem; }
  .confirm p { margin: 0 0 0.6rem; line-height: 1.4; }
  .pair { display: flex; gap: 0.6rem; justify-content: flex-end; }
  .error { margin: 0.6rem 0 0; color: var(--ks-error); }
  .map { --ks-locator-height: 18rem; }
  .caption { margin: -0.5rem 0 1rem; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
  .ends { margin: 0.5rem 0 1rem; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
  .description { margin: 1rem 0; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
  .review { margin: 1rem 0; }
  h2 { font-size: var(--ks-text-lg); margin: 0.25rem 0; }
  .ans, .text { margin: 0.35rem 0 0; line-height: 1.45; overflow-wrap: anywhere; }
</style>
