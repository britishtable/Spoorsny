<script lang="ts">
  /**
   * A post's pictures, edge to edge: one, or a strip that swipes sideways with a dot for each. A tap opens
   * the hike. The list's small files show at first; the first one's full file is asked for once the post
   * is in view, the others' once the strip is first moved, and each takes its small one's place only when it
   * has loaded. The picture of the hike's map is one of them, last or first; it has no small file, so its
   * place is plain until it has loaded, and it is left out if it does not.
   */
  import { untrack } from 'svelte';
  import { fullPhotoUrl, type MapPicture, type SharedPhoto } from '$lib/friends/hikes';

  let { photos, more = 0, map = null, mapFirst = false, onopen }: {
    photos: SharedPhoto[];
    /** How many photos the hike has besides these: said on the last photo, wherever the map is. */
    more?: number;
    map?: MapPicture | null;
    mapFirst?: boolean;
    /** A picture was tapped, or clicked without being dragged. */
    onopen: (e: MouseEvent) => void;
  } = $props();

  /** The file a link leads to, whichever link it is: a list loaded again signs a new one for the same picture. */
  const fileOf = (link: string) => link.split('?')[0];
  /** The map picture's link asked for, and what came of it. */
  let mapFile = $state<{ url: string; is: 'coming' | 'here' | 'gone' } | null>(null);
  let sameMap = $derived(map && mapFile && fileOf(mapFile.url) === fileOf(map.url) ? mapFile : null);
  let mapShown = $derived(!!map && !(sameMap?.is === 'gone' && sameMap.url === map.url));
  let mapSrc = $derived(sameMap && sameMap.is !== 'gone' ? sameMap.url : undefined);
  function askMap() {
    if (map && !mapSrc) mapFile = { url: map.url, is: 'coming' };
  }
  const mapIs = (is: 'here' | 'gone') => { if (mapFile) mapFile = { ...mapFile, is }; };

  type Picture = { id: string; photo: SharedPhoto | null };
  let pictures = $derived.by<Picture[]>(() => {
    const list: Picture[] = photos.map((photo) => ({ id: photo.id, photo }));
    if (mapShown) list[mapFirst ? 'unshift' : 'push']({ id: 'map', photo: null });
    return list;
  });

  let strip = $state<HTMLElement>();
  let full = $state<Record<string, string>>({});
  const asked = new Set<string>();
  /** A failure leaves the small file, to be tried again the next time the post comes into view. */
  async function askFull(id: string) {
    if (asked.has(id)) return;
    asked.add(id);
    try {
      const url = await fullPhotoUrl(id);
      if (!url) return; // not the reader's to see: asking again would change nothing
      await new Promise<void>((loaded, failed) => {
        const file = new Image();
        file.onload = () => loaded();
        file.onerror = failed;
        file.src = url;
      });
      full[id] = url;
    } catch {
      asked.delete(id);
    }
  }
  /** Most posts are only scrolled past: the pictures after the first wait until someone moves to them. */
  let swiped = false;
  const askInView = () => pictures.slice(0, swiped ? undefined : 1).forEach((p) => (p.photo ? void askFull(p.id) : askMap()));
  $effect(() => {
    void pictures; // the list loaded again: watched afresh, so what failed is asked for again if it is in view
    if (!strip || typeof IntersectionObserver === 'undefined') return;
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) untrack(askInView);
    });
    seen.observe(strip);
    return () => seen.disconnect();
  });

  let at = $state(0);
  function onscroll() {
    if (!strip) return;
    at = Math.round(strip.scrollLeft / (strip.clientWidth || 1));
    if (swiped) return;
    swiped = true;
    askInView();
  }
  function show(i: number) {
    if (!strip) return;
    at = Math.max(0, Math.min(pictures.length - 1, i));
    strip.scrollLeft = at * strip.clientWidth;
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return; // the browser's own: Alt and Left goes back
    const by = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!by || pictures.length < 2) return;
    e.preventDefault();
    show(at + by);
  }

  // A finger moves the strip by itself, and the browser then sends no click. A mouse does neither.
  const DRAG_PX = 5;
  let from: { x: number; left: number; at: number } | null = null;
  let dragged = $state(false);
  let moved = false;
  function onpointerdown(e: PointerEvent) {
    moved = false;
    from = e.pointerType === 'mouse' && e.button === 0 && strip ? { x: e.clientX, left: strip.scrollLeft, at } : null;
  }
  function onpointermove(e: PointerEvent) {
    if (e.buttons === 0) from = null; // let go outside the strip
    if (!from || !strip) return;
    const by = from.x - e.clientX;
    if (!moved && Math.abs(by) <= DRAG_PX) return;
    if (!moved) strip.setPointerCapture?.(e.pointerId);
    moved = dragged = true;
    // At once, not with the next drawing: while it snaps, the strip can only be on a picture.
    strip.style.scrollSnapType = 'none';
    strip.scrollLeft = from.left + by;
  }
  function onpointerup(e: PointerEvent) {
    if (from && moved && strip) {
      const by = from.x - e.clientX;
      show(from.at + (Math.abs(by) > strip.clientWidth / 6 ? Math.sign(by) : 0));
      strip.style.scrollSnapType = '';
    }
    from = null;
    dragged = false;
  }
  function onclick(e: MouseEvent) {
    if (!moved) onopen(e);
    moved = false;
  }
