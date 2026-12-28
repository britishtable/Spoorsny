<script lang="ts">
  /**
   * Friends, in two tabs. Hikes: what your friends have walked and shared, newest first. People: find
   * people by name, answer requests, and see who you're friends with. Needs an account and a signal;
   * with none, it shows what it last knew.
   */
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import { base } from '$app/paths';
  import { avatarUrl, friendsIntroSeen, loadAccountSettings, session } from '$lib/account/session';
  import {
    acceptRequest, blockPerson, blockQuestion, cancelRequest, declineRequest, friendsOffline, FriendsError, overview, refreshFriends, removeFriend, searchPeople, sendRequest,
    type Person, type Relation
  } from '$lib/friends/friends';
  import { forgetHikesOf, friendsHikes, hikeName, loadFriendsHikes, loadMoreFriendsHikes, saidLine } from '$lib/friends/hikes';
  import {
    acceptedCount, acceptedEarlier, acceptedWords, answersLine, hikeNews, newAnswers, newlyAccepted, newsCount, newsLine, refreshNews, seenAnswers, seenNews,
    type HikeAnswers
  } from '$lib/friends/news';
  import { firstName } from '$lib/friends/social';
  import { sharedHikeHref } from '$lib/friends/own-hikes';
  import { loadRouteTitles, routeTitles } from '$lib/friends/route-titles';
  import Avatar from '$lib/components/Avatar.svelte';
  import EmptyState from '$lib/components/EmptyState.svelte';
  import Faces from '$lib/components/Faces.svelte';
  import FriendHikeRow from '$lib/components/FriendHikeRow.svelte';
  import InviteCard from '$lib/components/InviteCard.svelte';
  import FriendsIntro from '$lib/components/FriendsIntro.svelte';
  import FriendsWelcome from '$lib/components/FriendsWelcome.svelte';
  import PersonMenu from '$lib/components/PersonMenu.svelte';
  import PersonRow from '$lib/components/PersonRow.svelte';
  import ReportDialog from '$lib/components/ReportDialog.svelte';

  const SEARCH_DELAY_MS = 300;
  const SEARCH_MIN = 3;

  // What the page knows when it opens: the account's settings (is the intro done?) and the friends.
  $effect(() => {
    if (!$session) return;
    void loadAccountSettings();
    void refreshFriends();
    void refreshNews();
  });
  $effect(() => {
    if ($hikeNews.length || $seenNews.length || $newAnswers.length || $seenAnswers.length) void loadRouteTitles();
  });

  // The tab: the one the address names (?tab=people), else People when there is nobody yet, someone is
  // waiting for an answer, or an accepted request is all that is new, else Hikes. Decided once; after that it only changes when the reader changes it.
  type Tab = 'hikes' | 'people';
  const TABS: { id: Tab; label: string }[] = [{ id: 'hikes', label: 'Hikes' }, { id: 'people', label: 'People' }];
  let tab = $state<Tab | null>(null);
  let addressRead = $state(false);
  const named = (): Tab | null => {
    const t = new URLSearchParams(location.search).get('tab');
    return t === 'hikes' || t === 'people' ? t : null;
  };
  onMount(() => {
    const read = () => { const t = named(); if (t) tab = t; };
    read();
    addressRead = true;
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  });
  $effect(() => {
    if (!addressRead || tab !== null) return;
    const o = $overview;
    if (o) tab = o.friends.length === 0 || o.incoming.length > 0 || ($acceptedCount > 0 && $newsCount === 0) ? 'people' : 'hikes';
    // Nothing known and no signal: the Hikes tab says so, and offers to try again.
    else if ($friendsOffline) tab = 'hikes';
  });
  function choose(t: Tab) {
    tab = t;
    const u = new URL(location.href);
    u.searchParams.set('tab', t);
    history.replaceState(history.state, '', `${u.pathname}${u.search}${u.hash}`);
  }
  let tablist = $state<HTMLElement>();
  /** The ARIA tab pattern: arrows, Home and End move to a tab and show it. */
  function onTabKey(e: KeyboardEvent) {
    const at = TABS.findIndex((t) => t.id === tab);
    const to = e.key === 'ArrowRight' ? (at + 1) % TABS.length
      : e.key === 'ArrowLeft' ? (at - 1 + TABS.length) % TABS.length
      : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    choose(TABS[to].id);
    void tick().then(() => tablist?.querySelector<HTMLElement>(`#friends-tab-${TABS[to].id}`)?.focus());
  }
  let waiting = $derived($overview?.incoming.length ?? 0);
  let hikesLabel = $derived($newsCount > 0 ? `Hikes, news on ${$newsCount} ${$newsCount === 1 ? 'hike' : 'hikes'}` : undefined);
  /** What was seen on the reader's own hikes: a few at first, so friends' hikes stay near the top. */
  const SEEN_AT_FIRST = 3;
  let allSeen = $state(false);
  let seen = $derived(allSeen ? $seenNews : $seenNews.slice(0, SEEN_AT_FIRST));
  let allAnswersSeen = $state(false);
  let answersSeen = $derived(allAnswersSeen ? $seenAnswers : $seenAnswers.slice(0, SEEN_AT_FIRST));
  let allAccepted = $state(false);
  let acceptedShown = $derived(allAccepted ? $acceptedEarlier : $acceptedEarlier.slice(0, SEEN_AT_FIRST));
  let peopleLabel = $derived(waiting > 0 || $acceptedCount > 0
    ? ['People', ...(waiting > 0 ? [`${waiting} new ${waiting === 1 ? 'request' : 'requests'}`] : []),
      ...($acceptedCount > 0 ? [acceptedWords($acceptedCount)] : [])].join(', ')
    : undefined);

  // Friends' hikes: asked for when the Hikes tab shows, and again by "Try again".
  let hikesState = $state<'loading' | 'ready' | 'offline'>('loading');
  let hikesProblem = $state<string | null>(null);
  let hikesAsk = 0;
  async function loadHikes() {
    const mine = ++hikesAsk;
    hikesProblem = null;
    if (!$friendsHikes.loaded) hikesState = 'loading';
    try {
      await loadFriendsHikes();
      if (mine === hikesAsk) hikesState = 'ready';
    } catch (e) {
      if (mine !== hikesAsk) return;
      // The server answered and said no (an address not yet confirmed): its words. Anything else is no signal.
      if (e instanceof FriendsError && e.status && e.status < 500) { hikesProblem = e.message; hikesState = 'ready'; }
      else hikesState = 'offline';
    }
  }
  let noFriends = $derived($overview !== null && $overview.friends.length === 0);
  $effect(() => {
    if (!$session || tab !== 'hikes' || noFriends) return;
    void loadRouteTitles();
    // Asked once each time the tab shows: what the load itself reads and writes must not ask again.
    untrack(() => void loadHikes());
  });
  let loadingMore = $state(false);
  async function showMore() {
    if (loadingMore) return;
    loadingMore = true;
    hikesProblem = null;
    try {
      await loadMoreFriendsHikes();
    } catch (e) {
      hikesProblem = e instanceof FriendsError ? e.message : 'Something went wrong. Try again.';
    } finally {
      loadingMore = false;
    }
  }

  let problem = $state<string | null>(null);
  let busy = $state(false);
  /** Runs a change; a refusal, or no signal, says why at the top. */
  async function act(change: () => Promise<unknown>) {
    if (busy) return;
    busy = true;
    problem = null;
    try {
      await change();
    } catch (e) {
      problem = e instanceof FriendsError ? e.message : 'Something went wrong. Try again.';
    } finally {
      busy = false;
    }
  }

  // Search: from 3 letters, a moment after typing stops.
  let query = $state('');
  let results = $state<Person[] | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let asked = 0;
  function onSearchInput() {
    clearTimeout(timer);
    asked++;
    if (query.trim().length < SEARCH_MIN) {
      results = null;
      return;
    }
    const q = query.trim();
    const ticket = asked;
    timer = setTimeout(async () => {
      try {
        const found = await searchPeople(q);
        if (ticket === asked) { results = found; problem = null; }
      } catch (e) {
        if (ticket !== asked) return;
        results = null;
        problem = e instanceof FriendsError ? e.message : 'Something went wrong. Try again.';
      }
    }, SEARCH_DELAY_MS);
  }
  onDestroy(() => clearTimeout(timer));

  /**
   * A search result as it stands now: what the overview knows wins over what the search saw a moment ago.
   * Every relation is one the overview lists, so once it is loaded, someone on none of its lists is NONE
   * (a request cancelled, or a friend removed, since the search).
   */
  function relationOf(p: Person): Relation {
    const o = $overview;
    if (!o) return p.relation;
    if (o.friends.some((f) => f.id === p.id)) return 'FRIEND';
    if (o.outgoing.some((r) => r.person.id === p.id)) return 'REQUEST_SENT';
    if (o.incoming.some((r) => r.person.id === p.id)) return 'REQUEST_RECEIVED';
    return 'NONE';
  }
  const requestFrom = (p: Person) => $overview?.incoming.find((r) => r.person.id === p.id);

  let friends = $derived([...($overview?.friends ?? [])].sort((a, b) => a.displayName.localeCompare(b.displayName)));

  // The question asked before a friend is removed or someone is blocked. `where` is the list it was asked in.
  let confirming = $state<{ kind: 'remove' | 'block'; person: Person; where: string } | null>(null);
  const asking = (kind: 'remove' | 'block', person: Person, where: string) => () => {
    confirming = { kind, person, where };
  };

  /** The section headings, by the list name a question was asked in: focus lands there once its person has gone. */
  let headings = $state<Record<string, HTMLElement | undefined>>({});
  let pageHeading = $state<HTMLElement>();
  async function settle(where: string) {
    confirming = null;
    await tick();
    // The Requests section goes when its last request does: then the page's own heading.
    const h = headings[where];
    (h?.isConnected ? h : pageHeading)?.focus();
  }

  // The report dialog; when it closes, focus goes back to the "…" button that opened it.
  let reporting = $state<{ person: Person; opener: HTMLElement } | null>(null);
  function report(p: Person, opener: HTMLElement) {
    confirming = null; // one question at a time
    reporting = { person: p, opener };
  }
  async function closeReport() {
    const opener = reporting?.opener;
    reporting = null;
    await tick();
    if (opener?.isConnected) opener.focus();
  }
  /** A blocked person is on no list on this page. */
  function forget(p: Person) {
    if (results) results = results.filter((x) => x.id !== p.id);
  }
