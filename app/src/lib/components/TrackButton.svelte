<script lang="ts">
  /**
   * The breadcrumb track's controls. MapView owns the recorder; this only shows and asks. The button
   * starts, pauses and resumes: its icon and its name are what a tap does, its words what is going on. The hiker's own paused track can be saved, exported or cleared here; a
   * hike's cannot, since ending the hike saves it and discarding the hike throws it away.
   */
  import { elapsedWords, hikeClock } from '$lib/hike/clock';
  import { formatDistance } from '$lib/map/profile';
  import { hasLine, trackSummary, walkedM, type TrackPoint } from '$lib/track/track';
  import { defaultTrackName, HikeNotSavedError, type SaveRecordingInput } from '$lib/tracks/save-recording';
  import { endsWords } from '$lib/tracks/hide-ends';
  import { loadTracks } from '$lib/tracks/store';
  import { EndsChoice } from '$lib/hike/ends-choice.svelte';
  import { endsOf, othersHideNow } from '$lib/hike/ends-nearby';
  import { activeHike, isLocked, SHARE_WITH, viewer } from '$lib/journal/store';
  import type { Visibility } from '$lib/data/types';
  import { tapAgain } from '$lib/tap-again.svelte';

  /** What the hiker chose; the map adds the route being followed. */
  type SaveChoice = Omit<SaveRecordingInput, 'routeId'>;

  let {
    recording, points, problem, hike = false, startedAt = null, older = false, noteShown = true, onstart, onstop, onexport, onclear, onsave, defaultVisibility = 'FRIENDS'
  }: {
    recording: boolean;
    points: TrackPoint[];
    problem: string | null;
    /** The recording is that of a hike under way. */
    hike?: boolean;
    /** When that hike began: its time runs on through rests, which record no point. */
    startedAt?: number | null;
    /** The track was begun before the hike under way, so it is not that hike's. */
    older?: boolean;
    /** False where the map has no room for the note on the GPX file: a screen reader still has it. */
    noteShown?: boolean;
    onstart: () => void;
    onstop: () => void;
    onexport: () => void;
    onclear: () => void;
    /** Files the stopped track in My tracks, as a hike too if asked, and empties the recorder. */
    onsave?: (choice: SaveChoice) => Promise<unknown>;
    /** Who a new hike is shared with unless the hiker says otherwise. */
    defaultVisibility?: Visibility;
  } = $props();

  const clearing = tapAgain();
  let summary = $derived(startedAt === null ? trackSummary(points) : `${formatDistance(walkedM(points))} · ${elapsedWords(startedAt, $hikeClock)}`);
  /** Something to save: one point, or some each alone between two pauses, make no line. */
  let line = $derived(hasLine(points));

  // Saving: a name first, filled in with the day, then the track goes to My tracks.
  let naming = $state(false);
  let name = $state('');
  let asHike = $state(true);
  let visibility = $state<Visibility>('FRIENDS');
  // Saved as the line of the hike under way, it starts as that hike has it. A track begun before that hike, or with
  // the hiker signed out of its account, is a hike of its own (tracks/save-recording.ts).
  let current = $derived(older || !$activeHike || isLocked($activeHike, $viewer) ? null : $activeHike);
  const ends = new EndsChoice(() => current?.hideEnds ?? false);
  let place = $derived(line && naming ? endsOf({ segments: [[points[0], points[points.length - 1]].map((p) => [p.lon, p.lat, null, null])] }) : null);
  let saving = $state(false);
  let saveFailed = $state(false);
  /** The track was filed but its hike was not: said outside the form, which has gone. */
  let hikeFailed = $state<string | null>(null);
  // The points it was said over: a new recording, or any change to them, takes the note away.
  let failedOver: TrackPoint[] | null = null;
  $effect(() => {
    if (points !== failedOver) hikeFailed = null;
  });
  $effect(() => {
    if (hike) naming = false;
  });
  function start() {
    hikeFailed = null;
    onstart();
  }
  function startSave() {
    name = defaultTrackName(points);
    asHike = true;
    visibility = defaultVisibility;
    ends.reset();
    // To say whether the other hikes hide this place.
    void loadTracks().catch(() => {});
    saveFailed = false;
    hikeFailed = null;
    naming = true;
  }
  async function save(e: SubmitEvent) {
    e.preventDefault();
    if (saving || !onsave) return;
    saving = true;
    saveFailed = false;
    try {
      await onsave({ name, asHike, visibility, ...(asHike && visibility !== 'PRIVATE' ? { hideEnds: ends.hidden, ...ends.patch } : {}) });
      naming = false;
    } catch (err) {
      if (err instanceof HikeNotSavedError) {
        naming = false;
        failedOver = points;
        hikeFailed = err.message;
      } else saveFailed = true;
    } finally {
      saving = false;
    }
  }

  function clear() {
    if (clearing.tap()) onclear();
  }
