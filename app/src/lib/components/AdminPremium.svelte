<script lang="ts">
  /**
   * The admin page's Premium part: look up an account and give or end Premium by hand, and make the tester
   * codes that go out with a closed-test invitation. The server decides who may; a 403 is passed up.
   */
  import { onMount } from 'svelte';
  import { FriendsError } from '$lib/friends/friends';
  import {
    closeTesterCode, findAccount, grantPremium, makeTesterCode, revokeGrant, testerCodes,
    type AdminAccount, type GivenReason, type Grant, type TesterCode
  } from '$lib/premium/admin';
  import { testerUrl } from '$lib/premium/tester-code';

  let { ondenied }: { ondenied?: () => void } = $props();

  const FALLBACK = 'Something went wrong. Try again.';
  const SOURCE: Record<string, string> = { PLAY: 'Google Play', WEB: 'Website' };
  const PLAN: Record<string, string> = { MONTHLY: 'Monthly', YEARLY: 'Yearly', YEARLY_TESTER: 'Yearly, tester rate' };
  const STATE: Record<string, string> = {
    TRIAL: 'Free week', ACTIVE: 'Active', CANCELLED: 'Cancelled', GRACE: 'Payment failing', ON_HOLD: 'On hold',
    EXPIRED: 'Ended', REVOKED: 'Refunded'
  };
  const REASON: Record<string, string> = { TESTER: 'Tester', SUPPORT: 'Support', OWNER: 'Owner' };
  const when = (iso: string) =>
    new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Johannesburg' });
  /** The end of that day in South Africa, which keeps one time all year, as the instant the server wants. */
  const endOfDay = (date: string) => new Date(`${date}T23:59:59+02:00`).toISOString();

  let problem = $state<string | null>(null);
  let busy = $state(false);

  function fail(e: unknown) {
    if (e instanceof FriendsError && e.status === 403) ondenied?.();
    else problem = e instanceof FriendsError ? e.message : FALLBACK;
  }

  /** Runs one change at a time; what goes wrong is said above the part it belongs to. */
  async function act(fn: () => Promise<void>) {
    if (busy) return;
    busy = true;
    problem = null;
    try { await fn(); } catch (e) { fail(e); } finally { busy = false; }
  }

  // An account.
  let email = $state('');
  let account = $state<AdminAccount | null>(null);
  let noAccount = $state(false);
  let reason = $state<GivenReason>('SUPPORT');
  let endsOn = $state('');
  let note = $state('');
  let giving = $state(false);
  let ending = $state<string | null>(null);

  const live = (g: Grant) => !g.revokedAt && (!g.endsAt || Date.parse(g.endsAt) >= Date.now());

  async function load(address: string) {
    try {
      account = await findAccount(address);
      noAccount = false;
    } catch (e) {
      if (e instanceof FriendsError && e.status === 404) { account = null; noAccount = true; } else throw e;
    }
  }

  function find(e: SubmitEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    giving = false;
    ending = null;
    void act(() => load(email));
  }

  function askToGive(e: SubmitEvent) {
    e.preventDefault();
    problem = null;
    ending = null;
    giving = true;
  }

  function give() {
    const who = account;
    if (!who) return;
    void act(async () => {
      await grantPremium(who.id, reason, endsOn ? endOfDay(endsOn) : null, note.trim());
      giving = false;
      endsOn = '';
      note = '';
      await load(who.email);
    });
  }

  function end(id: string) {
    const who = account;
    if (!who) return;
    void act(async () => {
      await revokeGrant(id);
      ending = null;
      await load(who.email);
    });
  }

  // Tester codes.
  let codes = $state<TesterCode[] | null>(null);
  let codesFailed = $state(false);
  let label = $state('');
  let people = $state('');
  let expiresOn = $state('');
  let premiumUntil = $state('');
  let closing = $state<string | null>(null);
  let copied = $state<string | null>(null);
  let shownLink = $state<string | null>(null);

  const closed = (c: TesterCode) => Date.parse(c.expiresAt) <= Date.now();

  async function loadCodes() {
    try {
      codes = await testerCodes();
      codesFailed = false;
    } catch (e) {
      if (codes === null) codesFailed = true;
      fail(e);
    }
  }
  onMount(() => void loadCodes());

  function make(e: SubmitEvent) {
    e.preventDefault();
    const count = Number(people);
    if (!label.trim() || !Number.isInteger(count) || count < 1 || !expiresOn || !premiumUntil) {
      problem = 'A code needs a label, how many people it is for, and both dates.';
      return;
    }
    void act(async () => {
      const made = await makeTesterCode(label.trim(), count, endOfDay(expiresOn), endOfDay(premiumUntil));
      codes = [made, ...(codes ?? [])];
      label = '';
      people = '';
      expiresOn = '';
      premiumUntil = '';
    });
  }

  function close(code: string) {
    void act(async () => {
      await closeTesterCode(code);
      closing = null;
      await loadCodes();
    });
  }

  async function copy(code: string) {
    const link = testerUrl(code);
    try {
      await navigator.clipboard.writeText(link);
      copied = code;
      shownLink = null;
    } catch {
      // No clipboard here: the link is put on screen to copy by hand.
      copied = null;
      shownLink = code;
    }
  }
