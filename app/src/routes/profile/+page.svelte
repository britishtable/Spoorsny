<script lang="ts">
  /**
   * A person's profile, as the server cuts it for this reader: picture, name, figures, places and hikes.
   * With no ?id= it is the reader's own. Nothing about anyone else is kept on the device.
   */
  import { onMount, tick, untrack } from 'svelte';
  import { goto } from '$app/navigation';
  import { base } from '$app/paths';
  import { session } from '$lib/account/session';
  import { acceptRequest, blockPerson, blockQuestion, FriendsError, overview, refreshFriends, sendRequest, type Relation } from '$lib/friends/friends';
  import { forgetHikesOf, type FriendHike } from '$lib/friends/hikes';
  import {
    lastOwnProfile, loadProfile, loadProfileHikes, loadProfilePlaces, statsLine, type Profile, type ProfilePlace
  } from '$lib/friends/profile';
  import { markAcceptedSeen, newlyAccepted, refreshNews } from '$lib/friends/news';
  import { loadRouteTitles } from '$lib/friends/route-titles';
  import { REGIONS } from '$lib/map/region';
  import { areaLine } from '$lib/visits/summary';
  import { sharedWith, standingOf } from '$lib/friends/own-hikes';
  import { hikeSummaryHref } from '$lib/hike/summary-view';
  import { journalUnreadable, visibleHikes } from '$lib/journal/store';
  import Avatar from '$lib/components/Avatar.svelte';
  import EmptyState from '$lib/components/EmptyState.svelte';
  import HikesUnread from '$lib/components/HikesUnread.svelte';
  import FriendHikeRow from '$lib/components/FriendHikeRow.svelte';
  import PersonMenu from '$lib/components/PersonMenu.svelte';
  import SupporterBadge from '$lib/components/SupporterBadge.svelte';
  import ReportDialog from '$lib/components/ReportDialog.svelte';

  const WRONG = 'Something went wrong. Try again.';
  const NO_REQUESTS = "You can't ask them from here. Ask them for their invite link.";
  const regionName = (id: string) => REGIONS.find((r) => r.id === id)?.label ?? id;
  /** The server answered and said no: its words. Null when there was no answer, or it was in trouble. */
  const refusal = (e: unknown) => (e instanceof FriendsError && e.status && e.status < 500 ? e.message : null);

  // Who it is for (?id=), read in the browser: the page is prerendered as one shell.
  let named = $state<string | null>(null);
  onMount(() => {
    const read = () => (named = new URLSearchParams(location.search).get('id') ?? '');
    read();
    window.addEventListener('popstate', read);
    void loadRouteTitles();
    return () => window.removeEventListener('popstate', read);
  });
  let reader = $derived($session?.id ?? null);
  let id = $derived(named === null ? null : named || reader);
  let own = $derived(id !== null && id === reader);

  type State =
    | { at: 'loading' | 'gone' | 'offline' }
    | { at: 'refused'; message: string }
    /** `old`: your own, as last known. */
    | { at: 'here'; profile: Profile; old: boolean };
  let view = $state<State>({ at: 'loading' });
  let hikes = $state<FriendHike[]>([]);
  let next = $state<string | null>(null);
  let hikesProblem = $state<string | null>(null);
  let places = $state<Record<string, ProfilePlace[] | 'loading' | { problem: string }>>({});
  let relation = $state<Relation>('NONE');
  let asked = 0;

  async function load(who: string, mine: boolean) {
    const ticket = ++asked;
    view = { at: 'loading' };
    hikes = [];
    next = null;
    hikesProblem = null;
    places = {};
    problem = null;
    confirming = false;
    try {
      const found = await loadProfile(who);
      if (ticket !== asked) return;
      if (!found) { view = { at: 'gone' }; return; }
      relation = found.person.relation;
      view = { at: 'here', profile: found, old: false };
      if (found.stats.hikes > 0) await moreHikes();
    } catch (e) {
      if (ticket !== asked) return;
      const said = refusal(e);
      const last = mine && !said ? lastOwnProfile(who) : null;
      view = last ? { at: 'here', profile: last, old: true } : said ? { at: 'refused', message: said } : { at: 'offline' };
    }
  }
  // Asked again when the reader changes: nothing of one account's view is left for the next.
  $effect(() => {
    if (named === null) return;
    asked++;
    if (!reader || !id) return;
    void load(id, own);
  });

  /**
   * A row of the reader's own: a shared hike opens as others see it, a private one as the hike's own page. Which it
   * is, the journal on this device knows; a hike it does not have yet is taken as shared.
   */
  function ownRow(hikeId: string): { href?: string; note?: string } {
    const h = $visibleHikes.find((x) => x.id === hikeId);
    if (!h) return {};
    const standing = standingOf(h);
    return standing === 'private' || standing === 'unconfirmed' ? { href: hikeSummaryHref(base, hikeId), note: 'Only you' } : { note: sharedWith(h) };
  }

  let loadingHikes = $state(false);
  async function moreHikes() {
    const who = id;
    if (!who) return;
    const ticket = asked;
    loadingHikes = true;
    hikesProblem = null;
    try {
      const page = await loadProfileHikes(who, next ?? undefined);
      if (ticket !== asked) return;
      const have = new Set(hikes.map((h) => h.id));
      hikes = [...hikes, ...page.hikes.filter((h) => !have.has(h.id))];
      next = page.next;
    } catch (e) {
      if (ticket === asked) hikesProblem = refusal(e) ?? 'Hikes need signal.';
    } finally {
      if (ticket === asked) loadingHikes = false;
    }
  }

  /** A region's places, asked for the first time it is opened (and again after a failure). */
  async function openPlaces(region: string) {
    const held = places[region];
    if (!id || held === 'loading' || Array.isArray(held)) return;
    const ticket = asked;
    places[region] = 'loading';
    try {
      const found = await loadProfilePlaces(id, region);
      if (ticket === asked) places[region] = found;
    } catch (e) {
      if (ticket === asked) places[region] = { problem: refusal(e) ?? 'Places need signal.' };
    }
  }

  let profile = $derived(view.at === 'here' ? view.profile : null);
  let old = $derived(view.at === 'here' && view.old);
  let person = $derived(profile?.person ?? null);
  // Here is what "Sam accepted your friend request" leads to: opened, it is no longer new.
  let accepted = $derived(person && $newlyAccepted.some((a) => a.person.id === person.id) ? person.id : null);
  $effect(() => {
    const who = accepted;
    if (who !== null) untrack(() => void markAcceptedSeen(who));
  });
  let figures = $derived(profile ? statsLine(profile.stats) : []);

  let busy = $state(false);
  let problem = $state<string | null>(null);
  async function act(run: () => Promise<void>) {
    if (busy) return;
    busy = true;
    problem = null;
    try {
      await run();
    } catch (e) {
      problem = e instanceof FriendsError ? e.message : WRONG;
    } finally {
      busy = false;
    }
  }
  const add = (who: string) => act(async () => {
    try {
      relation = (await sendRequest(who)).relation;
    } catch (e) {
      // Only people who can be found by name take requests from someone they don't know.
      if (e instanceof FriendsError && e.status === 404) throw new FriendsError(NO_REQUESTS);
      throw e;
    }
    if (relation === 'FRIEND') void load(who, false); // a friend is shown more
  });
  const accept = (who: string) => act(async () => {
    const theirs = () => $overview?.incoming.find((r) => r.person.id === who);
    if (!theirs()) await refreshFriends();
    const request = theirs();
    if (request) await acceptRequest(request.id);
    void load(who, false);
  });

  // Block is asked first, in the words the Friends page uses; afterwards there is no profile left to show.
  let confirming = $state(false);
  const block = (who: string) => act(async () => {
    await blockPerson(who);
    forgetHikesOf(who);
    void refreshNews();
    await goto(`${base}/friends?tab=people`);
  });
  let reporting = $state<HTMLElement | null>(null);
  let blockedToo = false;
  async function closeReport() {
    const opener = reporting;
    reporting = null;
    if (blockedToo) { await goto(`${base}/friends?tab=people`); return; }
    await tick();
    if (opener?.isConnected) opener.focus();
  }