</script>

<div class="track">
  {#if problem}<p class="problem" role="status">{problem}</p>{/if}
  {#if hikeFailed && !recording && !hike}<p class="problem" role="alert">{hikeFailed}</p>{/if}
  {#if hike}
    <!-- Nothing but the button. -->
  {:else if naming && line && !recording}
    <form class="save ks-control" onsubmit={save}>
      {#if older}<p class="shown">This track started before your hike, so it is saved on its own.</p>{/if}
      <input aria-label="Track name" bind:value={name} maxlength="80" />
      <label class="check"><input type="checkbox" bind:checked={asHike} /> Save as a hike</label>
      {#if asHike}
        <label class="field">
          <span>Share with</span>
          <select bind:value={visibility}>
            {#each Object.entries(SHARE_WITH) as [v, label] (v)}<option value={v}>{label}</option>{/each}
          </select>
        </label>
        <p class="shown">Your default is {SHARE_WITH[defaultVisibility]}.</p>
        {#if visibility !== 'PRIVATE'}
          <label class="check"><input type="checkbox" aria-describedby="track-ends-note" bind:checked={ends.hidden} /> Hide where it starts and ends</label>
          <p class="shown" id="track-ends-note">{endsWords(ends.hidden, $othersHideNow(place, current?.id ?? null))}</p>
        {/if}
      {/if}
      {#if saveFailed}<p class="problem" role="alert">Couldn't save the track. Try again.</p>{/if}
      <div class="row">
        <button type="button" class="small" onclick={() => (naming = false)}>Cancel</button>
        <button type="submit" class="small go" disabled={saving}>{saving ? 'Saving…' : 'Save track'}</button>
      </div>
    </form>
  {:else if points.length && !recording}
    {#if !line}<p class="problem">Nothing recorded yet</p>{/if}
    <div class="row">
      {#if onsave && line}<button type="button" class="small ks-control" onclick={startSave}>Save</button>{/if}
      {#if line}<button type="button" class="small ks-control" aria-describedby="track-export-note" onclick={onexport}>Export GPX</button>{/if}
      <button type="button" class="small ks-control" class:danger={clearing.asking} aria-disabled={clearing.quiet} onclick={clear}>
        {clearing.asking ? 'Tap again to clear' : 'Clear track'}
      </button>
    </div>
    <!-- The file is the hiker's own, so it is whole: said where it is exported, since from there it may be sent on. -->
    {#if line}<p class="export-note ks-control" class:unseen={!noteShown} id="track-export-note">The GPX file has the whole track, where it starts and ends included, and its times.</p>{/if}
  {/if}
  {#if recording}
    <button type="button" class="rec on ks-control" aria-label="Pause recording ({summary})" onclick={onstop}>
      <svg data-icon="pause" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M8 5.5v13M16 5.5v13" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" /></svg>
      <span class="says"><strong><span class="live" aria-hidden="true"></span>Recording</strong><span>{summary}</span></span>
    </button>
  {:else if hike || points.length}
    <button type="button" class="rec paused ks-control" aria-label="Resume recording ({summary})" onclick={start}>
      <svg data-icon="play" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M7 5v14l12-7z" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linejoin="round" /></svg>
      <span class="says"><strong>Paused</strong><span>{summary}</span></span>
    </button>
  {:else}
    <button type="button" class="rec ks-control" aria-label="Record track" title="Record track" onclick={start}>
      <span class="dot" aria-hidden="true"></span>
    </button>
  {/if}
</div>

<style>
  .track { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
  .row { display: flex; gap: 6px; justify-content: flex-end; }
  .export-note { margin: 0; padding: 6px 10px; border-radius: 10px; box-sizing: border-box; width: min(17rem, 80vw); font-size: var(--ks-text-sm); }
  /* Its size kept, so the map can tell when there is room for it again. */
  .export-note.unseen { position: absolute; right: 0; bottom: 0; opacity: 0; pointer-events: none; }
  /* No taller than the map has room for between the toolbar and the two buttons under it: it scrolls. */
  .save {
    display: grid; gap: 8px; padding: 10px; border-radius: 14px; width: min(17rem, 80vw);
    max-height: max(8rem, calc(var(--column-room, 100vh) - 48px - 48px - 14px - 20px - 8px)); overflow-y: auto; overscroll-behavior: contain;
  }
  .save input {
    font: inherit; padding: 0.5rem 0.6rem; min-height: 44px; box-sizing: border-box; width: 100%;
    border: 1px solid color-mix(in srgb, currentColor 30%, transparent); border-radius: 8px; background: transparent; color: inherit;
  }
  .save select {
    font: inherit; padding: 0.4rem 0.5rem; min-height: 44px; box-sizing: border-box; width: 100%;
    border: 1px solid color-mix(in srgb, currentColor 30%, transparent); border-radius: 8px; background: transparent; color: inherit;
  }
  .save .field { display: grid; gap: 4px; font-size: var(--ks-text-sm); }
  .save .check { display: flex; align-items: center; gap: 8px; font-size: var(--ks-text-sm); min-height: 32px; }
  .save .check input { width: 20px; height: 20px; min-height: 0; margin: 0; }
  .save .small { border: 1px solid color-mix(in srgb, currentColor 30%, transparent); background: transparent; color: inherit; }
  .save .go { background: var(--ks-record); border-color: var(--ks-record); color: #fff; font-weight: 600; }
  .rec {
    min-width: 48px; height: 48px; border-radius: 24px; padding: 0 14px;
    display: flex; align-items: center; justify-content: center; gap: 8px;
    font-size: var(--ks-text-sm); font-variant-numeric: tabular-nums;
  }
  .dot { width: 16px; height: 16px; border-radius: 50%; background: var(--ks-record); flex: none; }
  .rec svg { flex: none; }
  /* The same height recording and paused, so that nothing on the map moves; higher where its two lines need it. */
  .rec.on, .rec.paused { height: max(48px, calc((var(--ks-text-md) + var(--ks-text-sm)) * 1.04)); padding-left: 12px; }
  .says { display: grid; justify-items: start; line-height: 1.02; white-space: nowrap; }
  .says strong { display: flex; align-items: center; gap: 6px; font-size: var(--ks-text-md); font-weight: 700; }
  .live { width: 10px; height: 10px; border-radius: 50%; background: currentColor; animation: pulse 1.6s ease-in-out infinite; }
  .rec.on { color: var(--ks-record); font-weight: 600; }
  /* Not red, and not the plain surface of the map's other buttons: told apart at a glance, in the sun too. */
  .rec.paused { background: var(--ks-chip-strong); outline: 2px solid var(--ks-ink); outline-offset: -2px; font-weight: 600; }
  .rec.paused:focus-visible { outline: 3px solid var(--ks-focus); outline-offset: 2px; }
  @keyframes pulse { 50% { opacity: 0.45; } }
  @media (prefers-reduced-motion: reduce) { .live { animation: none; } }
  .small {
    font-size: var(--ks-text-sm); font-weight: 600; padding: 0 0.9rem; min-height: 44px;
    border-radius: 999px;
  }
  .small.danger, .small.danger:hover, .small.danger:active { background: var(--ks-record); color: #fff; }
  .shown { margin: 0; max-width: 18rem; font-size: var(--ks-text-sm); line-height: 1.35; }
  .problem {
    margin: 0; max-width: 16rem; font-size: var(--ks-text-sm); line-height: 1.35; padding: 0.5rem 0.7rem;
    /* Its own ink: the note stays light in a dark scheme, where inherited text is white. */
    background: var(--ks-surface, #fafaf7); color: var(--ks-ink, #1b2420);
    border-radius: var(--ks-radius-row); box-shadow: var(--ks-shadow-control);
  }
</style>
