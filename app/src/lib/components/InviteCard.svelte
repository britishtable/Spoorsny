<script lang="ts">
  /** The person's invite link and QR code: whoever opens it and agrees becomes their friend. */
  import { onMount } from 'svelte';
  import qrcode from 'qrcode-generator';
  import { session } from '$lib/account/session';
  import { NATIVE } from '$lib/native/flag';
  import { FriendsError, NETWORK_MESSAGE } from '$lib/friends/friends';
  import { currentInvite, inviteUrl, OldInviteDropped, resetInvite } from '$lib/friends/invite';

  const QUIET = 4;
  const SIZE = 224;

  let link = $state<string | null>(null);
  let problem = $state<string | null>(null);
  let confirming = $state(false);
  let busy = $state(false);
  let copied = $state(false);
  let canShare = $state(false);

  const NO_SIGNAL = 'Your invite link needs signal.';

  async function load(make: () => ReturnType<typeof currentInvite>) {
    busy = true;
    problem = null;
    try {
      link = inviteUrl((await make()).token);
      problem = null;
    } catch (e) {
      // The old link still works unless the server had already dropped it.
      if (e instanceof OldInviteDropped || link === null) link = null;
      problem = !(e instanceof FriendsError) || e.message === NETWORK_MESSAGE || e instanceof OldInviteDropped ? NO_SIGNAL : e.message;
    } finally {
      busy = false;
    }
  }

  onMount(() => {
    canShare = NATIVE || typeof navigator.share === 'function';
  });

  // Once there is an account, the link is fetched (or the kept one found).
  let loadedFor: string | null = null;
  $effect(() => {
    const id = $session?.id ?? null;
    if (id === loadedFor) return;
    loadedFor = id;
    link = null;
    if (id) void load(currentInvite);
  });

  /** One path of squares: a run of dark modules in a row is one rectangle. */
  let svg = $derived.by(() => {
    if (!link) return null;
    const qr = qrcode(0, 'M');
    qr.addData(link);
    qr.make();
    const n = qr.getModuleCount();
    let d = '';
    for (let y = 0; y < n; y++) {
      let x = 0;
      while (x < n) {
        if (!qr.isDark(y, x)) { x++; continue; }
        const start = x;
        while (x < n && qr.isDark(y, x)) x++;
        d += `M${start + QUIET} ${y + QUIET}h${x - start}v1h-${x - start}z`;
      }
    }
    return { d, size: n + 2 * QUIET };
  });

  // The phone's share sheet, loaded in the app only. Kept out of any try block: the bundler leaves
  // code inside one alone, and the website's bundle would then carry the phone's code.
  async function openSheet(text: string): Promise<void> {
    if (NATIVE) {
      const { shareText } = await import('$lib/native/share-link');
      await shareText(text, 'Invite a friend');
    } else {
      await navigator.share({ text });
    }
  }

  async function share() {
    if (!link) return;
    problem = null;
    try {
      await openSheet(`Add me on Spoorsny: ${link}`);
    } catch (e) {
      // Closing the share sheet is not a failure.
      const message = e instanceof Error ? `${e.name} ${e.message}` : String(e);
      if (/abort|cancel/i.test(message)) return;
      problem = 'Could not share the link. Try again.';
    }
  }

  async function copy() {
    if (!link) return;
    problem = null;
    try {
      await navigator.clipboard.writeText(link);
      copied = true;
      setTimeout(() => (copied = false), 2000);
    } catch {
      problem = 'Could not copy the link. Try again.';
    }
  }

  async function reset() {
    confirming = false;
    await load(resetInvite);
  }
</script>

<section aria-labelledby="invite-title">
  <h2 class="ks-group-title" id="invite-title">Invite a friend</h2>
  <div class="card">
    <p class="words">Anyone who opens this link can become your friend, so only give it to people you know. It works for 7 days.</p>
    {#if svg}
      <div class="qr">
        <svg role="img" aria-label="QR code for your invite link" viewBox="0 0 {svg.size} {svg.size}" width={SIZE} height={SIZE} shape-rendering="crispEdges">
          <rect width={svg.size} height={svg.size} fill="#fff" />
          <path d={svg.d} fill="#000" />
        </svg>
      </div>
      <div class="actions">
        {#if canShare}
          <button type="button" class="ks-btn ks-btn-primary" onclick={() => void share()}>Share link</button>
        {:else}
          <button type="button" class="ks-btn ks-btn-primary" onclick={() => void copy()}>{copied ? 'Copied' : 'Copy link'}</button>
        {/if}
        <button type="button" class="ks-btn ks-btn-quiet" disabled={busy} onclick={() => (confirming = true)}>Reset link</button>
      </div>
      {#if confirming}
        <div class="ks-ask-box confirm" role="group" aria-label="Reset link">
          <p>Reset your invite link? The old link and QR code stop working.</p>
          <div class="pair">
            <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={() => (confirming = false)}>Cancel</button>
            <button type="button" class="ks-btn ks-btn-small ks-btn-danger" disabled={busy} onclick={() => void reset()}>Reset</button>
          </div>
        </div>
      {/if}
    {:else if !problem}
      <p class="ks-muted" role="status">Making your link…</p>
    {/if}
    {#if problem}<p class="error" role="alert">{problem}</p>{/if}
  </div>
</section>

<style>
  .card { padding: 0.6rem 0; display: grid; gap: 0.9rem; justify-items: center; }
  .words { margin: 0; line-height: 1.45; justify-self: stretch; }
  /* A QR code must scan, so it is black on white whatever the theme. */
  .qr { background: #fff; padding: 0.5rem; border-radius: var(--ks-radius-card); line-height: 0; }
  .qr svg { display: block; width: min(100%, 14rem); height: auto; min-width: 200px; }
  .actions { display: flex; gap: 0.6rem; flex-wrap: wrap; justify-content: center; }
  .confirm { justify-self: stretch; }
  .confirm p { margin: 0 0 0.6rem; line-height: 1.4; }
  .pair { display: flex; gap: 0.6rem; justify-content: flex-end; }
  .error { margin: 0; color: var(--ks-error); }
</style>