</script>

{#if pictures.length}
<div class="pictures">
  <div class="frame">
    <!-- The hike's name below is the link a keyboard or a screen reader opens it by. -->
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
    <div class="strip" class:dragged role="group" aria-label={!mapShown ? 'Photos' : photos.length ? 'Photos and map' : 'Map'} tabindex={pictures.length > 1 ? 0 : undefined} bind:this={strip}
      {onscroll} {onkeydown} {onclick} {onpointerdown} {onpointermove} {onpointerup} onpointercancel={onpointerup}>
      {#each pictures as { id, photo } (id)}
        <div class="picture">
          {#if photo}
            <img src={full[id] ?? photo.thumbUrl} alt={photo.description || 'Photo'} loading="lazy" draggable="false" onerror={() => delete full[id]} />
            {#if more > 0 && id === photos[photos.length - 1].id}<span class="more">+{more}</span>{/if}
          {:else}
            <img class:waiting={sameMap?.is !== 'here'} src={mapSrc} alt="Map of the hike" draggable="false" onload={() => mapIs('here')} onerror={() => mapIs('gone')} />
          {/if}
        </div>
      {/each}
    </div>
  </div>
  {#if pictures.length > 1}
    <div class="dots" aria-hidden="true">{#each pictures as p, i (p.id)}<span class:on={i === Math.min(at, pictures.length - 1)}></span>{/each}</div>
  {/if}
</div>
{/if}

<style>
  /* Out of the page's side padding, to the edges of its column. */
  .pictures { margin: 0 calc(-1 * var(--ks-page-side)); min-width: 0; }
  .strip {
    display: flex; overflow-x: auto; overscroll-behavior-x: contain; scroll-snap-type: x mandatory;
    scrollbar-width: none; cursor: pointer;
  }
  .strip::-webkit-scrollbar { display: none; }
  .strip.dragged { cursor: grabbing; }
  /* Over the picture, which would hide the strip's own ring, and inside it: outside, the edges of the screen
     would cut it off. White within, so it shows on a green slope too. */
  .frame { position: relative; z-index: 1; }
  .strip:focus-visible { outline: none; }
  .frame:has(:focus-visible)::after { content: ''; position: absolute; inset: 0; pointer-events: none; border: 3px solid var(--ks-focus); box-shadow: inset 0 0 0 2px #fff; }
  .picture { position: relative; flex: 0 0 100%; aspect-ratio: 4 / 3; scroll-snap-align: start; scroll-snap-stop: always; background: var(--ks-page-raised); }
  img { width: 100%; height: 100%; display: block; object-fit: cover; user-select: none; }
  .waiting { opacity: 0; }
  .more {
    position: absolute; right: 0.75rem; bottom: 0.75rem; padding: 0.2rem 0.65rem; border-radius: 999px;
    background: var(--ks-ink); color: #fff; font-weight: 600; font-size: var(--ks-text-sm);
  }
  /* Under the post's link, which a tap here opens. */
  .dots { display: flex; justify-content: center; gap: 0.4rem; margin-top: 0.6rem; }
  .dots span { width: 6px; height: 6px; border-radius: 50%; background: var(--ks-page-outline); }
  .dots .on { background: var(--ks-accent-text); transform: scale(1.35); }
</style>
