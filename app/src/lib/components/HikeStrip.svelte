<script lang="ts">
  /**
   * Hiking mode's top strip: how far done and to go, what is coming up, and when to turn back.
   * Read at arm's length, so it has the app's largest type.
   */
  import { onDestroy, onMount } from 'svelte';
  import { elapsedWords, hikeClock } from '$lib/hike/clock';
  import { nearby, nextAhead, type AheadItem } from '$lib/hike/ahead';
  import { hikeSession, pausedWords } from '$lib/hike/session.svelte';
  import { finishEstimator } from '$lib/hike/finish';
  import { heightNow, heightWords, lineHeights, stillThere } from '$lib/hike/height';
  import { phoneReadings } from '$lib/hike/readings.svelte';
  import { turnaroundLine } from '$lib/hike/turnaround';
  import { hikeStripBottom, hikeStripLeast, layersOpen, mapButtonsTop } from '$lib/map/guidance';
  import { formatDistance } from '$lib/map/profile';
  import { livePosition } from '$lib/position/live';
  import { textScale } from '$lib/text-scale';
  import { trackState } from '$lib/track/recorder';

  let { onopen }: { onopen: (item: AheadItem) => void } = $props();

  const HEADING_BACK_MS = 30_000;

  let progress = $derived($hikeSession?.progress ?? null);
  let free = $derived($hikeSession?.plan.source === 'free');
  // Where the hiker is: the fix, or (just reloaded) the last crumb.
  let here = $derived.by((): [number, number] | null => {
    const fix = $livePosition.fix;
    if (fix) return [fix.lon, fix.lat];
    const last = $hikeSession?.crumbs?.at(-1);
    return last ? [last.lon, last.lat] : null;
  });
  // On a free walk nothing is ahead, only near: the nearest landmarks, with which way they are.
  let ahead = $derived.by(() => {
    const s = $hikeSession;
    if (!s || !progress) return [];
    if (!free) return nextAhead(s.items, progress, 3).map(({ item, inM }) => ({ item, label: formatDistance(inM) }));
    return here ? nearby(s.items, here, 3).map(({ item, metres, bearing }) => ({ item, label: `${formatDistance(metres)} ${bearing}` })) : [];
  });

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
    if (free && $hikeSession) return `${done} · ${elapsedWords($hikeSession.startedAt, now)}`;
    return p.leftM === null ? done : `${done} · ${formatDistance(p.leftM)} ${p.leftLabel}`;
  });

  // The turn-back time, and a free walk's time out, run on the clock, with or without a new fix.
  let now = $derived($hikeClock);

  // How high the hiker is, and, where the line above does not say it, how long they have been going.
  const readings = phoneReadings();
  let plan = $derived($hikeSession?.plan ?? null);
  let heights = $derived(lineHeights(plan));
  let placedAt = $derived($hikeSession?.lastFixAt ?? null);
  let height = $derived(
    placedAt !== null && stillThere(placedAt, now, $trackState.recording)
      ? heightNow(heights, progress && !progress.off ? progress.alongM : null, readings.list, placedAt) : null
  );
  let startedAt = $derived($hikeSession?.startedAt);
  let sofar = $derived([
    ...(height === null ? [] : [{ words: heightWords(height), time: false }]),
    ...(free || startedAt === undefined ? [] : [{ words: elapsedWords(startedAt, now), time: true }])
  ]);
  /** The Layers list is open over the whole map: above it stay how far there is to go, a warning to turn back and what is paused. */
  let folded = $derived($layersOpen && ($hikeSession?.peek ?? false));

  // When they will finish, once this walk has shown their pace.
  const estimator = finishEstimator();
  let finish = $derived(estimator.at($hikeSession, now));

  let turnaround = $derived.by(() => {
    const s = $hikeSession;
    if (!s?.progress) return null;
    // With no fix (just reloaded) the start of the line is near enough for the sunset.
    const at: [number, number] | null = here ?? (s.plan.coords.length ? [s.plan.coords[0][0], s.plan.coords[0][1]] : null);
    if (!at) return null;
    return turnaroundLine({
      plan: s.plan,
      progress: s.progress,
      now: new Date(now),
      pace: estimator.pace(s, now) ?? 1,
      at,
      startedAt: s.startedAt,
      finishAt: finish?.at
    });
  });

  // It ends above the map's buttons, whatever they have grown to. The places ahead give way first, then the
  // text gets smaller, then how high and how long goes; how far, when to turn back and what is paused are never cut.
  const SHARE = 0.56;
  const GAP = 8;
  /** Less than a place's own height shows no place. */
  const PLACE = 44;
  let strip = $state<HTMLElement>();
  /**
   * How much of the places ahead fades at the bottom, in px, where some are out of sight below: the one that is
   * cut, or the last whole one where others are whole above it. Never the only one there is to read.
   */
  let fade = $state(0);
  function look(): void {
    const places = strip?.querySelector('.ahead');
    fade = 0;
    if (!places || places.scrollHeight - places.scrollTop - places.clientHeight <= 1) return;
    const view = places.getBoundingClientRect();
    const whole = [...places.querySelectorAll('button')].map((b) => b.getBoundingClientRect()).filter((r) => r.top >= view.top - 1 && r.bottom <= view.bottom + 1);
    if (!whole.length) return;
    const most = 1.6 * parseFloat(getComputedStyle(places).fontSize);
    const cut = view.bottom - whole[whole.length - 1].bottom;
    fade = cut >= 8 ? Math.min(cut, most) : whole[0].bottom < whole[whole.length - 1].top + 1 ? most : 0;
  }
  function fit(): void {
    const el = strip;
    if (!el) return;
    const map = el.offsetParent?.clientHeight ?? 0;
    if (map > 0) {
      const places = el.querySelector<HTMLElement>('.ahead');
      const style = getComputedStyle(el);
      // Its padding is read with its lines: it is less where the text is smaller.
      const kept = () => Math.ceil([...el.children].reduce((sum, c) => (c === places ? sum : sum + c.getBoundingClientRect().height), parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)));
      const most = Math.min($mapButtonsTop - GAP, map) - el.offsetTop;
      const needs = [0, 1, 2, 3].map((tight) => {
        el.dataset.tight = `${tight}`;
        return kept();
      });
      hikeStripLeast.set(el.offsetTop + needs[3]);
      const fits = needs.findIndex((n) => n <= most);
      const tight = fits < 0 ? 3 : fits;
      el.dataset.tight = `${tight}`;
      const need = needs[tight];
      const height = Math.min(most, Math.max(need, map * SHARE));
      el.style.maxHeight = `${height}px`;
      el.toggleAttribute('data-no-places', height - need < PLACE);
    }
    hikeStripBottom.set(el.offsetTop + el.offsetHeight);
    look();
  }
  $effect(() => {
    void [$mapButtonsTop, $hikeSession?.peek, line, ahead, finish, turnaround, $pausedWords, sofar, folded];
    if (!strip) return;
    fit();
    // Its own size, for the map's; its lines', for the size of the text.
    const watch = new ResizeObserver(fit);
    for (const el of [strip, ...strip.children]) watch.observe(el);
    return () => watch.disconnect();
  });
  onDestroy(() => {
    hikeStripBottom.set(0);
    hikeStripLeast.set(0);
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
  <div class="strip" class:peek={$hikeSession.peek} class:folded data-testid="hike-strip" data-tight="0" bind:this={strip}>
    <div class="line1" role="status" aria-live="polite" data-tone={off ? 'warn' : 'normal'}>
      <span class="figures">
        {#each line.split(' · ') as part, i (i)}
          <span class="figure">{#if i}<span class="dot">{' · '}</span>{/if}{part}</span>
        {/each}
      </span>
    </div>
    {#if sofar.length}
      <div class="sofar figures">
        {#each sofar as { words, time }, i (time)}
          <span class="figure" class:time={time && i > 0}>{#if i}<span class="dot" aria-hidden="true">·</span>{/if}<span>{words}</span></span>
        {/each}
      </div>
    {/if}
    {#if ahead.length}
      <div class="ahead figures" class:more={fade > 0} style:--fade="{fade}px" onscroll={look}>
        {#each ahead as { item, label }, i (item.id)}
          <span class="figure">
            {#if i}<span class="dot" aria-hidden="true">·</span>{/if}
            <button type="button" onclick={() => onopen(item)}>{item.name} {label}</button>
          </span>
        {/each}
      </div>
    {/if}
    {#if finish}<div class="turn">{finish.text}</div>{/if}
    {#if turnaround}
      <div class="turn" data-tone={turnaround.tone}>
        {#if turnaround.short}<span class="full">{turnaround.text}</span><span class="short">{turnaround.short}</span>{:else}{turnaround.text}{/if}
      </div>
    {/if}
    {#if $pausedWords}<div class="paused">{$pausedWords}</div>{/if}
  </div>
{/if}

<style>
  /* Where it is all too much for its share of the map, the places ahead scroll and give way: when to turn back is
     always in sight. How far down it may come is measured (fit). */
  .strip {
    position: absolute; top: 8px; left: 8px; right: 8px; z-index: 3; display: flex; flex-direction: column; container-type: inline-size;
    max-width: 30rem; max-height: 56%; box-sizing: border-box; overflow-y: auto; margin: 0 auto; padding: 0.6rem 0.8rem;
    border-radius: var(--ks-radius-card); background: var(--ks-surface); color: var(--ks-ink);
    box-shadow: var(--ks-shadow-pop); font-variant-numeric: tabular-nums;
  }
  /* While the whole map is shown, the toolbar has the top. */
  .strip.peek { top: calc(8px + var(--ks-bar-h) + 8px + env(safe-area-inset-top, 0px)); }
  .line1 { font-size: var(--ks-text-strip); font-weight: 700; line-height: 1.2; }
  /* A dot stands in the gap before its figure. The first figure of a line has its dot left of the list's
     edge, where it is cut away: no line starts or ends with one. 4px is a button's focus ring. */
  .figures { display: flex; flex-wrap: wrap; align-items: center; column-gap: 0.8em; clip-path: inset(-6px -6px -6px -4px); }
  .figure { position: relative; min-width: 0; overflow-wrap: break-word; }
  .dot { position: absolute; top: 50%; left: -0.8em; width: 0.8em; transform: translateY(-50%); text-align: center; }
  .strip > * { flex: none; }
  .strip > .ahead { flex: 0 1 auto; min-height: 0; overflow-y: auto; font-size: var(--ks-text-lg); }
  /* It scrolls: what is cut at the bottom fades away, onto the strip's own colour. */
  .ahead.more { mask-image: linear-gradient(to top, transparent, var(--ks-ink) var(--fade)); }
  /* Inside the button, as what scrolls cuts what is outside. */
  .ahead button:focus-visible { outline-offset: -3px; }
  .ahead button {
    min-height: 44px; padding: 0 0.2rem; border: 0; background: none; color: var(--ks-link);
    font-weight: 600; text-align: left;
  }
  .turn, .paused, .sofar { font-size: var(--ks-text-lg); }
  .sofar { font-weight: 600; line-height: 1.3; }
  .strip.folded > :is(.sofar, .ahead), .strip.folded > .turn:not([data-tone='warn']) { display: none; }
  .strip.folded > .line1 { font-size: var(--ks-text-lg); }
  .paused { font-weight: 700; }
  [data-tone='warn'] { color: var(--ks-danger-ink); }
  .turn[data-tone='warn'] { font-weight: 700; }
  /* The em is the text's own size: a small phone with large text gets each a size smaller. */
  @container (max-width: 14.5em) { .strip > .ahead, .turn, .paused, .sofar { font-size: var(--ks-text-md); } }
  /* The smallest of all: a place ahead is worth more than the time, which the phone has too. */
  @container (max-width: 11.5em) { .line1 { font-size: var(--ks-text-lg); } .turn, .paused, .sofar { font-size: var(--ks-text-sm); line-height: 1.3; } .time { display: none; } }
  .strip:global([data-no-places]) > .ahead { display: none; }
  .strip:global(:not([data-tight='0'])) { padding: 0.4rem 0.7rem; }
  .strip:global([data-tight='1']) .line1 { font-size: var(--ks-text-md); }
  .strip:global(:not([data-tight='0'])) > :is(.turn, .paused, .sofar) { font-size: var(--ks-text-sm); line-height: 1.3; }
  .strip:global(:is([data-tight='2'], [data-tight='3'])) { padding-block: 0.25rem; }
  .strip:global(:is([data-tight='2'], [data-tight='3'])) .line1 { font-size: var(--ks-text-sm); }
  /* With no room for it all, when to turn back stays, in fewer words. */
  .strip:global([data-tight='3']) > :is(.sofar, .turn:not([data-tone])), .strip:global([data-tight='3']) .full { display: none; }
  .strip:global(:not([data-tight='3'])) .short { display: none; }
</style>
