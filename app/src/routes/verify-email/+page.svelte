<script lang="ts">
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { session, verifyEmail, loadAccountSettings, SessionError } from '$lib/account/session';

  // The emailed link carries its token after the #, which a browser never sends to the site's host.
  // Nothing happens until the signed-in hiker taps Confirm: a mail scanner that opens the link, or someone
  // who owns the mailbox but never made the account, can't confirm it.
  let read = $state(false);
  let token = $state<string | null>(null);
  let error = $state<string | null>(null);
  let busy = $state(false);
  let done = $state(false);

  onMount(() => {
    token = new URLSearchParams(location.hash.replace(/^#/, '')).get('token');
    read = true;
  });

  async function confirm() {
    if (!token || busy) return;
    busy = true;
    error = null;
    try {
      await verifyEmail(token);
      done = true;
      void loadAccountSettings();
    } catch (err) {
      error = err instanceof SessionError ? err.message : 'Something went wrong. Try again.';
    } finally {
      busy = false;
      // The token is used once; it should not linger in the address bar or the history.
      history.replaceState(history.state, '', location.pathname + location.search);
    }
  }
</script>

<svelte:head><title>Confirm email · Spoorsny</title></svelte:head>

<div class="ks-page">
  <h1>Confirm email</h1>

  {#if done}
    <p class="done" role="status">Your email address is confirmed. Friends, reviews and reports are open to you now.</p>
    <a class="ks-btn ks-btn-wide ks-btn-primary" href="{base}/account">Go to your account</a>
  {:else if error}
    <p class="err" role="alert">{error}</p>
    <a class="ks-btn ks-btn-wide" href="{base}/account">Go to your account</a>
  {:else if read && !token}
    <div class="ks-group"><p class="note">Open the link in the email we sent you to confirm your address. If it has expired, ask for a new one on the <a href="{base}/account">account page</a>.</p></div>
  {:else if read && !$session}
    <div class="ks-group"><p class="note">Sign in to the account this email was sent for on the <a href="{base}/account">account page</a>, then open the link again. If you didn't make this account, don't confirm it: use "Forgot password" there to take the address back.</p></div>
  {:else if read && $session}
    <p class="note lead">Confirm this email address for <strong>{$session.displayName}</strong>.</p>
    <button class="ks-btn ks-btn-wide ks-btn-primary" type="button" disabled={busy} onclick={confirm}>{busy ? 'Confirming…' : 'Confirm'}</button>
  {/if}
</div>

<style>
  .note { margin: 0; line-height: 1.45; }
  .note a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
  .lead { margin-bottom: 1rem; }
  .err { margin: 0 0 1rem; color: var(--ks-error); }
  .done { margin: 0 0 1rem; padding: 0.8rem 1rem; border-radius: var(--ks-radius-card); background: var(--ks-page-raised); line-height: 1.45; }
  a.ks-btn { display: flex; align-items: center; justify-content: center; text-decoration: none; }
</style>
