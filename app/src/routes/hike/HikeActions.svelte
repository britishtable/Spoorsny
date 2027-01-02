<script lang="ts">
  /**
   * What the hiker does with a hike of their own: its line shown on the map, followed again and exported; the
   * hike edited, shared and deleted. Signed out, one saved to an account is used but not changed.
   */
  import { tick } from 'svelte';
  import { verified } from '$lib/account/session';
  import DeleteHike from '$lib/components/DeleteHike.svelte';
  import HikeSharing from '$lib/components/HikeSharing.svelte';
  import type { Hike } from '$lib/data/types';
  import { standingOf } from '$lib/friends/own-hikes';
  import { isLocked, viewer } from '$lib/journal/store';
  import { exportLine, followLine, showLine } from '$lib/library/line-actions';
  import { lineNotSent } from '$lib/hike/line-not-sent';
  import { trackOnMap } from '$lib/tracks/layer';
  import { NOTHING_IN_BOTH } from '$lib/sync/hike-line';
  import { canMovePart, samePart } from '$lib/tracks/part';
  import { wholeLine, type SavedTrack } from '$lib/tracks/store';
  import EditHike from './EditHike.svelte';
  import MovePart from './MovePart.svelte';

  let { hike, line, name, ondeleted }: {
    hike: Hike;
    /** The line it owns, if any. */
    line: SavedTrack | null;
    /** What the page calls it. */
    name: string;
    ondeleted: () => void;
  } = $props();

  let locked = $derived(isLocked(hike, $viewer));
  let standing = $derived(standingOf(hike));
  // Came from the account without its points: nothing that needs them until they arrive.
  let waiting = $derived(line?.needsFile === true);
  /** No point of its recording is between where it starts and where it ends: there is no line of it to use. */
  let nothing = $derived(line !== null && !waiting && line.segments.length === 0);
  /** It starts or ends inside its recording, so the file is not all of that. */
  let trimmed = $derived(!samePart(line?.part, null));
  let mapped = $derived(line !== null && trackOnMap(line));

  /** All of its recording, for the hiker to move its ends on: read again whenever the line is another. Where its times do not run on, no mark can be set. */
  let whole = $derived.by(() => {
    const all = line && !waiting ? wholeLine(line.id) : undefined;
    return all && canMovePart(all.segments) ? all : undefined;
  });
  let movable = $derived(!locked && standing !== 'going' && whole !== undefined);
  // Joined to its recording here and not answered for (library/join.ts), or the like: should the account not have it so, the
  // line is taken off it again, and a move with it. One held back for want of a part in both is put right by moving.
  let unsettled = $derived(hike.line !== null && hike.line.untaken === true && hike.line.fileId !== hike.id && hike.line.refused !== NOTHING_IN_BOTH);
  /** While its points download only its times say that it will be: disabled until they are here. */
  let offersMove = $derived(!unsettled && (movable || (!locked && standing !== 'going' && waiting && line!.startedAt !== null)));

  /** Its line is held back from a hike shared on another phone (HikeLine.held), and there is no button to move its ends by: that waits for the line. */
  let heldFirst = $derived(!locked && standing !== 'going' && hike.line?.held === 'shared' && !offersMove);

  let busy = $state(false);
  let problem = $state<string | null>(null);
  async function act(run: () => Promise<void>, failed: string): Promise<void> {
    if (busy) return;
    busy = true;
    problem = null;
    try {
      await run();
    } catch {
      problem = failed;
    } finally {
      busy = false;
    }
  }
  const NO_MAP = "Couldn't change the map. Try again.";
  const show = (t: SavedTrack) => act(() => showLine(t.id), NO_MAP);
  const follow = (t: SavedTrack, reverse: boolean) => act(() => followLine(t, name, reverse), NO_MAP);
  const save = (t: SavedTrack) => act(() => exportLine(t, name, 'hike'), "Couldn't export the hike. Try again.");

  /** The form open under the buttons: one at a time. */
  let form = $state<'edit' | 'part' | 'share' | null>(null);
  let editButton = $state<HTMLButtonElement>();
  let partButton = $state<HTMLButtonElement>();
  let shareButton = $state<HTMLButtonElement>();
  let signInNote = $state<HTMLParagraphElement>();
  function open(which: 'edit' | 'part' | 'share') {
    problem = null;
    form = which;
  }
  async function close() {
    const from = form;
    form = null;
    await tick();
    const opener = from === 'edit' ? editButton : from === 'part' ? partButton : shareButton;
    // The button it was opened by may be gone by now, or off; signed out, they all are.
    (opener && !opener.disabled ? opener : (editButton ?? signInNote))?.focus();
  }
  // Its line is gone, or it is signed out of: there is nothing to move, and the buttons come back.
  $effect(() => {
    if (form !== 'part' || movable) return;
    // Gone from the page by now, and the focus with it, unless that was elsewhere.
    if (document.activeElement === null || document.activeElement === document.body) void close();
    else form = null;
  });