</script>

<section aria-labelledby="premium-account">
  <h2 class="ks-group-title" id="premium-account">Premium for an account</h2>
  {#if problem}<p class="error" role="alert">{problem}</p>{/if}
  <form class="find" onsubmit={find} novalidate>
    <div class="field">
      <label for="premium-email">Email</label>
      <input class="ks-input" id="premium-email" type="email" autocomplete="off" bind:value={email} />
    </div>
    <button type="submit" class="ks-btn" disabled={busy}>Find</button>
  </form>

  {#if noAccount}
    <p class="ks-muted" role="status">There's no account with that address.</p>
  {:else if account}
    <div class="ks-group account" role="group" aria-label="Account">
      <div>
        <p class="ks-row-title">{account.displayName}</p>
        <p class="ks-row-about">{account.email}</p>
        <p class="standing">
          {#if account.entitlement.premium && account.entitlement.until}Premium until {when(account.entitlement.until)}
          {:else if account.entitlement.premium}Premium, with no end date
          {:else}Not Premium{/if}
        </p>
        {#if account.mode === 'OFF'}<p class="ks-row-about">Premium is switched off on the server, so nothing here counts yet.</p>{/if}
        {#if account.foundingTester}<p class="ks-row-about">Closed tester</p>{/if}
        {#if account.trialUsedAt}<p class="ks-row-about">Free week used on {when(account.trialUsedAt)}</p>{/if}
      </div>
      {#if account.subscriptions.length}
        <ul class="rows" aria-label="Subscriptions">
          {#each account.subscriptions as s (s.source + s.referenceEnd + s.periodEnd)}
            <li>
              <span>{SOURCE[s.source] ?? s.source} · {PLAN[s.plan] ?? s.plan} · {STATE[s.state] ?? s.state} · {s.willRenew ? 'renews' : 'to'} {when(s.periodEnd)}</span>
              <span class="ks-row-about">Reference ends {s.referenceEnd}{#if s.sandbox}{' · '}test purchase{/if}{#if s.duplicate}{' · '}duplicate{/if}</span>
            </li>
          {/each}
        </ul>
      {/if}
      {#if account.grants.length}
        <ul class="rows" aria-label="Premium given by hand">
          {#each account.grants as g (g.id)}
            <li>
              <span>{REASON[g.reason] ?? g.reason} · {#if g.revokedAt}ended {when(g.revokedAt)}{:else if g.endsAt}until {when(g.endsAt)}{:else}no end date{/if}</span>
              {#if g.note}<span class="ks-row-about">{g.note}</span>{/if}
              {#if live(g)}
                {#if ending === g.id}
                  <div class="ks-ask-box confirm" role="group" aria-label="End this Premium">
                    <p>End this Premium for {account.displayName} now?</p>
                    <div class="pair">
                      <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={() => (ending = null)}>Cancel</button>
                      <button type="button" class="ks-btn ks-btn-small ks-btn-danger" disabled={busy} onclick={() => end(g.id)}>End Premium</button>
                    </div>
                  </div>
                {:else}
                  <div class="pair"><button type="button" class="ks-btn ks-btn-small" disabled={busy} onclick={() => { giving = false; ending = g.id; }}>End it</button></div>
                {/if}
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
      <form onsubmit={askToGive} novalidate>
        <p class="ks-row-title">Give Premium</p>
        <div class="field">
          <label for="premium-reason">Reason</label>
          <select class="ks-input" id="premium-reason" bind:value={reason}>
            <option value="SUPPORT">Support</option>
            <option value="OWNER">Owner</option>
          </select>
        </div>
        <div class="field">
          <label for="premium-ends">Ends on (leave empty for no end)</label>
          <input class="ks-input" id="premium-ends" type="date" bind:value={endsOn} />
        </div>
        <div class="field">
          <label for="premium-note">Note</label>
          <input class="ks-input" id="premium-note" type="text" maxlength="200" autocomplete="off" aria-describedby="premium-note-about" bind:value={note} />
          <p class="ks-row-about" id="premium-note-about">They can read this: it is in the copy of their data they can export.</p>
        </div>
        {#if giving}
          <div class="ks-ask-box confirm" role="group" aria-label="Give Premium">
            <p>Give {account.displayName} Premium {endsOn ? `until ${when(endOfDay(endsOn))}` : 'with no end date'}?</p>
            <div class="pair">
              <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={() => (giving = false)}>Cancel</button>
              <button type="button" class="ks-btn ks-btn-small ks-btn-primary" disabled={busy} onclick={give}>Give Premium</button>
            </div>
          </div>
        {:else}
          <div class="pair"><button type="submit" class="ks-btn" disabled={busy}>Give</button></div>
        {/if}
      </form>
    </div>
  {/if}
</section>

<section aria-labelledby="premium-codes">
  <h2 class="ks-group-title" id="premium-codes">Tester codes</h2>
  {#if codes === null && codesFailed}
    <button type="button" class="ks-btn" onclick={() => { problem = null; codesFailed = false; void loadCodes(); }}>Try again</button>
  {:else if codes === null}
    <p class="ks-muted" role="status">Loading tester codes…</p>
  {:else if codes.length === 0}
    <p class="ks-muted">No tester codes yet.</p>
  {:else}
    <ul class="ks-group codes" aria-label="Tester codes">
      {#each codes as c (c.code)}
        <li>
          <p class="ks-row-title">{c.label}</p>
          <p class="code">{c.code}</p>
          <p class="ks-row-about">{c.used} of {c.maxUses} used · {closed(c) ? 'Closed' : 'Expires'} {when(c.expiresAt)} · Premium until {when(c.grantEndsAt)}</p>
          {#if copied === c.code}<p class="ks-row-about" role="status">Link copied.</p>{/if}
          {#if shownLink === c.code}<p class="link">{testerUrl(c.code)}</p>{/if}
          {#if closing === c.code}
            <div class="ks-ask-box confirm" role="group" aria-label="Close {c.label}">
              <p>Close this code? Nobody new can use it. People who already have keep their Premium.</p>
              <div class="pair">
                <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={() => (closing = null)}>Cancel</button>
                <button type="button" class="ks-btn ks-btn-small ks-btn-danger" disabled={busy} onclick={() => close(c.code)}>Close code</button>
              </div>
            </div>
          {:else}
            <div class="pair">
              <button type="button" class="ks-btn ks-btn-small" onclick={() => void copy(c.code)}>Copy link</button>
              {#if !closed(c)}<button type="button" class="ks-btn ks-btn-small" disabled={busy} onclick={() => (closing = c.code)}>Close</button>{/if}
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  <form class="new" onsubmit={make} novalidate>
    <p class="ks-row-title">New code</p>
    <div class="field">
      <label for="code-label">Label</label>
      <input class="ks-input" id="code-label" type="text" maxlength="60" autocomplete="off" bind:value={label} />
    </div>
    <div class="field">
      <label for="code-people">How many people</label>
      <input class="ks-input" id="code-people" type="number" min="1" max="500" inputmode="numeric" bind:value={people} />
    </div>
    <div class="field">
      <label for="code-expires">Expires on</label>
      <input class="ks-input" id="code-expires" type="date" bind:value={expiresOn} />
    </div>
    <div class="field">
      <label for="code-until">Premium until</label>
      <input class="ks-input" id="code-until" type="date" bind:value={premiumUntil} />
    </div>
    <div class="pair"><button type="submit" class="ks-btn" disabled={busy}>Make code</button></div>
  </form>
</section>

<style>
  p { margin: 0; overflow-wrap: anywhere; }
  form { display: grid; gap: 0.9rem; }
  /* The button goes under the field where an address would not fit beside it. */
  .find { display: flex; flex-wrap: wrap; align-items: end; margin-bottom: 0.75rem; }
  .find .field { flex: 1 1 calc(12rem * var(--ks-text-scale, 1)); }
  .new { margin-top: 1rem; }
  .field { display: grid; gap: 0.35rem; }
  .field label { font-weight: 600; font-size: var(--ks-text-md); }
  .standing { margin-top: 0.4rem; font-weight: 600; }
  .rows, .codes { margin: 0; list-style: none; }
  .rows { display: grid; gap: 0.8rem; }
  .rows li, .codes li { display: grid; gap: 0.3rem; }
  .code { font-variant-numeric: tabular-nums; letter-spacing: 0.08em; font-weight: 600; }
  .link { user-select: all; }
  .pair { display: flex; gap: 0.6rem; margin-top: 0.3rem; }
  .confirm { display: grid; gap: 0.3rem; }
  .error { color: var(--ks-error); margin-bottom: 0.5rem; }
</style>