</script>

{#snippet hikeOf(n: HikeAnswers, more = '')}
  <span class="ks-row-about">{firstName(n.owner.displayName)}'s hike{more}</span>
{/snippet}

{#snippet acceptedRow(p: Person, fresh: boolean)}
  <a href="{base}/profile?id={encodeURIComponent(p.id)}"><Faces people={[p]} /><span>{firstName(p.displayName)} accepted your friend request</span>{#if fresh}<span class="dot" aria-hidden="true"></span>{/if}</a>
{/snippet}

<svelte:head><title>Friends · Spoorsny</title></svelte:head>

{#snippet menu(p: Person, where: string, removable: boolean)}
  <PersonMenu person={p} onremove={removable ? asking('remove', p, where) : undefined} onblock={asking('block', p, where)}
    onreport={(opener) => report(p, opener)} />
{/snippet}

{#snippet confirm(p: Person, where: string)}
  {#if confirming?.person.id === p.id && confirming.where === where}
    {@const block = confirming.kind === 'block'}
    <div class="ks-ask-box confirm" role="group" aria-label="{block ? 'Block' : 'Remove'} {p.displayName}">
      <p>{block
        ? blockQuestion(p.displayName)
        : `Remove ${p.displayName} from your friends? They won't be told.`}</p>
      <div class="pair">
        <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={() => (confirming = null)}>Cancel</button>
        <button type="button" class="ks-btn ks-btn-small ks-btn-danger" disabled={busy}
          onclick={() => void act(async () => {
            if (block) { await blockPerson(p.id); forget(p); } else await removeFriend(p.id);
            forgetHikesOf(p.id);
            void refreshNews();
            await settle(where);
          })}>{block ? 'Block' : 'Remove'}</button>
      </div>
    </div>
  {/if}
{/snippet}

<div class="ks-page">
  <div class="head">
    <h1 tabindex="-1" bind:this={pageHeading}>Friends</h1>
    {#if $session}
      <a class="me" href="{base}/profile" aria-label="Your profile"><Avatar person={{ ...$session, avatarUrl: $avatarUrl }} size={36} /></a>
    {/if}
  </div>
  {#if !$session}
    <FriendsWelcome />
  {:else if $friendsIntroSeen === null && !$overview && !$friendsOffline}
    <p class="ks-muted" role="status">Loading…</p>
  {:else if $friendsIntroSeen === false}
    <FriendsIntro />
  {:else if tab === null}
    <p class="ks-muted" role="status">Loading…</p>
  {:else}
    <!-- svelte-ignore a11y_interactive_supports_focus -->
    <div class="tabs" role="tablist" aria-label="Friends" bind:this={tablist} onkeydown={onTabKey}>
      {#each TABS as t (t.id)}
        <button type="button" role="tab" id="friends-tab-{t.id}" aria-controls="friends-panel-{t.id}" aria-selected={tab === t.id}
          tabindex={tab === t.id ? 0 : -1} aria-label={t.id === 'people' ? peopleLabel : hikesLabel} onclick={() => choose(t.id)}>
          {t.label}{#if t.id === 'people' ? waiting > 0 || $acceptedCount > 0 : $newsCount > 0}<span class="dot" aria-hidden="true"></span>{/if}
        </button>
      {/each}
    </div>

    {#if tab === 'hikes'}
    <div class="panel" role="tabpanel" id="friends-panel-hikes" aria-labelledby="friends-tab-hikes">
      <section class="news">
        <div class="news-top">
          <h2 class="ks-group-title">On your hikes</h2>
          <a class="ks-btn ks-btn-small ks-btn-quiet" href="{base}/profile">All your hikes</a>
        </div>
        {#if $hikeNews.length}
          <ul class="ks-group" aria-label="New on your hikes">
            {#each $hikeNews as n (n.hikeId)}
              <li><a href={sharedHikeHref(base, n.hikeId)}><Faces people={n.people} /><span>{newsLine(n, hikeName(n, $routeTitles))}</span><span class="dot" aria-hidden="true"></span></a></li>
            {/each}
          </ul>
        {/if}
        {#if $seenNews.length}
          {#if $hikeNews.length}<h3 class="ks-group-title">Earlier</h3>{/if}
          <ul class="ks-group" aria-label="Seen on your hikes">
            {#each seen as n (n.hikeId)}
              <li><a href={sharedHikeHref(base, n.hikeId)}><Faces people={n.people} /><span class="seen">{hikeName(n, $routeTitles)}<span class="ks-row-about">{saidLine(n)}</span></span></a></li>
            {/each}
          </ul>
          {#if $seenNews.length > seen.length}
            <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={() => (allSeen = true)}>Show all {$seenNews.length}</button>
          {/if}
        {:else if !$hikeNews.length && !noFriends}
          <p class="ks-muted note">When a friend says something on a hike you've shared, it shows here.</p>
        {/if}
      </section>
      {#if $newAnswers.length || $seenAnswers.length}
        <section class="news">
          <h2 class="ks-group-title">Hikes you commented on</h2>
          {#if $newAnswers.length}
            <ul class="ks-group" aria-label="New on hikes you commented on">
              {#each $newAnswers as n (n.hikeId)}
                <li><a href={sharedHikeHref(base, n.hikeId)}><Faces people={n.people} /><span class="seen">{answersLine(n, hikeName(n, $routeTitles))}{@render hikeOf(n)}</span><span class="dot" aria-hidden="true"></span></a></li>
              {/each}
            </ul>
          {/if}
          {#if $seenAnswers.length}
            {#if $newAnswers.length}<h3 class="ks-group-title">Earlier</h3>{/if}
            <ul class="ks-group" aria-label="Seen on hikes you commented on">
              {#each answersSeen as n (n.hikeId)}
                <li><a href={sharedHikeHref(base, n.hikeId)}><Faces people={n.people} /><span class="seen">{hikeName(n, $routeTitles)}{@render hikeOf(n, ` · ${n.commentCount} ${n.commentCount === 1 ? 'comment' : 'comments'} after yours`)}</span></a></li>
              {/each}
            </ul>
            {#if $seenAnswers.length > answersSeen.length}
              <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={() => (allAnswersSeen = true)}>Show all {$seenAnswers.length}</button>
            {/if}
          {/if}
        </section>
      {/if}
      <h2 class="ks-group-title">Friends' hikes</h2>
      {#if noFriends}
        <EmptyState text="Add a friend to see their hikes." action={{ label: 'Add a friend', run: () => choose('people') }} />
      {:else if hikesState === 'offline' && !$friendsHikes.loaded}
        <EmptyState text="Friends' hikes need signal." action={{ label: 'Try again', run: () => void loadHikes() }} />
      {:else if !$friendsHikes.loaded && hikesProblem}
        <p class="error" role="alert">{hikesProblem}</p>
      {:else if !$friendsHikes.loaded}
        <p class="ks-muted" role="status">Loading…</p>
      {:else}
        {#if hikesState === 'offline'}
          <p class="ks-muted offline" role="status">Showing what we last knew. Friends' hikes need signal.
            <button type="button" class="ks-btn ks-btn-small" onclick={() => void loadHikes()}>Try again</button></p>
        {/if}
        {#if $friendsHikes.hikes.length === 0}
          <EmptyState text="No hikes from your friends yet. When a friend shares a hike, you'll see it here." />
        {:else}
          <ul class="ks-group" aria-label="Friends' hikes">
            {#each $friendsHikes.hikes as h (h.id)}
              <li><FriendHikeRow hike={h} /></li>
            {/each}
          </ul>
          {#if hikesProblem}<p class="error" role="alert">{hikesProblem}</p>{/if}
          {#if $friendsHikes.next}
            <button type="button" class="ks-btn more" disabled={loadingMore} onclick={() => void showMore()}>Show more</button>
          {/if}
        {/if}
      {/if}
    </div>
    {:else}
    <div class="panel" role="tabpanel" id="friends-panel-people" aria-labelledby="friends-tab-people">
    {#if $friendsOffline}<p class="ks-muted offline" role="status">{$overview ? 'Showing what we last knew. Friends need signal.' : 'Friends need signal.'}</p>{/if}
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}

    {#if $overview?.incoming.length}
      <section>
        <h2 class="ks-group-title" tabindex="-1" bind:this={headings.requests}>Requests</h2>
        <ul class="ks-group">
          {#each $overview.incoming as r (r.id)}
            <li>
              <PersonRow person={r.person}>
                <button type="button" class="ks-btn ks-btn-small ks-btn-primary" disabled={busy} onclick={() => void act(() => acceptRequest(r.id))}>Accept</button>
                <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" disabled={busy} onclick={() => void act(() => declineRequest(r.id))}>Decline</button>
                {@render menu(r.person, 'requests', false)}
              </PersonRow>
              {@render confirm(r.person, 'requests')}
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    {#if $newlyAccepted.length}
      <section class="news">
        <h2 class="ks-group-title">New friends</h2>
        <ul class="ks-group" aria-label="New: accepted your request">
          {#each $newlyAccepted as a (a.person.id)}<li>{@render acceptedRow(a.person, true)}</li>{/each}
        </ul>
      </section>
    {/if}

    <InviteCard />

    <section>
      <h2 class="ks-group-title" tabindex="-1" bind:this={headings.results}>Find people</h2>
      <input type="search" class="ks-input" aria-label="Search by name" placeholder="Search by name" autocomplete="off"
        bind:value={query} oninput={onSearchInput} />
      {#if results && results.length}
        <ul class="ks-group results" aria-label="Search results">
          {#each results as p (p.id)}
            {@const relation = relationOf(p)}
            <li>
              <PersonRow person={p}>
                {#if relation === 'NONE'}
                  <button type="button" class="ks-btn ks-btn-small" disabled={busy} onclick={() => void act(() => sendRequest(p.id))}>Add friend</button>
                {:else if relation === 'REQUEST_SENT'}
                  <button type="button" class="ks-btn ks-btn-small" disabled>Request sent</button>
                {:else if relation === 'REQUEST_RECEIVED'}
                  {@const r = requestFrom(p)}
                  <button type="button" class="ks-btn ks-btn-small ks-btn-primary" disabled={busy || !r} onclick={() => r && void act(() => acceptRequest(r.id))}>Accept</button>
                {:else}
                  <span class="ks-muted">Friends</span>
                {/if}
                {@render menu(p, 'results', false)}
              </PersonRow>
              {@render confirm(p, 'results')}
            </li>
          {/each}
        </ul>
      {:else if results}
        <p class="ks-muted note">Nobody by that name. They may not have switched search on: send them your invite link instead.</p>
      {/if}
    </section>

    {#if $overview}
      <section>
        <h2 class="ks-group-title" tabindex="-1" bind:this={headings.friends}>Your friends</h2>
        {#if friends.length}
          <ul class="ks-group">
            {#each friends as p (p.id)}
              <li>
                <PersonRow person={p}>
                  {@render menu(p, 'friends', true)}
                </PersonRow>
                {@render confirm(p, 'friends')}
              </li>
            {/each}
          </ul>
        {:else}
          <p class="ks-muted note">No friends yet.</p>
        {/if}
      </section>

      {#if $overview.outgoing.length}
        <section>
          <h2 class="ks-group-title">Waiting for an answer</h2>
          <ul class="ks-group">
            {#each $overview.outgoing as r (r.id)}
              <li>
                <PersonRow person={r.person} linked={false}>
                  <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" disabled={busy} onclick={() => void act(() => cancelRequest(r.id))}>Cancel</button>
                </PersonRow>
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    {/if}

    {#if $acceptedEarlier.length}
      <section class="news">
        <h2 class="ks-group-title">Accepted earlier</h2>
        <ul class="ks-group" aria-label="Accepted your request earlier">
          {#each acceptedShown as a (a.person.id)}<li>{@render acceptedRow(a.person, false)}</li>{/each}
        </ul>
        {#if $acceptedEarlier.length > acceptedShown.length}
          <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={() => (allAccepted = true)}>Show all {$acceptedEarlier.length}</button>
        {/if}
      </section>
    {/if}
    </div>
    {/if}
  {/if}
</div>

{#if reporting}
  <ReportDialog target={{ type: 'USER', id: reporting.person.id, label: reporting.person.displayName }} blockUserId={reporting.person.id}
    onclose={() => void closeReport()} onsent={({ blocked }) => { if (blocked && reporting) { forget(reporting.person); forgetHikesOf(reporting.person.id); void refreshNews(); } }} />
{/if}

<style>
  ul { margin: 0; }
  .head { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; margin: 0.25rem 0 1rem; }
  .head h1 { margin: 0; }
  /* A 44 px target around the 36 px picture, which still lines up with the page's right edge. */
  .me { flex: none; display: grid; place-items: center; width: 44px; height: 44px; margin: -4px; border-radius: 50%; text-decoration: none; }
  .me:focus-visible { outline: 2px solid var(--ks-focus); }
  /* Two tabs across the page: the one showing is underlined in the page's own ink. */
  .tabs { display: flex; gap: 0.25rem; margin: 0.5rem 0 1rem; border-bottom: 1px solid var(--ks-page-line); }
  .tabs [role='tab'] {
    flex: 1; min-height: 44px; display: flex; align-items: center; justify-content: center; gap: 0.5rem;
    padding: 0.4rem 0.75rem; border: 0; border-bottom: 3px solid transparent; margin-bottom: -1px; background: none;
    font: inherit; font-weight: 600; color: var(--ks-page-muted); cursor: pointer;
  }
  .tabs [role='tab'][aria-selected='true'] { color: var(--ks-page-ink); border-bottom-color: var(--ks-accent-text); }
  .tabs [role='tab']:focus-visible { outline: 2px solid var(--ks-focus); outline-offset: -2px; border-radius: var(--ks-radius-row); }
  .dot { width: 10px; height: 10px; border-radius: 50%; background: var(--ks-mark); flex: none; }
  .news { margin-bottom: 1.25rem; }
  .news-top { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; margin-bottom: 0.25rem; }
  .news-top .ks-group-title { margin: 0; }
  .news .dot { margin-left: auto; }
  .seen { display: grid; min-width: 0; }
  .news li a { text-decoration: none; display: flex; align-items: center; gap: 0.6rem; min-height: 28px; color: inherit; line-height: 1.4; overflow-wrap: anywhere; }
  .more { margin-top: 0.75rem; width: 100%; }
  .offline .ks-btn { margin-left: 0.5rem; }
  .offline, .note { margin: 0.5rem 0; font-size: var(--ks-text-md); line-height: 1.4; }
  .error { margin: 0.6rem 0 0; color: var(--ks-error); }
  .ks-group-title + .ks-input { margin-top: 0.4rem; }
  .results { margin-top: 0.75rem; }
  li { position: relative; }
  .confirm { margin-top: 0.6rem; }
  .confirm p { margin: 0 0 0.6rem; line-height: 1.4; }
  .pair { display: flex; gap: 0.6rem; justify-content: flex-end; }
</style>
