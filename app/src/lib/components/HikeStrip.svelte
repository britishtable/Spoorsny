<script lang="ts">
  /**
   * Hiking mode's top strip: how far done and to go, what is coming up, and when to turn back.
   * Read at arm's length, so it has the app's largest type.
   */
  import { onDestroy, onMount } from 'svelte';
  import { nextAhead, type AheadItem } from '$lib/hike/ahead';
  import { hikeSession } from '$lib/hike/session.svelte';
  import { turnaroundLine } from '$lib/hike/turnaround';
  import { formatDistance } from '$lib/map/profile';
  import { paceFactor } from '$lib/map/trip-progress';
  import { livePosition } from '$lib/position/live';
  import { textScale } from '$lib/text-scale';
  import { trackState } from '$lib/track/recorder';

  let { onopen }: { onopen: (item: AheadItem) => void } = $props();

  const HEADING_BACK_MS = 30_000;

  let progress = $derived($hikeSession?.progress ?? null);
  let ahead = $derived($hikeSession && progress ? nextAhead($hikeSession.items, progress, 3) : []);

  // "Heading back" is said on the turn, and stays long enough to be read.
  let turned = $derived(progress?.turnedNow ?? false);
  let headingBack = $state(false);
  let headingTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    if (!turned) return;
    headingBack = true;
    clearTimeout(headingTimer);
    headingTimer = setTimeout(() => (headingBack = false), HEADING_BACK_MS);
  });
  onDestroy(() => clearTimeout(headingTimer));

  let off = $derived(progress?.off === true && progress.offM !== null);
  let line = $derived.by(() => {
    const p = progress;
    if (!p) return 'Waiting for your position…';
    if (off) {
      const side = p.toRoute ? ` · the route is to your ${p.toRoute.side}` : '';
      return `Off route by ${formatDistance(p.offM!)}${side}`;
    }
    if (headingBack) return 'Heading back';
    if (p.phase === 'to-start') {
      return p.toStart
        ? `Head to the start · ${formatDistance(p.toStart.metres)} ${p.toStart.bearing}`
        : 'Waiting for a better GPS fix';
    }
    const done = `${formatDistance(p.doneM)} done`;
    return p.leftM === null ? done : `${done} · ${formatDistance(p.leftM)} ${p.leftLabel}`;
  });

  // The turn-back time runs on the clock, with or without a new fix.
  let minute = $state(0);
  onMount(() => {
    const clock = setInterval(() => minute++, 60_000);
    return () => clearInterval(clock);
  });

  let turnaround = $derived.by(() => {
    void minute;
    const s = $hikeSession;
    if (!s?.progress) return null;
    const fix = $livePosition.fix;
    // With no fix (just reloaded) the start of the line is near enough for the sunset.
    const at: [number, number] | null = fix
      ? [fix.lon, fix.lat]
      : s.plan.coords.length ? [s.plan.coords[0][0], s.plan.coords[0][1]] : null;
    if (!at) return null;
    const now = Date.now();
    return turnaroundLine({
      plan: s.plan,
      progress: s.progress,
      now: new Date(now),
      pace: paceFactor($trackState.points, now),
      at
    });
  });

  // --ks-text-strip is declared on :root, so its boost has to be set there too (app.css).
  onMount(() => {
    const root = document.documentElement;
    const stop = textScale.subscribe((s) => root.style.setProperty('--ks-strip-boost', s > 1 ? '1.2' : '1'));
    return () => {
      stop();
      root.style.removeProperty('--ks-strip-boost');
    };
  });
</script>

{#if $hikeSession}
  <div class="strip" class:peek={$hikeSession.peek} data-testid="hike-strip">
    <div class="line1" role="status" aria-live="polite" data-tone={off ? 'warn' : 'normal'}>{line}</div>
    {#if ahead.length}
      <div class="ahead">
        {#each ahead as { item, inM }, i (item.id)}
          {#if i}<span aria-hidden="true">·</span>{/if}
          <button type="button" onclick={() => onopen(item)}>{item.name} {formatDistance(inM)}</button>
        {/each}
      </div>
    {/if}
    {#if turnaround}
      <div class="turn" data-tone={turnaround.tone}>{turnaround.text}</div>
    {/if}
  </div>
{/if}

<style>
  .strip {
    position: absolute; top: 8px; left: 8px; right: 8px; z-index: 3;
    max-width: 30rem; max-height: 50%; overflow-y: auto; margin: 0 auto; padding: 0.6rem 0.8rem;
    border-radius: var(--ks-radius-card); background: var(--ks-surface); color: var(--ks-ink);
    box-shadow: var(--ks-shadow-pop); font-variant-numeric: tabular-nums;
  }
  /* While the whole map is shown, the toolbar has the top. */
  .strip.peek { top: calc(8px + var(--ks-bar-h) + 8px); }
  .line1 { font-size: var(--ks-text-strip); font-weight: 700; line-height: 1.2; }
  .ahead { display: flex; flex-wrap: wrap; align-items: center; column-gap: 0.4rem; font-size: var(--ks-text-lg); }
  .ahead button {
    min-height: 44px; padding: 0 0.2rem; border: 0; background: none; color: var(--ks-link);
    font-weight: 600; text-align: left;
  }
  .turn { font-size: var(--ks-text-lg); }
  [data-tone='warn'] { color: var(--ks-danger-ink); }
  .turn[data-tone='warn'] { font-weight: 700; }
</style>
