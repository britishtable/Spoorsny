<script lang="ts">
  import '../app.css';
  import { onMount } from 'svelte';
  import { base } from '$app/paths';
  import { page } from '$app/state';
  import { afterNavigate, goto } from '$app/navigation';
  import { hydrate } from '$lib/journal/store';
  import { get } from 'svelte/store';
  import { loadAccountSettings, restoreSession, session } from '$lib/account/session';
  import { apiBaseUrl } from '$lib/api/config';
  import { refreshFriends } from '$lib/friends/friends';
  import { refreshNews } from '$lib/friends/news';
  import { redeemHeldInvite } from '$lib/friends/invite';
  import { followSessionForFriends } from '$lib/friends/follow-session';
  import { startPremium } from '$lib/premium/entitlement';
  import { BUYING } from '$lib/premium/store';
  import { useHeldTesterCode } from '$lib/premium/tester-code';
  import { adoptRecordings } from '$lib/library/adopt';
  import { startSync } from '$lib/sync/sync';
  import { hydrateOutbox } from '$lib/reports/outbox';
  import { refreshNotices } from '$lib/data/notices';
  import { NATIVE } from '$lib/native/flag';
  import { followTextScale } from '$lib/text-scale';
  import { initErrorReports } from '$lib/errors/report';
  import { countVisits } from '$lib/visits';
  import { guardPhotoUploads } from '$lib/photos/unload';
  import ActiveHikeBanner from '$lib/components/ActiveHikeBanner.svelte';
  import PremiumNotice from '$lib/components/PremiumNotice.svelte';
  import UpgradeBanner from '$lib/components/UpgradeBanner.svelte';
  import PageEmergency from '$lib/components/PageEmergency.svelte';
  import { emergencyOpen } from '$lib/map/emergency';
  import FirstRun from '$lib/components/FirstRun.svelte';
  import { FIRST_RUN_KEY, shouldShowFirstRun } from '$lib/first-run';
  import SiteCredit from '$lib/components/SiteCredit.svelte';
  import { inSearch, SITE, SHARE_IMAGE } from '$lib/seo/seo';
  import type { LayoutProps } from './$types';
  let { children }: LayoutProps = $props();
  // A page's own address; for a part of a trail that has a longer part, that one's (scripts/same-trail.ts).
  // Made from the page's own path: `base` is relative while the site is being built.
  let canonical = $derived(SITE + (page.data.route?.sameTrailAs ? page.url.pathname.replace(/[^/]+$/, page.data.route.sameTrailAs) : page.url.pathname));
  const FRIENDS_REFRESH_MS = 60_000;
  // Back to the map as it was left (its area, its open route), when the map is where this page
  // was reached from; a page opened on its own goes to the map afresh.
  let fromApp = false;
  afterNavigate(({ from }) => { if (from) fromApp = true; });
  // First run: read once the page is in the browser (never in the prerendered page, which every
  // visitor gets), and shown on the bare home page only. A shared link lands where it points.
  let firstRunStored = $state<string | null>('unread');
  let showFirstRun = $derived(
    firstRunStored !== 'unread' &&
      shouldShowFirstRun(page.url.pathname.slice(base.length) || '/', firstRunStored, page.url.searchParams)
  );
  function readFirstRun(): string | null {
    try {
      return localStorage.getItem(FIRST_RUN_KEY);
    } catch {
      return '1';
    }
  }
  function back(e: MouseEvent) {
    if (!fromApp || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    history.back();
  }
  onMount(() => {
    // First, so that what goes wrong while the rest starts is reported.
    void initErrorReports();
    countVisits();
    const stopTextScale = followTextScale();
    firstRunStored = readFirstRun();
    if (NATIVE) void import('$lib/native/start').then((m) => m.startNative());
    // Closures and notices from the site: now, and each time the app comes back into view.
    // With no signal the last copy read stays (data/notices.ts).
    void refreshNotices();
    const onVisibleNotices = () => { if (document.visibilityState === 'visible') void refreshNotices(); };
    document.addEventListener('visibilitychange', onVisibleNotices);
    // The phone keeps its sign-in in its secure store, which answers later; the website reads its own at once.
    const signedIn = NATIVE
      ? import('$lib/native/session').then((m) => m.restoreNativeSession()).catch(() => restoreSession())
      : Promise.resolve(restoreSession());
    // The account's settings may have changed on another device; the last known ones serve meanwhile.
    void signedIn.then(() => loadAccountSettings());
    // Friends and their requests: now, and each time the window comes back, at most once a minute.
    // The once-a-minute limit is per person: someone else signing in has their requests dot read at once.
    let friendsAt = 0;
    let friendsFor: string | null = null;
    function refreshFriendsSoon() {
      const id = get(session)?.id ?? null;
      if (id !== friendsFor) { friendsFor = id; friendsAt = 0; }
      if (!id || apiBaseUrl() === null || Date.now() - friendsAt < FRIENDS_REFRESH_MS) return;
      friendsAt = Date.now();
      void refreshFriends();
      void refreshNews();
    }
    // A person who came by an invite link and had to make an account is made friends on sign-in, then
    // shown their friends. Everyone else just gets the refresh (once: it is limited to once a minute).
    const stopWatching = followSessionForFriends({
      session,
      redeemHeld: redeemHeldInvite,
      refresh: async () => refreshFriendsSoon(),
      redeemed: () => { friendsFor = get(session)?.id ?? null; friendsAt = Date.now(); },
      goToFriends: () => goto(`${base}/friends`)
    });
    // Whether the account has Premium: asked on sign-in and on coming back, and kept for when there is no signal.
    const stopPremium = startPremium();
    // A closed tester who came by a tester link and had to make an account has the code used on sign-in,
    // then is shown the thank-you. Nobody else has a code held, and nothing happens for them.
    let testerFor: string | null = null;
    const stopTester = session.subscribe((u) => {
      const id = u?.id ?? null;
      if (id === testerFor) return;
      testerFor = id;
      if (!id) return;
      void useHeldTesterCode().then((answer) => { if (answer && id === testerFor) void goto(`${base}/t`); });
    });
    // A purchase the app was closed in the middle of. Nothing is asked unless one was begun.
    if (BUYING) void signedIn.then(() => import('$lib/premium/buy')).then((m) => m.resumePurchase()).catch(() => {});
    void signedIn.then(refreshFriendsSoon);
    window.addEventListener('focus', refreshFriendsSoon);
    // Sync only once the sign-in, the local hikes and the queued reports are loaded, so the first run sees them.
    let stop: (() => void) | null = null;
    let gone = false;
    // The pictures of finished hikes' maps, last of all and only once there has been a sync.
    let stopPictures: (() => void) | null = null;
    Promise.allSettled([signedIn, hydrate(), hydrateOutbox()]).then(() => {
      if (gone) return;
      stop = startSync();
      // Signed out, nothing more is to come: recordings without a hike get theirs. Signed in, a sync does it.
      if (!get(session)) void adoptRecordings().catch(() => {});
      void import('$lib/hike/map-picture').then((m) => { if (!gone) stopPictures = m.startMapPictures(); }).catch(() => {});
    });
    // The website uploads photos only while it's open: it warns before closing while any wait.
    const unguard = guardPhotoUploads();
    return () => {
      gone = true; stop?.(); stopPictures?.(); stopWatching(); stopPremium(); stopTester(); stopTextScale(); unguard(); window.removeEventListener('focus', refreshFriendsSoon);
      document.removeEventListener('visibilitychange', onVisibleNotices);
    };
  });
</script>

<!-- Every page's address for search engines and shared links. The title is each page's own: one set
     here as well would win over the map page's. A page of the reader's own is kept out of search. The Android app is not a website and has none of this. -->
<svelte:head>
  {#if !NATIVE}
    {#if inSearch(page.route.id)}
      <link rel="canonical" href={canonical} />
    {:else}
      <meta name="robots" content="noindex" />
    {/if}
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Spoorsny" />
    <meta property="og:url" content={canonical} />
    <meta property="og:image" content={SHARE_IMAGE} />
  {/if}
</svelte:head>

<!-- The map page has its own bar (MapToolbar), so it keeps the whole screen. Every other page
     is one step off the map, and its bar is the way back to it. -->
<!-- While first run is up, everything behind it is inert: Tab and taps reach only the dialog. -->
{#if page.route.id !== '/'}
  <header inert={showFirstRun}>
    <a class="back" href="{base}/" onclick={back}>
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
      Map
    </a>
    <button type="button" class="sos" onclick={() => emergencyOpen.set(true)}>Emergency</button>
  </header>
  <PageEmergency />
{/if}
<div class="banners" data-testid="banners" inert={showFirstRun}>
  <UpgradeBanner />
  <ActiveHikeBanner />
  <PremiumNotice />
</div>
<main inert={showFirstRun}>
  {@render children()}
  <!-- The map fills its page; its credit is at the foot of its list. -->
  {#if !NATIVE && page.route.id !== '/'}<SiteCredit />{/if}
</main>
{#if showFirstRun}<FirstRun onclose={() => (firstRunStored = '1')} />{/if}

<style>
  /* The pages' bar: one round control, the map's own kind, that goes back to the map. */
  header { padding: 0.6rem 0.75rem 0.25rem; display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; }
  /* Every page reaches the Emergency sheet in one tap, as the map does from its menu. */
  .sos {
    min-height: 44px; padding: 0 0.95rem; border: 0; border-radius: 999px; font: inherit; font-weight: 650;
    font-size: var(--ks-text-md); background: var(--ks-danger-tint); color: var(--ks-danger-ink); cursor: pointer;
  }
  .sos:focus-visible { outline: 3px solid var(--ks-focus); outline-offset: 2px; }
  /* The banners keep their place in the body's column, as if this wrapper were not there. */
  .banners { display: contents; }
  .back {
    display: inline-flex; align-items: center; gap: 0.15rem; min-height: 44px; padding: 0 0.95rem 0 0.55rem;
    border-radius: 999px; background: var(--ks-page-tonal); color: var(--ks-page-ink);
    font-weight: 600; font-size: var(--ks-text-md); text-decoration: none;
  }
  .back:hover, .back:active { background: var(--ks-page-tonal-strong); }
  /* body now has a definite height (see app.css), so main's flex-basis
     resolves to a real pixel height rather than content size. That makes
     .split's `height: 100%` on the home page resolve against the viewport
     instead of the sidebar's full content height. But a definite height also
     means main no longer grows to fit tall content, so route/settings pages
     (whose content routinely exceeds the viewport) need their own scroll
     container: overflow-y: auto here is what keeps them fully reachable. */
  main { flex: 1; min-height: 0; overflow-y: auto; padding: 0; max-width: none; }
</style>
