<script lang="ts">
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { loadAccountSettings, session, verified } from '$lib/account/session';
  import { premiumAnswer, refreshPremium } from '$lib/premium/entitlement';
  import { BUYING, PLAY_SUBSCRIPTION, type PlanId, type StorePlan } from '$lib/premium/store';
  import { buy, myStore, restore, type Outcome } from '$lib/premium/buy';
  import { day, EXTRAS, FREE, priceLine, standing, terms } from '$lib/premium/words';

  const now = Date.now();
  let extras = $derived(EXTRAS.filter((e) => e.ready));
  let answer = $derived($session ? $premiumAnswer : null);
  let held = $derived(answer ? standing(answer, now) : null);
  let open = $derived(answer !== null && answer.canBuy && answer.playAvailable === true);
  /** Someone on the monthly plan may move to the yearly one. */
  let maySwitch = $derived(answer?.source === 'PLAY' && answer.plan === 'MONTHLY' && answer.state === 'ACTIVE' && answer.premium);

  let asked = $state(false);
  let plans = $state.raw<StorePlan[] | null>(null);
  let noPrices = $state(false);
  let loading = $state(false);

  /** What the account may buy, and whether its address is confirmed: not known is not confirmed. */
  async function askServer() {
    await Promise.all([refreshPremium(), $session && $verified === null ? loadAccountSettings() : null]);
    asked = true;
  }
  onMount(() => { void askServer(); });

  // Prices are Google's, asked for only by someone who can use them, as themselves.
  let pricesFor: string | null = null;
  $effect(() => {
    const id = $session?.id ?? null;
    if (id !== pricesFor) { pricesFor = null; plans = null; noPrices = false; }
    if (!BUYING || !id || pricesFor === id || !(open || maySwitch) || $verified !== true) return;
    pricesFor = id;
    void loadPrices(id);
  });
  async function loadPrices(id: string) {
    loading = true;
    noPrices = false;
    try {
      const found = await (await myStore()).plans();
      if ($session?.id !== id) return;
      plans = found;
      noPrices = found.length === 0;
    } catch {
      if ($session?.id === id) noPrices = true;
    } finally {
      loading = false;
    }
  }
  async function tryAgain() {
    await askServer();
    // Someone Google has not been asked for yet is asked for by the effect above.
    if (noPrices && $session && $verified === true && (open || maySwitch)) await loadPrices($session.id);
  }

  // The yearly plan first. A closed tester has their own in its place.
  let yearly = $derived.by(() => {
    const id: PlanId = answer?.testerPrice ? 'yearly-tester' : 'yearly';
    return plans?.find((p) => p.id === id) ?? null;
  });
  let monthly = $derived(plans?.find((p) => p.id === 'monthly') ?? null);
  let offered = $derived([yearly, monthly].filter((p): p is StorePlan => p !== null));
  let picked = $state<PlanId | null>(null);
  let plan = $derived(offered.find((p) => p.id === picked) ?? offered[0] ?? null);
  let trial = $derived(answer?.trialAvailable === true && plan?.trialDays != null);

  let busy = $state(false);
  let outcome = $state<Outcome | null>(null);
  let restoring = $state(false);
  /** Google has it and we don't know it yet: not the moment to sell it again. */
  let bought = $derived(outcome === 'waiting' || outcome === 'pending');
  async function act(what: () => Promise<Outcome>, isRestore = false) {
    if (busy) return;
    busy = true;
    restoring = isRestore;
    outcome = null;
    try { outcome = await what(); } finally { busy = false; }
  }

  let said = $derived.by((): { text: string; wrong: boolean } | null => {
    switch (outcome) {
      case 'premium': return { text: 'Thank you. Your Premium is on.', wrong: false };
      case 'nothing': return { text: 'We found no Premium subscription on this phone\'s Google account.', wrong: false };
      case 'waiting': return { text: "Google Play has your subscription, but we couldn't reach our server. Premium comes on by itself once we can.", wrong: false };
      case 'pending': return { text: 'Google Play is still waiting for your payment. Premium comes on when it goes through.', wrong: false };
      case 'elsewhere': return { text: "This Google account's subscription belongs to another Spoorsny account. Sign in to that one, or write to us.", wrong: true };
      case 'offline': return { text: "Google Play couldn't be reached. Try again with signal.", wrong: true };
      case 'failed': return { text: restoring ? "Google Play couldn't check your subscription. Try again." : "Google Play couldn't finish that, and you haven't subscribed. Try again.", wrong: true };
      default: return null; // cancelled: they know
    }
  });
</script>

<svelte:head><title>Spoorsny Premium</title></svelte:head>

