<script lang="ts">
  /**
   * Friends: find people by name, answer requests, and see who you're friends with. Needs an account
   * and a signal; with none, it shows what it last knew.
   */
  import { onDestroy, tick } from 'svelte';
  import { base } from '$app/paths';
  import { friendsIntroSeen, loadAccountSettings, session } from '$lib/account/session';
  import {
    acceptRequest, cancelRequest, declineRequest, friendsOffline, FriendsError, overview, refreshFriends, removeFriend, searchPeople, sendRequest,
    type Person, type Relation
  } from '$lib/friends/friends';
  import InviteCard from '$lib/components/InviteCard.svelte';
  import FriendsIntro from '$lib/components/FriendsIntro.svelte';
  import PersonRow from '$lib/components/PersonRow.svelte';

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

  /** A search result as it stands now: what the overview knows wins over what the search saw a moment ago. */
  function relationOf(p: Person): Relation {
    const o = $overview;
    if (o?.friends.some((f) => f.id === p.id)) return 'FRIEND';
    if (o?.outgoing.some((r) => r.person.id === p.id)) return 'REQUEST_SENT';
    if (o?.incoming.some((r) => r.person.id === p.id)) return 'REQUEST_RECEIVED';
    return p.relation;
  }
  const requestFrom = (p: Person) => $overview?.incoming.find((r) => r.person.id === p.id);

  let friends = $derived([...($overview?.friends ?? [])].sort((a, b) => a.displayName.localeCompare(b.displayName)));

  // The "…" menu on a friend, and the question asked before one is removed.
  let menuFor = $state<string | null>(null);
  let confirming = $state<Person | null>(null);
  async function toggleMenu(p: Person, e: MouseEvent) {
    if (menuFor === p.id) { menuFor = null; return; }
    menuFor = p.id;
    confirming = null;
    const wrap = (e.currentTarget as HTMLElement).closest('.menu-wrap');
    await tick();
    wrap?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }
  function closeMenu(refocus: boolean) {
    const trigger = document.querySelector<HTMLElement>(`[data-menu-for="${menuFor}"]`);
    menuFor = null;
    if (refocus) trigger?.focus();
  }
  function menuKey(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.stopPropagation(); closeMenu(true); return; }
    const items = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(at + 1) % items.length]?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); items[(at - 1 + items.length) % items.length]?.focus(); }
  }
  function outside(e: MouseEvent) {
    if (menuFor && !(e.target as HTMLElement).closest('.menu-wrap')) menuFor = null;
  }
  function askRemove(p: Person) {
    menuFor = null;
    confirming = p;
  }
</script>

<svelte:head><title>Friends · Spoorsny</title></svelte:head>
<svelte:window onclick={outside} />

<div class="ks-page">
  <h1>Friends</h1>
  {#if !$session}
    <p class="signin"><a href="{base}/account">Sign in to find your friends on Spoorsny.</a></p>
  {:else if $friendsIntroSeen === null && !$overview && !$friendsOffline}
    <p class="ks-muted" role="status">Loading…</p>
  {:else if $friendsIntroSeen === false}
    <FriendsIntro />
  {:else}
    {#if $friendsOffline && $overview}<p class="ks-muted offline" role="status">Showing what we last knew. Friends need signal.</p>{/if}
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}

    {#if $overview?.incoming.length}
      <section>
        <h2 class="ks-group-title">Requests</h2>
        <ul class="ks-group">
          {#each $overview.incoming as r (r.id)}
            <li>
              <PersonRow person={r.person}>
                <button type="button" class="ks-btn ks-btn-small ks-btn-primary" disabled={busy} onclick={() => void act(() => acceptRequest(r.id))}>Accept</button>
                <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" disabled={busy} onclick={() => void act(() => declineRequest(r.id))}>Decline</button>
              </PersonRow>
            </li>
          {/each}
        </ul>
      </section>
    {/if}

    <InviteCard />

    <section>
      <h2 class="ks-group-title">Find people</h2>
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
              </PersonRow>
            </li>
          {/each}
        </ul>
      {:else if results}
        <p class="ks-muted note">Nobody by that name. They may not have switched search on: send them your invite link instead.</p>
      {/if}
    </section>

    {#if $overview}
      <section>
        <h2 class="ks-group-title">Your friends</h2>
        {#if friends.length}
          <ul class="ks-group">
            {#each friends as p (p.id)}
              <li>
                <PersonRow person={p}>
                  <div class="menu-wrap">
                    <button type="button" class="ks-btn ks-btn-small ks-btn-quiet more" data-menu-for={p.id} aria-label="More about {p.displayName}"
                      aria-haspopup="menu" aria-expanded={menuFor === p.id} onclick={(e) => void toggleMenu(p, e)}>…</button>
                    {#if menuFor === p.id}
                      <!-- Task 10 adds Block and Report here. -->
                      <div class="menu" role="menu" tabindex="-1" aria-label="About {p.displayName}" onkeydown={menuKey}>
                        <button type="button" role="menuitem" onclick={() => askRemove(p)}>Remove friend</button>
                      </div>
                    {/if}
                  </div>
                </PersonRow>
                {#if confirming?.id === p.id}
                  <div class="confirm" role="group" aria-label="Remove {p.displayName}">
                    <p>Remove {p.displayName} from your friends? They won't be told.</p>
                    <div class="pair">
                      <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={() => (confirming = null)}>Cancel</button>
                      <button type="button" class="ks-btn ks-btn-small ks-btn-danger" disabled={busy}
                        onclick={() => void act(async () => { await removeFriend(p.id); confirming = null; })}>Remove</button>
                    </div>
                  </div>
                {/if}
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

<style>
  ul { margin: 0; }
  .signin { margin: 0.5rem 0; }
  .signin a { color: var(--ks-link); font-weight: 600; }
  .offline, .note { margin: 0.5rem 0; font-size: 0.9rem; line-height: 1.4; }
  .error { margin: 0.6rem 0 0; color: var(--ks-error); }
  .results { margin-top: 0.75rem; }
  li { position: relative; }
  .menu-wrap { position: relative; }
  .more { min-width: 44px; font-size: 1.1rem; font-weight: 700; }
  .menu {
    position: absolute; top: 100%; right: 0; z-index: 2; min-width: 11rem; margin-top: 0.25rem; padding: 0.35rem;
    display: flex; flex-direction: column; background: var(--ks-surface); color: var(--ks-ink);
    border-radius: var(--ks-radius-pop); box-shadow: var(--ks-shadow-pop);
  }
  .menu button {
    min-height: 44px; padding: 0 0.8rem; border: 0; border-radius: var(--ks-radius-row); background: none;
    color: inherit; font: inherit; font-size: 0.92rem; text-align: left;
  }
  .menu button:hover, .menu button:focus-visible { background: var(--ks-chip); }
  .confirm { margin-top: 0.6rem; }
  .confirm p { margin: 0 0 0.6rem; line-height: 1.4; }
  .pair { display: flex; gap: 0.6rem; justify-content: flex-end; }
</style>
