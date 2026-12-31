<script lang="ts">
  import { apiBaseUrl } from '$lib/api/config';
  import { base } from '$app/paths';
  import { avatarUrl, loadAccountSettings, session, verified, signIn, register, signOut, deleteAccount, requestPasswordReset, resendVerification, SessionError } from '$lib/account/session';
  import { PICTURE_NEEDS_SIGNAL, removePicture, setPicture } from '$lib/account/avatar';
  import { copyToCrop, PhotoError, type PhotoCopy, type Square } from '$lib/photos/prepare';
  import PictureCrop from '$lib/components/PictureCrop.svelte';
  import { onMount, tick } from 'svelte';
  import Avatar from '$lib/components/Avatar.svelte';
  import { premiumAnswer } from '$lib/premium/entitlement';
  import { leaveStore } from '$lib/premium/buy';
  import { BUYING, PLAY_SUBSCRIPTION } from '$lib/premium/store';
  import { concerns } from '$lib/premium/words';
  import { ROUTES_SYNC, syncState } from '$lib/sync/sync';
  import { now } from '$lib/journal/store';

  let mode = $state<'signin' | 'create' | 'forgot'>('signin');
  let linkSent = $state(false);
  let displayName = $state('');
  let email = $state('');
  let password = $state('');
  let error = $state<string | null>(null);
  let busy = $state(false);
  const available = apiBaseUrl() !== null;

  // "Create an account" elsewhere leads here with ?create. Read once, then out of the address: after
  // that the form's own buttons decide, also over a reload or Back.
  onMount(() => {
    if (!new URLSearchParams(location.search).has('create')) return;
    mode = 'create';
    history.replaceState(history.state, '', location.pathname);
  });

  function switchMode() {
    mode = mode === 'signin' ? 'create' : 'signin';
    error = null;
  }
  function forgot(on: boolean) {
    mode = on ? 'forgot' : 'signin';
    linkSent = false;
    password = '';
    error = null;
  }
  async function sendLink(e: SubmitEvent) {
    e.preventDefault();
    error = null;
    if (email.trim() === '') { error = 'Enter the email address you signed up with.'; return; }
    busy = true;
    try {
      await requestPasswordReset(email.trim());
      linkSent = true;
    } catch (err) {
      error = err instanceof SessionError ? err.message : 'Something went wrong. Try again.';
    } finally {
      busy = false;
    }
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    error = null;
    if (mode === 'create') {
      if (displayName.trim() === '') { error = 'Add a name so friends know who you are.'; return; }
      if (password.length < 10) { error = 'Use at least 10 characters for your password.'; return; }
    }
    busy = true;
    try {
      if (mode === 'signin') await signIn(email.trim(), password);
      else await register(email.trim(), password, displayName.trim());
      password = '';
    } catch (err) {
      error = err instanceof SessionError ? err.message : 'Something went wrong. Try again.';
    } finally {
      busy = false;
    }
  }

  const relFmt = new Intl.RelativeTimeFormat('en-ZA', { numeric: 'auto' });
  function relative(iso: string): string {
    const secs = Math.round((Date.parse(iso) - Date.parse(now())) / 1000);
    if (Math.abs(secs) < 60) return 'just now';
    const mins = Math.round(secs / 60);
    if (Math.abs(mins) < 60) return relFmt.format(mins, 'minute');
    const hours = Math.round(mins / 60);
    if (Math.abs(hours) < 24) return relFmt.format(hours, 'hour');
    return relFmt.format(Math.round(hours / 24), 'day');
  }
  const hikesN = (n: number) => `${n} ${n === 1 ? 'hike' : 'hikes'}`;
  const routesN = (n: number) => `${n} ${n === 1 ? 'route to follow' : 'routes to follow'}`;
  let statusLine = $derived.by(() => {
    if ($syncState.message) return $syncState.message;
    const { pendingCount, errorCount, routePendingCount, routeErrorCount } = $syncState;
    const parts: string[] = [];
    if (errorCount > 0) parts.push(`${hikesN(errorCount)} couldn't sync`);
    if (pendingCount > 0) parts.push(`${hikesN(pendingCount)} waiting to sync`);
    if (routeErrorCount > 0) parts.push(`${routesN(routeErrorCount)} couldn't sync`);
    if (ROUTES_SYNC && routePendingCount > 0) parts.push(`${routesN(routePendingCount)} waiting to sync`);
    // Task 7: goes with ROUTES_SYNC, and routes waiting are counted above.
    if (!ROUTES_SYNC && routePendingCount > 0) parts.push('Routes to follow stay on this device for now');
    return parts.length ? parts.join('. ') : 'All synced';
  });

  // Until the address is confirmed, the account keeps its own hikes but cannot reach other people.
  let resent = $state(false);
  let resendError = $state<string | null>(null);
  async function resend() {
    resendError = null;
    try {
      await resendVerification();
      resent = true;
    } catch (err) {
      resendError = err instanceof SessionError ? err.message : 'Something went wrong. Try again.';
    }
  }

  // Your picture: the link to it is asked for when the page opens, since links stop working after a while.
  $effect(() => { if ($session?.id) void loadAccountSettings(); });
  let pictureBusy = $state<'opening' | 'uploading' | 'removing' | null>(null);
  let pictureError = $state<string | null>(null);
  /** The photo a part is being chosen of, and the part chosen before when it is adjusted. */
  let cropping = $state.raw<{ photo: PhotoCopy; from?: Square } | null>(null);
  /** The photo the picture was just made from, so that it can be adjusted. Never stored: leaving the page lets it go. */
  let made = $state.raw<{ photo: PhotoCopy; square: Square } | null>(null);
  let pictureFor: string | null = null;
  $effect(() => {
    const id = $session?.id ?? null;
    if (id === pictureFor) return;
    pictureFor = id;
    cropping = made = null;
  });
  async function changePicture(kind: 'opening' | 'uploading' | 'removing', change: () => Promise<void>) {
    if (pictureBusy) return;
    pictureError = null;
    pictureBusy = kind;
    try {
      await change();
    } catch (err) {
      pictureError = err instanceof SessionError || err instanceof PhotoError ? err.message : 'Something went wrong. Try again.';
    } finally {
      pictureBusy = null;
    }
  }
  function choosePicture(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // the same file may be chosen again after a failure
    if (!file) return;
    if (navigator.onLine === false) { pictureError = PICTURE_NEEDS_SIGNAL; return; }
    const who = $session?.id;
    void changePicture('opening', async () => {
      const photo = await copyToCrop(file);
      if ($session?.id === who) cropping = { photo };
    });
  }
  const usePart = (photo: PhotoCopy, square: Square) => changePicture('uploading', async () => {
    const who = $session?.id;
    await setPicture(photo, square);
    if ($session?.id !== who) return;
    made = { photo, square };
    await closeCrop();
  });
  let chooser = $state<HTMLInputElement>();
  async function closeCrop() {
    cropping = null;
    await tick();
    chooser?.focus({ preventScroll: true });
  }
  const removeMine = () => changePicture('removing', async () => { await removePicture(); made = null; });

  async function leave() {
    error = null;
    mode = 'signin';
    await signOut();
  }

  // Deleting takes a second step: the password again, and the choice about what was shared.
  let deleting = $state(false);
  let removeShared = $state(false);
  let deleted = $state(false);
  function askDelete() {
    deleting = true;
    removeShared = false;
    password = '';
    error = null;
  }
  function cancelDelete() {
    deleting = false;
    password = '';
    error = null;
  }
  async function confirmDelete(e: SubmitEvent) {
    e.preventDefault();
    error = null;
    busy = true;
    try {
      await deleteAccount(password, removeShared);
      void leaveStore();
      deleting = false;
      deleted = true;
      mode = 'signin';
      displayName = '';
      email = '';
    } catch (err) {
      error = err instanceof SessionError ? err.message : 'Something went wrong. Try again.';
    } finally {
      password = '';
      busy = false;
    }
  }