</script>

<div class="actions">
  <!-- Here before it says anything, so that it is read out when it does. -->
  <p class="error" role="status">{locked ? '' : (lineNotSent(hike.line) ?? '')}</p>
  {#if nothing}<p class="note">Nothing of the recording is between this hike's start and end: move its start or end.</p>{/if}
  {#if line}
    {#if !mapped}<p class="note">This hike is outside the country Spoorsny maps, so the map can't show it. It can still be followed and exported.</p>{/if}
    {#if mapped}<button type="button" class="ks-btn ks-btn-wide" disabled={waiting || nothing} onclick={() => void show(line)}>Show on map</button>{/if}
    <div class="pair">
      <button type="button" class="ks-btn" disabled={waiting || nothing} onclick={() => void follow(line, false)}>Follow again</button>
      <button type="button" class="ks-btn" disabled={waiting || nothing} aria-label="Follow again in reverse" onclick={() => void follow(line, true)}>In reverse</button>
    </div>
    {#if waiting}<p class="note" role="status">Downloading…</p>{/if}
  {/if}
  <div class="quiet">
    {#if !locked && form === null}
      <button bind:this={editButton} type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={() => open('edit')}>Edit</button>
      {#if offersMove}<button bind:this={partButton} type="button" class="ks-btn ks-btn-small ks-btn-quiet" disabled={!movable} onclick={() => open('part')}>Move start or end</button>{/if}
      <!-- Under way, nobody else is shown it: ending it asks who will be. An account shares once its address is confirmed. -->
      {#if standing !== 'going' && $verified !== false}
        <button bind:this={shareButton} type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={() => open('share')}>{standing === 'private' || standing === 'unconfirmed' ? 'Share this hike' : 'Change who sees it'}</button>
      {/if}
    {/if}
    {#if line}<button type="button" class="ks-btn ks-btn-small ks-btn-quiet" aria-describedby="export-note" disabled={waiting || nothing} onclick={() => void save(line)}>Export GPX</button>{/if}
    <!-- One still going is discarded, not deleted: from the banner, which ends its recording too. -->
    {#if standing !== 'going'}<DeleteHike {hike} small quiet {ondeleted} />{/if}
  </div>
  <!-- Held back, its line may yet be taken off the hike, and a move with it: no button, and why. -->
  {#if heldFirst}<p class="note">Share its line, or make the hike just yours, before moving its start or end.</p>{/if}
  <!-- The file is the hiker's own, so its ends are in it: said where it is exported, since from there it may be sent on. -->
  {#if line && !nothing}<p class="note" id="export-note">The GPX file has {trimmed ? "this hike's part of the recording" : 'the whole line'}, where it starts and ends included{line.startedAt !== null ? ', and its times' : ''}{hike.hideEnds ? ', even though your hike hides the ends' : ''}.</p>{/if}
  {#if form === 'edit' && !locked}<EditHike {hike} onclose={() => void close()} />
  {:else if form === 'part' && movable && whole}<MovePart {hike} line={whole} onclose={() => void close()} />
  {:else if form === 'share' && !locked}<HikeSharing {hike} onclose={() => void close()} />{/if}
  {#if locked}<p class="note" bind:this={signInNote} tabindex="-1">Sign in to change hikes saved to your account.</p>{/if}
  {#if problem}<p class="error" role="alert">{problem}</p>{/if}
</div>

<style>
  .actions { display: grid; gap: 0.6rem; margin: 1.25rem 0; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; }
  .quiet { display: flex; flex-wrap: wrap; gap: 0.6rem; }
  .quiet:empty { display: none; }
  .note { margin: 0; font-size: var(--ks-text-sm); line-height: 1.4; color: var(--ks-page-muted); }
  .error { margin: 0; color: var(--ks-error); }
  /* With nothing to say it takes no room, and is still there to be heard when it has. */
  .error:empty { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
</style>