</script>

<svelte:head><title>Profile · Spoorsny</title></svelte:head>

<div class="ks-page">
  {#if named === null}
    <p class="ks-muted" role="status">Loading…</p>
  {:else if !$session}
    <h1>Profile</h1>
    <EmptyState text="Sign in to see profiles." action={{ label: 'Sign in', href: `${base}/account` }} />
  {:else if view.at === 'loading'}
    <p class="ks-muted" role="status">Loading…</p>
  {:else if view.at === 'gone'}
    <h1>Profile</h1>
    <p>This person isn't on Spoorsny, or their profile isn't available to you.</p>
  {:else if view.at === 'offline'}
    <h1>Profile</h1>
    <EmptyState text="Profiles need signal." action={{ label: 'Try again', run: () => id && void load(id, own) }} />
  {:else if view.at === 'refused'}
    <h1>Profile</h1>
    <p class="error" role="alert">{view.message}</p>
  {:else if profile && person}
    {#if old}<p class="ks-muted" role="status">Showing what we last knew.</p>{/if}
    {#if profile.mine}
      <p class="mine">This is your profile. Friends see the hikes you've shared with Friends or Everyone. Anyone else who's signed in
        sees your name, your picture and the hikes you've shared with Everyone. Only you can see your places.</p>
    {/if}
    <div class="top">
      <Avatar {person} size={96} />
      <div class="title">
        <div class="name"><h1>{person.displayName}</h1>{#if person.supporter}<SupporterBadge />{/if}</div>
        {#if profile.mine}
          <a class="change" href="{base}/account">Change your picture</a>
        {:else}
          <div class="acts">
            {#if relation === 'NONE'}
              <button type="button" class="ks-btn ks-btn-small" disabled={busy} onclick={() => void add(person.id)}>Add friend</button>
            {:else if relation === 'REQUEST_SENT'}
              <button type="button" class="ks-btn ks-btn-small" disabled>Request sent</button>
            {:else if relation === 'REQUEST_RECEIVED'}
              <button type="button" class="ks-btn ks-btn-small ks-btn-primary" disabled={busy} onclick={() => void accept(person.id)}>Accept</button>
            {:else}
              <span class="ks-muted">Friends</span>
            {/if}
            <PersonMenu {person} onblock={() => (confirming = true)} onreport={(opener) => { confirming = false; reporting = opener; }} />
          </div>
        {/if}
      </div>
    </div>
    {#if confirming}
      <div class="ks-ask-box confirm" role="group" aria-label="Block {person.displayName}">
        <div>
          <p>{blockQuestion(person.displayName)}</p>
          <div class="pair">
            <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={() => (confirming = false)}>Cancel</button>
            <button type="button" class="ks-btn ks-btn-small ks-btn-danger" disabled={busy} onclick={() => void block(person.id)}>Block</button>
          </div>
        </div>
      </div>
    {/if}
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}

    {#if figures.length}
      <ul class="figures" aria-label="Figures">{#each figures as f (f)}<li>{f}</li>{/each}</ul>
    {:else if profile.mine && $journalUnreadable}
      <HikesUnread />
    {:else if profile.mine}
      <p class="ks-muted">No hikes yet.</p>
    {:else}
      <p class="ks-muted">Nothing shared with you yet.</p>
    {/if}

    {#if profile.places.length}
      <h2 class="ks-group-title">Places</h2>
      <div class="ks-group areas">
        {#each profile.places as a (a.region)}
          {@const held = places[a.region]}
          <details ontoggle={(e) => { if ((e.currentTarget as HTMLDetailsElement).open) void openPlaces(a.region); }}>
            <summary>{areaLine({ name: regionName(a.region), been: a.been, of: a.of })}</summary>
            {#if Array.isArray(held)}
              <ul class="places">
                {#each held as p (p.place.landmarkId)}<li>{p.place.name}{p.times > 1 ? ` · ${p.times} times` : ''}</li>{/each}
              </ul>
            {:else if held && held !== 'loading'}
              <p class="note" role="status">{held.problem}</p>
            {:else}
              <p class="note" role="status">Loading…</p>
            {/if}
          </details>
        {/each}
      </div>
    {/if}

    {#if hikes.length || hikesProblem || loadingHikes}
      <h2 class="ks-group-title">Hikes</h2>
      {#if hikes.length}
        <ul class="ks-posts" aria-label="Hikes">
          {#each hikes as h (h.id)}
            <li><FriendHikeRow hike={h} by={false} {...(profile.mine ? ownRow(h.id) : {})} /></li>
          {/each}
        </ul>
      {:else if loadingHikes}
        <p class="ks-muted" role="status">Loading…</p>
      {/if}
      {#if hikesProblem}<p class="error" role="alert">{hikesProblem}</p>{/if}
      {#if next || (hikesProblem && !hikes.length)}
        <button type="button" class="ks-btn more" disabled={loadingHikes} onclick={() => void moreHikes()}>{hikes.length ? 'Show more' : 'Try again'}</button>
      {/if}
    {/if}
  {/if}
</div>

{#if reporting && person}
  <ReportDialog target={{ type: 'USER', id: person.id, label: person.displayName }} blockUserId={person.id}
    onclose={() => void closeReport()} onsent={({ blocked }) => { if (blocked) { blockedToo = true; forgetHikesOf(person.id); void refreshNews(); } }} />
{/if}

<style>
  .mine { margin: 0 0 1rem; line-height: 1.45; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
  .top { display: flex; align-items: center; gap: 1rem; }
  .title { flex: 1; min-width: 0; }
  .name { display: flex; align-items: center; gap: 0.5rem; }
  h1 { margin: 0; min-width: 0; overflow-wrap: anywhere; }
  .acts { display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; margin-top: 0.4rem; }
  .change { display: inline-flex; align-items: center; min-height: 44px; color: inherit; text-decoration: underline; text-underline-offset: 2px; }
  .confirm { margin-top: 0.75rem; }
  .confirm p { margin: 0 0 0.6rem; line-height: 1.4; }
  .pair { display: flex; gap: 0.6rem; justify-content: flex-end; }
  .error { margin: 0.6rem 0 0; color: var(--ks-error); }
  ul { margin: 0; }
  .figures { display: flex; flex-wrap: wrap; gap: 0.2rem 1.25rem; margin: 1rem 0; padding: 0; list-style: none; font-weight: 600; font-variant-numeric: tabular-nums; }
  .areas > details { padding: 0.35rem 0; }
  summary { display: flex; align-items: center; gap: 0.6rem; min-height: 44px; list-style: none; cursor: pointer; font-weight: 600; }
  summary::-webkit-details-marker { display: none; }
  summary::after {
    content: ''; width: 0.45rem; height: 0.45rem; margin: 0 0.25rem 0 auto;
    border: solid var(--ks-page-muted); border-width: 0 2px 2px 0; transform: rotate(45deg);
  }
  details[open] > summary::after { transform: rotate(225deg); }
  .places { list-style: none; padding: 0 0 0.5rem; }
  .places li { min-height: 44px; display: flex; align-items: center; overflow-wrap: anywhere; }
  .places li + li { border-top: 1px solid var(--ks-page-line); }
  .note { margin: 0; padding: 0.25rem 0 0.75rem; color: var(--ks-page-muted); }
  .more { margin-top: 1.75rem; width: 100%; }
</style>
