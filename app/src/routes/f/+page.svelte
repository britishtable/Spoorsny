<script lang="ts">
  /**
   * What an invite link opens. Signed in, it asks first and makes friends only on "Become friends".
   * Signed out, it keeps the invite through sign-in, and the layout completes it once signed in.
   */
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { session } from '$lib/account/session';
  import { FriendsError, type Person } from '$lib/friends/friends';
  import { holdInvite, readInviteToken, redeemInvite } from '$lib/friends/invite';

  let read = $state(false);
  let token = $state<string | null>(null);
  let person = $state<Person | null>(null);
  let problem = $state<string | null>(null);
  let busy = $state(false);

  // A link arriving while the page is open (the app opened from a second link, or one pasted into
  // this tab) is a hash change on the same page, which does not mount it again.
  function take(first: boolean): void {
    const found = readInviteToken(location.hash);
    if (first) read = true;
    // A change that carries no token (the page taking its own out of the address bar) does nothing.
    if (!found) return;
    // The same link again (opened twice) keeps what is on screen, unless that is a problem to try again.
    if (found === token && !problem) {
      history.replaceState(history.state, '', location.pathname + location.search);
      return;
    }
    // Each new link starts over, replacing whatever the last one showed.
    person = null;
    problem = null;
    busy = false;
    token = found;
    // The token does not stay in the address bar or the history.
    history.replaceState(history.state, '', location.pathname + location.search);
  }

  onMount(() => {
    take(true);
    const again = () => take(false);
    window.addEventListener('hashchange', again);
    return () => window.removeEventListener('hashchange', again);
  });

  // Only on the tap: a link opened by accident, or sent by someone unwelcome, makes no friendship.
  function agree(): void {
    if (!token || busy) return;
    busy = true;
    const mine = token;
    // An answer for a link that has since been replaced is not shown.
    redeemInvite(mine).then(
      (p) => { if (token === mine) person = p; },
      (e) => { if (token === mine) { busy = false; problem = e instanceof FriendsError ? e.message : 'Something went wrong. Try again.'; } }
    );
  }
</script>

<svelte:head><title>Invite · Spoorsny</title></svelte:head>

<div class="ks-page">
  <h1>Friend invite</h1>
  {#if !read}
    <p class="ks-muted" role="status">Reading your invite…</p>
  {:else if !token}
    <p>This invite link isn't complete. Ask your friend to send it again.</p>
  {:else if person}
    <p class="done" role="status">You and {person.displayName} are now friends.</p>
    <a class="ks-btn ks-btn-wide ks-btn-primary" href="{base}/friends">See your friends</a>
  {:else if problem}
    <p class="error" role="alert">{problem}</p>
  {:else if !$session}
    <p>Sign in or create an account to become friends.</p>
    <a class="ks-btn ks-btn-wide ks-btn-primary" href="{base}/account" onclick={() => holdInvite(token!)}>Sign in or create an account</a>
  {:else if busy}
    <p class="ks-muted" role="status">Becoming friends…</p>
  {:else}
    <p>Someone invited you to be friends on Spoorsny.</p>
    <button type="button" class="ks-btn ks-btn-wide ks-btn-primary" onclick={agree}>Become friends</button>
    <a class="ks-btn ks-btn-wide ks-btn-quiet" href="{base}/">Not now</a>
  {/if}
</div>

<style>
  p { line-height: 1.45; }
  .error { color: var(--ks-error); }
  .done { padding: 0.8rem 1rem; border-radius: var(--ks-radius-card); background: var(--ks-page-raised); }
  a.ks-btn { display: flex; align-items: center; justify-content: center; text-decoration: none; }
</style>
