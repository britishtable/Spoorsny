<script lang="ts">
  /**
   * What a tester link opens. Signed in, it uses the code at once. Signed out, it keeps the code through
   * sign-in, and the layout uses it once signed in and comes back here. Not linked from anywhere.
   */
  import { onMount, untrack } from 'svelte';
  import { base } from '$app/paths';
  import { session } from '$lib/account/session';
  import { FriendsError } from '$lib/friends/friends';
  import type { PremiumAnswer } from '$lib/premium/entitlement';
  import { clearTesterWelcome, holdTesterCode, readTesterCode, testerWelcome, useTesterCode } from '$lib/premium/tester-code';

  const FALLBACK = 'Something went wrong. Try again.';

  let read = $state(false);
  let code = $state<string | null>(null);
  let done = $state<PremiumAnswer | null>(null);
  let problem = $state<string | null>(null);
  let canRetry = $state(false);
  let busy = $state(false);

  // A link arriving while the page is open is a hash change on the same page, which does not mount it again.
  function take(first: boolean): void {
    const found = readTesterCode(location.hash);
    if (first) read = true;
    if (!found) return;
    // Each new link starts over, replacing whatever the last one showed.
    clearTesterWelcome();
    done = null;
    problem = null;
    canRetry = false;
    busy = false;
    code = found;
    // The code does not stay in the address bar or the history.
    history.replaceState(history.state, '', location.pathname + location.search);
  }

  onMount(() => {
    take(true);
    const again = () => take(false);
    window.addEventListener('hashchange', again);
    return () => { window.removeEventListener('hashchange', again); clearTesterWelcome(); };
  });

  function check(): void {
    if (!code || busy) return;
    busy = true;
    problem = null;
    const mine = code;
    // An answer for a link that has since been replaced is not shown.
    useTesterCode(mine).then(
      (answer) => { if (code === mine) { busy = false; done = answer; } },
      (e) => {
        if (code !== mine) return;
        busy = false;
        const refused = e instanceof FriendsError && (e.status === 404 || e.status === 429);
        // The server's own sentence for a code it turns down; our signal sentence when it never answered.
        problem = refused || (e instanceof FriendsError && e.status === undefined) ? e.message : FALLBACK;
        canRetry = !refused;
      }
    );
  }

  // Signed in with a code in hand: use it, once.
  $effect(() => {
    if ($session && code && !done && !problem) untrack(check);
  });

  // 28 February: the day premium runs to, as it falls in South Africa.
  const day = (iso: string) => new Date(iso).toLocaleDateString('en-ZA', { day: 'numeric', month: 'long', timeZone: 'Africa/Johannesburg' });
  let shown = $derived(done ?? $testerWelcome);
</script>

<svelte:head><title>Tester code · Spoorsny</title></svelte:head>

<div class="ks-page">
  <h1>Tester code</h1>
  {#if !read}
    <p class="ks-muted" role="status">Reading your link…</p>
  {:else if shown}
    <p class="done" role="status">Thank you for testing Spoorsny.{#if shown.premium && shown.until}{' '}You have Premium until {day(shown.until)}.{:else if shown.premium}{' '}You have Premium.{/if}</p>
    <a class="ks-btn ks-btn-wide ks-btn-primary" href="{base}/">Open the map</a>
  {:else if !code}
    <p>This tester link isn't complete. Ask for it to be sent again.</p>
  {:else if problem}
    <p class="error" role="alert">{problem}</p>
    {#if canRetry}<button type="button" class="ks-btn ks-btn-wide" onclick={check}>Try again</button>{/if}
  {:else if !$session}
    <p>Sign in or create an account to use this tester code.</p>
    <a class="ks-btn ks-btn-wide ks-btn-primary" href="{base}/account" onclick={() => holdTesterCode(code!)}>Sign in or create an account</a>
  {:else}
    <p class="ks-muted" role="status">Checking the code…</p>
  {/if}
</div>

<style>
  p { line-height: 1.45; }
  .error { color: var(--ks-error); }
  .done { padding: 0.8rem 1rem; border-radius: var(--ks-radius-card); background: var(--ks-page-raised); }
  a.ks-btn { display: flex; align-items: center; justify-content: center; text-decoration: none; }
</style>
