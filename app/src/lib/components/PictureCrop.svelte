<script lang="ts">
  /**
   * Choosing which part of a photo is the profile picture. The photo is moved and zoomed under a still frame, whose
   * circle is how the picture is shown: by dragging and pinching, with a mouse's wheel, with the slider, or with the
   * arrow, plus and minus keys. Nothing is sent from here: it only says which square was chosen.
   */
  import { onMount, untrack } from 'svelte';
  import { clampSquare, dragSquare, middleSquare, mostZoom, zoomOf, zoomSquare } from '$lib/photos/crop';
  import type { PhotoCopy, Square } from '$lib/photos/prepare';

  let { photo, from = undefined, busy = false, onuse, oncancel }: {
    photo: PhotoCopy;
    /** The square chosen before, when the same photo is adjusted. */
    from?: Square;
    /** While the chosen part is being sent. */
    busy?: boolean;
    onuse: (square: Square) => void;
    oncancel: () => void;
  } = $props();

  let square = $state.raw<Square>(untrack(() => (from ? clampSquare(from, photo) : middleSquare(photo))));
  let url = $state<string | null>(null);
  let frame = $state<HTMLElement>();
  onMount(() => {
    url = URL.createObjectURL(photo.blob);
    frame?.focus({ preventScroll: true });
    frame?.scrollIntoView?.({ block: 'nearest' });
    return () => { if (url) URL.revokeObjectURL(url); };
  });

  // One finger (or the mouse) drags; two pinch, and drag by the point between them.
  const fingers = new Map<number, { x: number; y: number }>();
  const middle = () => {
    const all = [...fingers.values()].slice(0, 2);
    const x = all.reduce((n, p) => n + p.x, 0) / all.length;
    const y = all.reduce((n, p) => n + p.y, 0) / all.length;
    return { x, y, apart: all.length === 2 ? Math.hypot(all[0].x - all[1].x, all[0].y - all[1].y) : 0 };
  };
  let grabbed = $state(false);
  function down(e: PointerEvent) {
    if (busy || (e.pointerType === 'mouse' && e.button !== 0)) return;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    grabbed = true;
  }
  function move(e: PointerEvent) {
    if (busy || !frame || !fingers.has(e.pointerId)) return;
    const box = frame.getBoundingClientRect();
    if (!box.width) return;
    const before = middle();
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const after = middle();
    let next = dragSquare(square, photo, (after.x - before.x) / box.width, (after.y - before.y) / box.height);
    if (before.apart > 0 && after.apart > 0) {
      next = zoomSquare(next, photo, after.apart / before.apart, (after.x - box.left) / box.width, (after.y - box.top) / box.height);
    }
    square = next;
  }
  function up(e: PointerEvent) {
    fingers.delete(e.pointerId);
    grabbed = fingers.size > 0;
  }

  function wheel(e: WheelEvent) {
    e.preventDefault(); // the page stays where it is while the photo is zoomed
    if (busy || !frame) return;
    const box = frame.getBoundingClientRect();
    // A wheel that counts in lines moves about 16 pixels a line.
    const by = Math.exp(-(e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY) / 400);
    square = zoomSquare(square, photo, by, (e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height);
  }

  const STEP = 0.05;
  const KEYS: Record<string, () => Square> = {
    ArrowLeft: () => dragSquare(square, photo, -STEP, 0),
    ArrowRight: () => dragSquare(square, photo, STEP, 0),
    ArrowUp: () => dragSquare(square, photo, 0, -STEP),
    ArrowDown: () => dragSquare(square, photo, 0, STEP),
    '+': () => zoomSquare(square, photo, 1.1),
    '=': () => zoomSquare(square, photo, 1.1),
    '-': () => zoomSquare(square, photo, 1 / 1.1)
  };
  function key(e: KeyboardEvent) {
    const to = e.ctrlKey || e.metaKey || e.altKey ? undefined : KEYS[e.key];
    if (!to || busy) return;
    e.preventDefault();
    square = to();
  }

  // The slider moves evenly: each step zooms by the same share.
  let most = $derived(mostZoom(photo));
  let slid = $derived(most > 1 ? Math.round((Math.log(zoomOf(square, photo)) / Math.log(most)) * 100) : 0);
  function slide(e: Event) {
    const want = most ** (Number((e.currentTarget as HTMLInputElement).value) / 100);
    square = zoomSquare(square, photo, want / zoomOf(square, photo));
  }
</script>

<div class="crop" role="group" aria-label="Choose the part to show">
  <p class="how">Move the photo so that what you want is in the circle. Pinch, scroll or use the slider to zoom.</p>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div class="frame" class:grabbed role="application" tabindex="0" bind:this={frame}
    aria-label="Your photo. Arrow keys move it, plus and minus zoom."
    onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onwheel={wheel} onkeydown={key}>
    {#if url}
      <img src={url} alt="" draggable="false" style:width="{(photo.width / square.side) * 100}%"
        style:transform="translate({(-square.x / photo.width) * 100}%, {(-square.y / photo.height) * 100}%)" />
    {/if}
    <span class="ring" aria-hidden="true"></span>
  </div>
  {#if most > 1}
    <label class="zoom"><span>Zoom</span>
      <input type="range" min="0" max="100" step="1" value={slid} disabled={busy} oninput={slide} /></label>
  {/if}
  <div class="pair">
    <button type="button" class="ks-btn ks-btn-quiet" disabled={busy} onclick={oncancel}>Cancel</button>
    <button type="button" class="ks-btn ks-btn-primary" disabled={busy} onclick={() => onuse(square)}>Use this part</button>
  </div>
</div>

<style>
  .crop { display: grid; gap: 0.75rem; justify-items: center; }
  .how { margin: 0; justify-self: start; font-size: var(--ks-text-sm); line-height: 1.4; color: var(--ks-page-muted); }
  .frame {
    position: relative; width: 100%; max-width: 18rem; aspect-ratio: 1; overflow: hidden; border-radius: var(--ks-radius-row);
    background: var(--ks-page-tonal); cursor: grab; touch-action: none; user-select: none; -webkit-user-select: none;
  }
  .frame.grabbed { cursor: grabbing; }
  .frame:focus-visible { outline: 3px solid var(--ks-focus); outline-offset: 2px; }
  img { position: absolute; top: 0; left: 0; max-width: none; height: auto; transform-origin: 0 0; pointer-events: none; }
  /* Outside the circle the photo is dimmed: that part goes with the picture, but is not shown. */
  .ring { position: absolute; inset: 0; border-radius: 50%; box-shadow: 0 0 0 100vmax color-mix(in srgb, var(--ks-ink) 60%, transparent), inset 0 0 0 2px var(--ks-surface); pointer-events: none; }
  .zoom { width: 100%; max-width: 18rem; display: flex; align-items: center; gap: 0.75rem; font-size: var(--ks-text-sm); font-weight: 600; }
  .zoom input { flex: 1; min-width: 0; height: 44px; margin: 0; accent-color: var(--ks-accent-fill); }
  .pair { width: 100%; display: flex; gap: 0.6rem; justify-content: flex-end; }
</style>