</script>

<svelte:head><title>Account · Spoorsny</title></svelte:head>

<div class="ks-page">
  <h1>Account</h1>

  {#if !available}
    <div class="ks-group"><p class="note">Accounts aren't available in this build yet. Hikes are saved on this device.</p></div>
  {:else if $session}
    <div class="ks-group">
      <div>
        <p class="who">Signed in as {$session.displayName}</p>
      </div>
      <div>
        <p class="status" role="status">{statusLine}</p>
        {#if $syncState.lastSyncedAt}<p class="ks-row-about">Last synced {relative($syncState.lastSyncedAt)}</p>{/if}
        <p class="ks-row-about">Hikes stay on this device.</p>
      </div>
      {#if BUYING && concerns($premiumAnswer)}
        <div><a class="ks-btn ks-btn-small" href="{base}/premium">Spoorsny Premium</a></div>
      {/if}
    </div>
    <h2 class="ks-group-title">Your picture</h2>
    <div class="ks-group">
      {#if cropping}
      <div>
        <PictureCrop photo={cropping.photo} from={cropping.from} busy={pictureBusy !== null}
          onuse={(square) => void usePart(cropping!.photo, square)} oncancel={() => { pictureError = null; void closeCrop(); }} />
        {#if pictureBusy === 'uploading'}<p class="ks-muted" role="status">Uploading…</p>{/if}
        {#if pictureError}<p class="err" role="alert">{pictureError}</p>{/if}
      </div>
      {:else}
      <div class="picture">
        <Avatar person={{ ...$session, avatarUrl: $avatarUrl }} size={96} />
        <div class="change">
          <label class="file">
            <input bind:this={chooser} type="file" accept="image/*" aria-label="Choose a picture" disabled={pictureBusy !== null} onchange={choosePicture} />
            <span class="ks-btn ks-btn-small">Choose a picture</span>
          </label>
          {#if $avatarUrl && made}<button type="button" class="ks-btn ks-btn-small" disabled={pictureBusy !== null}
            onclick={() => { pictureError = null; cropping = { photo: made!.photo, from: made!.square }; }}>Adjust</button>{/if}
          {#if $avatarUrl}<button type="button" class="ks-btn ks-btn-small ks-btn-quiet" disabled={pictureBusy !== null}
            onclick={() => void removeMine()}>Remove picture</button>{/if}
          <p class="ks-row-about">People who can see your name see your picture.</p>
          {#if $avatarUrl && !made}<p class="ks-row-about">To show a different part of a photo, choose the photo again. We keep only the small picture.</p>{/if}
          {#if pictureBusy === 'opening'}<p class="ks-muted" role="status">Opening the photo…</p>{/if}
          {#if pictureError}<p class="err" role="alert">{pictureError}</p>{/if}
        </div>
      </div>
      {/if}
    </div>
    {#if $verified === false}
      <div class="verify">
        <p class="note">Confirm your email address with the link we emailed you. Until then your hikes sync as usual, but friends, reviews and reports wait.</p>
        {#if resent}<p class="hint" role="status">We've sent a new link. Check your spam folder if it doesn't arrive.</p>{/if}
        {#if resendError}<p class="err" role="alert">{resendError}</p>{/if}
        <button class="ks-btn ks-btn-wide" type="button" onclick={resend}>Send the link again</button>
      </div>
    {/if}
    {#if deleting}
      <form class="gone" onsubmit={confirmDelete} novalidate>
        <h2>Delete your account?</h2>
        <p class="note">This removes your account and every hike saved to it, and it can't be undone. The hikes on this device stay here.</p>
        {#if $premiumAnswer?.source === 'PLAY' && $premiumAnswer.state && $premiumAnswer.willRenew}
          <div class="verify">
            <p class="note">Your Premium is billed by Google Play. We'll ask Google Play to cancel it when your account is deleted. To be certain you aren't charged again, cancel it first.</p>
            <a class="ks-btn ks-btn-wide" href={PLAY_SUBSCRIPTION} target="_blank" rel="noopener">Cancel in Google Play</a>
          </div>
        {/if}
        <label class="pick">
          <input type="checkbox" bind:checked={removeShared} />
          <span>Also remove my reviews and reports
            <span class="ks-row-about">Left unticked, they stay for other hikers, shown as "Former member".</span>
          </span>
        </label>
        <div class="field">
          <label for="acc-del-password">Password</label>
          <input class="ks-input" id="acc-del-password" type="password" autocomplete="current-password" bind:value={password} required />
        </div>
        {#if error}<p class="err" role="alert">{error}</p>{/if}
        <button class="ks-btn ks-btn-wide del" type="submit" disabled={busy || password === ''}>Delete my account</button>
        <button class="ks-btn ks-btn-wide ks-btn-quiet" type="button" onclick={cancelDelete}>Cancel</button>
      </form>
    {:else}
      <button class="ks-btn ks-btn-wide out" onclick={leave}>Sign out</button>
      <button class="ks-btn ks-btn-wide ks-btn-quiet ks-btn-danger" onclick={askDelete}>Delete account</button>
      <p class="hint foot"><a href="{base}/privacy">Privacy policy</a></p>
    {/if}
  {:else}
    {#if deleted}<p class="done" role="status">Your account has been deleted. The hikes on this device are still here.</p>{/if}
    {#if mode === 'forgot'}
    <form onsubmit={sendLink} novalidate>
      <h2>Reset your password</h2>
      <p class="hint">We'll email you a link to choose a new one.</p>
      <div class="field">
        <label for="acc-email">Email</label>
        <input class="ks-input" id="acc-email" type="email" autocomplete="email" bind:value={email} required />
      </div>
      {#if error}<p class="err" role="alert">{error}</p>{/if}
      {#if linkSent}<p class="done" role="status">If that address has an account, we've sent a link to it. The link works for 1 hour. Check your spam folder if it doesn't arrive.</p>{/if}
      <button class="ks-btn ks-btn-wide ks-btn-primary" type="submit" disabled={busy}>Send reset link</button>
      <button class="ks-btn ks-btn-wide ks-btn-quiet" type="button" onclick={() => forgot(false)}>Back to sign in</button>
    </form>
    {:else}
    <form onsubmit={submit} novalidate>
      <h2>{mode === 'signin' ? 'Sign in' : 'Create account'}</h2>
      {#if mode === 'create'}
        <div class="field">
          <label for="acc-name">Display name</label>
          <input class="ks-input" id="acc-name" type="text" autocomplete="name" bind:value={displayName} required />
        </div>
      {/if}
      <div class="field">
        <label for="acc-email">Email</label>
        <input class="ks-input" id="acc-email" type="email" autocomplete="email" bind:value={email} required />
      </div>
      <div class="field">
        <label for="acc-password">Password</label>
        <input class="ks-input" id="acc-password" type="password" autocomplete={mode === 'signin' ? 'current-password' : 'new-password'}
          bind:value={password} required aria-describedby={mode === 'create' ? 'acc-hint' : undefined} />
        {#if mode === 'create'}<span id="acc-hint" class="hint">At least 10 characters</span>{/if}
      </div>
      {#if error}<p class="err" role="alert">{error}</p>{/if}
      <button class="ks-btn ks-btn-wide ks-btn-primary" type="submit" disabled={busy}>{mode === 'signin' ? 'Sign in' : 'Create account'}</button>
      {#if mode === 'signin'}<button class="ks-btn ks-btn-wide ks-btn-quiet" type="button" onclick={() => forgot(true)}>Forgot password?</button>{/if}
      <button class="ks-btn ks-btn-wide ks-btn-quiet" type="button" onclick={switchMode}>
        {mode === 'signin' ? 'New here? Create account' : 'Already have an account? Sign in'}
      </button>
      <p class="hint">You don't need an account to browse routes or keep a hike log. An account lets your hikes sync between devices.</p>
      <p class="hint">The <a href="{base}/privacy">privacy policy</a> says what an account keeps about you and how to delete it.</p>
    </form>
    {/if}
  {/if}
</div>

<style>
  h2:not(.ks-group-title) { margin: 0 0 0.25rem; font-size: var(--ks-text-lg); }
  form { display: grid; gap: 0.9rem; }
  .field { display: grid; gap: 0.35rem; }
  .field label { font-weight: 600; font-size: var(--ks-text-md); }
  .who { margin: 0; font-weight: 700; font-size: var(--ks-text-lg); }
  .picture { display: flex; align-items: center; gap: 1rem; }
  .change { min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 0.4rem; }
  .change p { width: 100%; margin: 0; }
  .file { position: relative; display: inline-flex; }
  .file input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
  .file input:focus-visible + .ks-btn { outline: 3px solid var(--ks-focus); outline-offset: 2px; }
  .file input:disabled + .ks-btn { opacity: 0.5; }
  .status, .note { margin: 0; }
  .note { line-height: 1.45; }
  .out { margin-top: 1rem; }
  .gone { margin-top: 1.25rem; }
  .verify { display: grid; gap: 0.6rem; margin-top: 1rem; padding: 0.8rem 1rem; border-radius: var(--ks-radius-card); background: var(--ks-page-raised); }
  .pick { display: flex; gap: 0.7rem; align-items: flex-start; font-weight: 600; }
  .pick input { width: 1.25rem; height: 1.25rem; margin: 0.15rem 0 0; flex: none; accent-color: var(--ks-accent-fill); }
  .pick .ks-row-about { display: block; font-weight: 400; }
  .del { background: var(--ks-error); color: #fff; }
  .del:disabled { opacity: 0.5; }
  .foot { margin-top: 1rem; text-align: center; }
  .done { margin: 0 0 1rem; padding: 0.8rem 1rem; border-radius: var(--ks-radius-card); background: var(--ks-page-raised); line-height: 1.45; }
  .hint a, .foot a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
  .err { margin: 0; color: var(--ks-error); font-size: var(--ks-text-md); }
  .hint { margin: 0; font-size: var(--ks-text-sm); line-height: 1.4; color: var(--ks-page-muted); }
</style>
