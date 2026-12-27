<script lang="ts">
  /**
   * Where the hiker is being guided: what is left, and an arrow pointing the way to walk now.
   * The arrow turns with the phone when it knows which way the phone faces, else with the map.
   */
  import { onDestroy } from 'svelte';
  import { bearingDeg, guideStripAside, guideStripHeight, guidance, pointReadout } from '$lib/map/guidance';
  import type { GuideInfo } from '$lib/map/view/guide.svelte';
  import type { Fix } from '$lib/position/source';
  import UnsavedTrack from './UnsavedTrack.svelte';

  let { fix, mapBearing = 0, facing = null, info = null }: {
    fix: Fix | null;
    mapBearing?: number;
    /** Which way the phone faces, degrees true, when known. */
    facing?: number | null;
    /** What the route or the day's progress says, the point the arrow aims at, and hiking mode. */
    info?: GuideInfo | null;
  } = $props();

  // Why the last tap on Hiking mode came to nothing, for the guidance it was tapped on.
  let problem = $state.raw<{ of: unknown; text: string } | null>(null);
  // The guidance whose hike is being got ready.
  let starting = $state.raw<unknown>(null);
  let busy = $derived(!!$guidance && starting === $guidance);
  /** A track of the hiker's own is to be saved or cleared before the hike starts. */
  let unsaved = $state(false);
  let gone = false;
  onDestroy(() => (gone = true));
  async function hikingMode(): Promise<void> {
    const of = $guidance;
    if (busy || !info?.hike) return;
    problem = null;
    starting = of;
    const why = await info.hike(() => gone);
    if (starting === of) starting = null;
    if (typeof why === 'string') problem = { of, text: why };
    else if (why) unsaved = true;
  }

  // With nothing worked out yet (no network, no day line), a point is guided to straight.
  let target = $derived($guidance?.kind === 'point' ? { lon: $guidance.lon, lat: $guidance.lat } : null);
  let read = $derived(fix && target && !info ? pointReadout(fix, target) : null);
  let aim = $derived(info?.aim ?? target);
  let arrowDeg = $derived(fix && aim ? bearingDeg(fix, aim) - (facing ?? mapBearing) : null);

  // A fix can go quiet in a kloof: say how old the position behind these numbers is.
  let now = $state(Date.now());
  const tick = setInterval(() => (now = Date.now()), 15_000);
  onDestroy(() => clearInterval(tick));
  let staleMin = $derived(fix ? Math.floor((now - fix.at) / 60_000) : 0);

  // Its height, for what shares the top left of the map (the purpose chip goes below it). It grows
  // and shrinks with its lines, so it is measured, not assumed.
  let height = $state(0);
  $effect(() => guideStripHeight.set($guidance ? height : 0));
  onDestroy(() => guideStripHeight.set(0));
</script>

{#if $guidance}
  <div class="strip" class:aside={$guideStripAside} role="status" bind:clientHeight={height}>
    <div class="arrow" data-testid="guide-arrow" style="transform: rotate({arrowDeg ?? 0}deg)" class:idle={arrowDeg === null}>
      <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M12 2 19 21l-7-4-7 4z" fill="currentColor" /></svg>
    </div>
    <div class="txt">
      <div class="name">{$guidance.kind === 'point' ? $guidance.name : $guidance.label}</div>
      {#if !fix}
        <div class="sub">Waiting for your position…</div>
      {:else if info?.headline}
        <div class="big">{info.headline}</div>
        {#if info.detail}<div class="sub">{info.detail}</div>{/if}
      {:else if read}
        <div class="big">{read.distance} <span class="brg">{read.bearing}</span></div>
      {/if}
      {#if fix && staleMin >= 2}<div class="stale">position {staleMin} min old</div>{/if}
      {#if info?.hike && $guidance.kind !== 'point'}
        <button type="button" class="hike" aria-busy={busy} aria-disabled={busy} onclick={() => void hikingMode()}>Hiking mode</button>
        {#if busy}<div class="sub" role="status">Getting the map ready…</div>{/if}
        {#if problem?.of === $guidance}<div class="stale">{problem.text}</div>{/if}
      {/if}
    </div>
    <button type="button" class="x ks-hit" aria-label="Stop guiding" onclick={() => guidance.set(null)}>
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" /></svg>
    </button>
  </div>
{/if}
{#if unsaved}<UnsavedTrack onready={() => { unsaved = false; void hikingMode(); }} oncancel={() => (unsaved = false)} />{/if}

<style>
  /* The whole width under the toolbar: what it says is safety text, so Layers goes below it
     where the map has the height. */
  .strip {
    position: absolute; top: calc(8px + var(--ks-bar-h) + 8px + env(safe-area-inset-top, 0px)); left: 8px; right: 8px; z-index: 3;
    max-width: 30rem; margin: 0 auto; display: flex; align-items: center; gap: 0.7rem;
    padding: 0.55rem 0.5rem 0.55rem 0.8rem; border-radius: 16px;
    background: var(--ks-ink, #1b2420); color: #fff; box-shadow: 0 6px 20px rgb(12 20 16 / 0.28);
  }
  /* A short map: the right edge is left to Layers and the map's own buttons. */
  .strip.aside { right: calc(8px + var(--ks-bar-h) + 8px); }
  .arrow { flex: none; width: 34px; height: 34px; display: grid; place-items: center; color: #ffb37a; transition: transform 300ms ease; }
  .arrow.idle { opacity: 0.35; }
  @media (prefers-reduced-motion: reduce) { .arrow { transition: none; } }
  .txt { flex: 1; min-width: 0; }
  .name { font-size: var(--ks-text-xs); opacity: 0.75; overflow-wrap: break-word; }
  .big { font-size: var(--ks-text-lg); font-weight: 650; font-variant-numeric: tabular-nums; }
  .brg { font-size: var(--ks-text-sm); font-weight: 500; opacity: 0.8; margin-left: 0.3rem; }
  .sub { font-size: var(--ks-text-xs); opacity: 0.85; }
  .stale { font-size: var(--ks-text-xs); color: #ffcf8a; }
  .hike { display: block; min-height: 44px; margin-top: 0.35rem; padding: 0 0.9rem; border: 0; border-radius: 22px; background: rgb(255 255 255 / 0.12); color: #fff; font: inherit; font-size: var(--ks-text-sm); font-weight: 600; }
  /* 36 px to look at; .ks-hit makes it 44 to tap. */
  .x { position: relative; flex: none; width: 36px; height: 36px; border: 0; border-radius: 50%; background: rgb(255 255 255 / 0.12); color: #fff; display: grid; place-items: center; }
</style>
