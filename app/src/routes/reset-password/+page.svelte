<script lang="ts">
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { resetPassword, SessionError } from '$lib/account/session';

  // The emailed link carries its token after the #, which a browser never sends to the site's host.
  let token = $state<string | null>(null);
  let read = $state(false);
  let password = $state('');
  let error = $state<string | null>(null);
  let spent = $state(false);
  let busy = $state(false);
  let done = $state(false);

  onMount(() => {
    token = new URLSearchParams(location.hash.replace(/^#/, '')).get('token');
    read = true;
  });

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    error = null;
    spent = false;
    if (password.length < 10) { error = 'Use at least 10 characters for your password.'; return; }
    busy = true;
    try {
      await resetPassword(token!, password);
      done = true;
      // The token is used up; it should not linger in the address bar or the history.
      history.replaceState(history.state, '', location.pathname + location.search);
    } catch (err) {
      error = err instanceof SessionError ? err.message : 'Something went wrong. Try again.';
      spent = /expired|already used/i.test(error);
    } finally {
      password = '';
      busy = false;
    }
  }
</script>

<svelte:head><title>Reset password · Spoorsny</title></svelte:head>

<div class="ks-page">
  <h1>Reset password</h1>

  {#if done}
    <p class="done" role="status">Your password has been changed. Every device has been signed out, so sign in again with the new one.</p>
    <a class="ks-btn ks-btn-wide ks-btn-primary" href="{base}/account">Sign in</a>
  {:else if read && !token}
    <div class="ks-group"><p class="note">Open the link in the email we sent you to choose a new password. If you don't have one, ask for it from the <a href="{base}/account">account page</a>.</p></div>
  {:else if read}
    <form onsubmit={submit} novalidate>
      <div class="field">
        <label for="reset-password">New password</label>
        <input class="ks-input" id="reset-password" type="password" autocomplete="new-password" bind:value={password} required aria-describedby="reset-hint" />
        <span id="reset-hint" class="hint">At least 10 characters</span>
      </div>
      {#if error}<p class="err" role="alert">{error}</p>{/if}
      {#if spent}<a class="ks-btn ks-btn-wide" href="{base}/account">Ask for a new link</a>{/if}
      <button class="ks-btn ks-btn-wide ks-btn-primary" type="submit" disabled={busy}>Set new password</button>
    </form>
  {/if}
</div>

<style>
  form { display: grid; gap: 0.9rem; }
  .field { display: grid; gap: 0.35rem; }
  .field label { font-weight: 600; font-size: var(--ks-text-md); }
  .note { margin: 0; line-height: 1.45; }
  .note a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
  .err { margin: 0; color: var(--ks-error); font-size: var(--ks-text-md); }
  .hint { margin: 0; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
  .done { margin: 0 0 1rem; padding: 0.8rem 1rem; border-radius: var(--ks-radius-card); background: var(--ks-page-raised); line-height: 1.45; }
  a.ks-btn { display: flex; align-items: center; justify-content: center; text-decoration: none; }
</style>
