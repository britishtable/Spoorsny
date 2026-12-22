<script lang="ts">
  /**
   * Friends: find people by name, answer requests, and see who you're friends with. Needs an account
   * and a signal; with none, it shows what it last knew.
   */
  import { onDestroy, tick } from 'svelte';
  import { base } from '$app/paths';
  import { friendsIntroSeen, loadAccountSettings, session } from '$lib/account/session';
  import {
    acceptRequest, blockPerson, cancelRequest, declineRequest, friendsOffline, FriendsError, overview, refreshFriends, removeFriend, searchPeople, sendRequest,
    type Person, type Relation
  } from '$lib/friends/friends';
  import InviteCard from '$lib/components/InviteCard.svelte';
  import FriendsIntro from '$lib/components/FriendsIntro.svelte';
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
  });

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

<svelte:head><title>Friends · Spoorsny</title></svelte:head>

{#snippet menu(p: Person, where: string, removable: boolean)}
  <PersonMenu person={p} onremove={removable ? asking('remove', p, where) : undefined} onblock={asking('block', p, where)}
    onreport={(opener) => report(p, opener)} />
{/snippet}

{#snippet confirm(p: Person, where: string)}
  {#if confirming?.person.id === p.id && confirming.where === where}
    {@const block = confirming.kind === 'block'}
    <div class="confirm" role="group" aria-label="{block ? 'Block' : 'Remove'} {p.displayName}">
      <p>{block
        ? `Block ${p.displayName}? You'll stop being friends. Neither of you can find the other, and you stop seeing their reviews. They won't be told.`
        : `Remove ${p.displayName} from your friends? They won't be told.`}</p>
      <div class="pair">
        <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={() => (confirming = null)}>Cancel</button>
        <button type="button" class="ks-btn ks-btn-small ks-btn-danger" disabled={busy}
          onclick={() => void act(async () => {
            if (block) { await blockPerson(p.id); forget(p); } else await removeFriend(p.id);
            await settle(where);
          })}>{block ? 'Block' : 'Remove'}</button>
      </div>
    </div>
  {/if}
{/snippet}

<div class="ks-page">
  <h1 tabindex="-1" bind:this={pageHeading}>Friends</h1>
  {#if !$session}
    <p class="signin"><a href="{base}/account">Sign in to find your friends on Spoorsny.</a></p>
  {:else if $friendsIntroSeen === null && !$overview && !$friendsOffline}
    <p class="ks-muted" role="status">Loading…</p>
  {:else if $friendsIntroSeen === false}
    <FriendsIntro />
  {:else}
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
                <PersonRow person={r.person}>
                  <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" disabled={busy} onclick={() => void act(() => cancelRequest(r.id))}>Cancel</button>
                </PersonRow>
              </li>
            {/each}
          </ul>
        </section>
      {/if}
    {/if}
  {/if}
</div>

{#if reporting}
  <ReportDialog target={{ type: 'USER', id: reporting.person.id, label: reporting.person.displayName }} blockUserId={reporting.person.id}
    onclose={() => void closeReport()} onsent={({ blocked }) => { if (blocked && reporting) forget(reporting.person); }} />
{/if}

<style>
  ul { margin: 0; }
  .signin { margin: 0.5rem 0; }
  .signin a { color: var(--ks-accent-text); font-weight: 600; }
  .offline, .note { margin: 0.5rem 0; font-size: var(--ks-text-md); line-height: 1.4; }
  .error { margin: 0.6rem 0 0; color: var(--ks-error); }
  .results { margin-top: 0.75rem; }
  li { position: relative; }
  .confirm { margin-top: 0.6rem; }
  .confirm p { margin: 0 0 0.6rem; line-height: 1.4; }
  .pair { display: flex; gap: 0.6rem; justify-content: flex-end; }
</style>