<div class="ks-page">
  <h1>Spoorsny Premium</h1>
  {#if !BUYING}
    <p>There's nothing here.</p>
  {:else}
    <!-- What it says of regions is true once the region limit is built, and is not said before. -->
    {#if EXTRAS[0].ready}<p class="lead">Premium keeps every region on your phone, and pays for the maps and guides to keep growing.</p>{/if}

    {#if said}<p class="said" class:wrong={said.wrong} role={said.wrong ? 'alert' : 'status'}>{said.text}</p>{/if}

    {#if held && answer}
      <h2 class="ks-group-title">Your Premium</h2>
      <div class="ks-group">
        <div>
          <p class="ks-row-title">{held.plan}</p>
          <p class="state">{held.says}</p>
          {#if answer.source === 'WEB'}
            <p class="ks-row-about">Paid by card through your Spoorsny account.</p>
          {:else}
            <p class="ks-row-about">{answer.state === 'CANCELLED' ? 'You can turn renewal back on in Google Play until then.' : 'Paid through Google Play, where you can cancel any time.'}</p>
          {/if}
        </div>
        {#if answer.source !== 'WEB'}
          <div><a class="ks-btn ks-btn-wide" href={PLAY_SUBSCRIPTION} target="_blank" rel="noopener">Manage in Google Play</a></div>
        {/if}
      </div>
      {#if maySwitch && yearly && answer.periodEnd}
        <h2 class="ks-group-title">Pay by the year</h2>
        <div class="ks-group"><div>
          <p class="ks-row-title">{priceLine(yearly)}</p>
          {#if yearly.perMonth}<p class="ks-row-about">{yearly.perMonth} a month</p>{/if}
          <p class="state">Google Play charges it on {day(answer.periodEnd, now)}, when the month you've paid for ends. Renews each year. Cancel any time in Google Play.</p>
          <button type="button" class="ks-btn ks-btn-wide" disabled={busy}
            onclick={() => act(() => buy(yearly!.id, { trial: false, from: 'monthly' }))}>Switch to yearly</button>
        </div></div>
      {/if}
    {:else if answer?.premium}
      <p class="said" role="status">You have Premium free{answer.until ? ` until ${day(answer.until, now)}` : ''}.{answer.foundingTester ? ' Thank you for testing.' : ''}</p>
    {/if}

    <h2 class="ks-group-title">What you get</h2>
    <div class="ks-group">
      {#if extras.length}
        <ul>{#each extras as e (e.text)}<li>{e.text}</li>{/each}</ul>
      {:else}
        <p class="state">The extras are still being built. For now, Premium pays for the work on the maps and guides.</p>
      {/if}
    </div>

    <h2 class="ks-group-title">What stays free</h2>
    <div class="ks-group">
      <div>
        <p class="state">You don't need Premium to use Spoorsny. These are free for everyone:</p>
        <ul>{#each FREE as f (f)}<li>{f}</li>{/each}</ul>
      </div>
    </div>

    {#if !held}
      <h2 class="ks-group-title">Subscribe</h2>
      {#if !$session}
        <p class="state">Premium belongs to your account, so it follows you to a new phone.</p>
        <a class="ks-btn ks-btn-wide ks-btn-primary" href="{base}/account">Sign in to subscribe</a>
      {:else if $verified === false}
        <p class="state">Confirm your email address before you subscribe, so that your Premium can't be lost with your account.</p>
        <a class="ks-btn ks-btn-wide" href="{base}/account">Go to your account</a>
      {:else if answer && !open && asked}
        <p class="state">Premium isn't on sale for your account yet.</p>
      {:else if plan && $verified === true}
        {#if answer?.foundingTester && answer.testerPrice && yearly?.id === 'yearly-tester'}
          <p class="state">Thank you for testing. Your price is {priceLine(yearly)} for as long as you stay subscribed.</p>
        {/if}
        <div class="ks-group" role="radiogroup" aria-label="Plan">
          {#each offered as p (p.id)}
            <label class="plan">
              <input type="radio" name="plan" value={p.id} checked={plan.id === p.id} disabled={busy} onchange={() => (picked = p.id)} />
              <span>
                <span class="ks-row-title">{priceLine(p)}</span>
                {#if p.perMonth}<span class="ks-row-about">{p.perMonth} a month</span>{/if}
                {#if p.id === 'yearly-tester'}<span class="ks-row-about">Closed tester price</span>{/if}
              </span>
            </label>
          {/each}
        </div>
        <p class="terms">{terms(plan, trial)}</p>
        <button type="button" class="ks-btn ks-btn-wide ks-btn-primary" disabled={busy || bought}
          onclick={() => act(() => buy(plan!.id, { trial }))}>{trial ? `Start ${plan.trialDays} days free` : 'Subscribe'}</button>
      {:else if loading || !(asked || noPrices)}
        <p class="state" role="status">Asking Google Play for prices…</p>
      {:else}
        <p class="state">Connect to see prices.</p>
        <button type="button" class="ks-btn ks-btn-wide" onclick={() => void tryAgain()}>Try again</button>
      {/if}
      {#if $session && open && $verified !== false}
        <button type="button" class="ks-btn ks-btn-wide ks-btn-quiet" disabled={busy} onclick={() => act(restore, true)}>Restore purchases</button>
      {/if}
    {/if}
    <p class="foot"><a href="{base}/privacy#premium">Privacy</a></p>
  {/if}
</div>

<style>
  .lead { margin: 0 0 1rem; line-height: 1.5; }
  .state { margin: 0; line-height: 1.45; }
  .ks-row-title + .state { margin-top: 0.25rem; }
  .ks-group .ks-btn { margin-top: 0.7rem; }
  .ks-group > div > .ks-btn:only-child { margin-top: 0; }
  p.state + .ks-btn, p.state + .ks-group { margin-top: 0.8rem; }
  ul { margin: 0; padding-left: 1.2rem; display: grid; gap: 0.35rem; line-height: 1.4; }
  .ks-group > ul { padding: 0.9rem 1rem 0.9rem 2.2rem; }
  p.state + ul { margin-top: 0.6rem; }
  .plan { display: flex; gap: 0.8rem; align-items: center; cursor: pointer; }
  .plan input { width: 1.3rem; height: 1.3rem; margin: 0; flex: none; accent-color: var(--ks-accent-fill); }
  .plan .ks-row-title, .plan .ks-row-about { display: block; }
  .terms { margin: 0.8rem 0.25rem; line-height: 1.45; }
  .said { margin: 0 0 1rem; padding: 0.8rem 1rem; border-radius: var(--ks-radius-card); background: var(--ks-page-raised); line-height: 1.45; }
  .said.wrong { color: var(--ks-error); }
  .foot { margin: 1.25rem 0 0; text-align: center; font-size: var(--ks-text-sm); }
</style>
