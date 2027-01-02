<script lang="ts">
  /**
   * A hike's photos, or those of a place ticked by hand (a visit): a grid of thumbnails, adding more
   * (editable only), and the viewer. Photos wait on the device until they reach the account; each
   * says so while it waits.
   */
  import { onDestroy, onMount, tick } from 'svelte';
  import { base } from '$app/paths';
  import { NATIVE } from '$lib/native/flag';
  import type { Hike } from '$lib/data/types';
  import { viewer } from '$lib/journal/store';
  import type { SavedTrack } from '$lib/tracks/store';
  import { loadPhotos, photoBlob, photoLimit, photosOf, photosOfVisit, PhotoLimitError, type Photo, type PhotoParent } from '$lib/photos/store';
  import type { Visit } from '$lib/visits/store';
  import { addPhotos, type AddResult } from '$lib/photos/add';
  import { mayUploadPhotos, photosWifiOnly } from '$lib/photos/settings';
  import { photoOffer } from '$lib/premium/photo-limit';
  import { photosFull, spaceFull } from '$lib/premium/words';
  import PhotoViewer from './PhotoViewer.svelte';

  let { hike = null, visit = null, track, editable, openId = null }: {
    /** The hike the photos are on; or */
    hike?: Hike | null;
    /** the by-hand visit they are on. One of the two. */
    visit?: Visit | null;
    track: SavedTrack | null;
    editable: boolean;
    /** Opens the viewer on this photo, once it's there (a link from the map). */
    openId?: string | null;
  } = $props();

  let parent = $derived<PhotoParent>(visit ? { visitId: visit.id } : { hikeId: hike!.id });
  let key = $derived(visit ? visit.id : hike!.id);
  let list = $derived(visit ? photosOfVisit(visit.id) : photosOf(hike!.id));
  let viewing = $state<string | null>(null);
  let adding = $state<{ done: number; total: number } | null>(null);
  let result = $state<AddResult | null>(null);
  let wifiHeld = $state(false);

  let waiting = $derived($list.filter((p) => p.pending && !p.uploaded && !p.held));
  let left = $derived(Math.max(0, $photoLimit - $list.length));
  let full = $derived($list.length >= $photoLimit);
  /** When it is full: how many are on it, without those that wait for room there. */
  let there = $derived(Math.max($photoLimit, $list.filter((p) => !p.held || p.held === 'ACCOUNT').length));
  let allowed = $derived($photoOffer?.premium.photosPerHike ?? 0);
  let morePhotos = $derived(full && allowed > there ? photosFull(there, allowed, visit !== null) : null);
  let moreSpace = $derived($photoOffer && $list.some((p) => p.held === 'ACCOUNT')
    ? spaceFull($photoOffer.now.photoBytes, $photoOffer.premium.photoBytes) : null);

  onMount(() => {
    void loadPhotos().catch(() => {});
  });

  // Whether Wi-Fi only is holding photos back now: asked again when the setting changes.
  $effect(() => {
    void $photosWifiOnly;
    void waiting.length;
    let gone = false;
    void mayUploadPhotos().then((may) => { if (!gone) wifiHeld = !may; }).catch(() => {});
    return () => { gone = true; };
  });

  // A link to one photo opens it once it has loaded.
  let opened = false;
  $effect(() => {
    if (!opened && openId && $list.some((p) => p.id === openId)) {
      opened = true;
      viewing = openId;
    }
  });

  // Thumbnails as object URLs, made once per photo and let go when it leaves the page.
  let urls = $state<Record<string, string>>({});
  const made = new Map<string, string>();
  const asking = new Set<string>();
  $effect(() => {
    const present = new Set($list.filter((p) => p.hasThumb).map((p) => p.id));
    for (const [id, u] of [...made]) {
      if (!present.has(id)) {
        URL.revokeObjectURL(u);
        made.delete(id);
        delete urls[id];
      }
    }
    for (const id of present) {
      if (made.has(id) || asking.has(id)) continue;
      asking.add(id);
      void photoBlob(id, 'thumb').then((b) => {
        asking.delete(id);
        if (!b || gone) return;
        const u = URL.createObjectURL(b);
        made.set(id, u);
        urls[id] = u;
      }).catch(() => asking.delete(id));
    }
  });
  let gone = false;
  onDestroy(() => {
    gone = true;
    for (const u of made.values()) URL.revokeObjectURL(u);
  });

  function status(p: Photo): string | null {
    if (p.syncError) return `Couldn't sync: ${p.syncError}`;
    if (p.held) return 'Waiting for room';
    if (p.pending && !p.uploaded) return wifiHeld ? 'Waiting for Wi-Fi' : 'Waiting to upload';
    return null;
  }

  async function onFiles(e: Event & { currentTarget: HTMLInputElement }): Promise<void> {
    const input = e.currentTarget;
    const files = [...(input.files ?? [])];
    input.value = '';
    if (!files.length || adding) return;
    result = null;
    adding = { done: 0, total: files.length };
    try {
      result = await addPhotos(parent, files, visit ? null : track, (p) => (adding = p), undefined, hike?.line?.part ?? null);
    } finally {
      adding = null;
    }
  }

  let grid = $state<HTMLElement | null>(null);
  async function closeViewer(): Promise<void> {
    const id = viewing;
    viewing = null;
    await tick();
    grid?.querySelector<HTMLButtonElement>(`[data-photo="${id}"]`)?.focus();
  }

  const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);
</script>

{#snippet more(text: string)}
  <p class="note">{text} <a href="{base}/premium">See Premium</a></p>
{/snippet}

{#if editable || $list.length}
  <section class="photos" aria-labelledby="photos-{key}">
    <div class="top">
      <h2 id="photos-{key}">Photos</h2>
      {#if editable && !full}
        <label class="import" class:busy={adding !== null}>
          <input type="file" accept="image/*" multiple aria-label="Add photos" onchange={onFiles} disabled={adding !== null} />
          <span class="ks-btn ks-btn-small">Add photos</span>
        </label>
      {/if}
    </div>
    {#if adding}<p class="note" role="status">Preparing {Math.min(adding.done + 1, adding.total)} of {adding.total}…</p>{/if}
    {#if result && result.failed.length}
      <div class="failed" role="alert">
        <p>{plural(result.failed.length, 'photo', 'photos')} couldn't be added.</p>
        <ul>
          {#each result.failed as f, i (i)}<li>{f.name}: {f.reason}</li>{/each}
        </ul>
      </div>
    {/if}
    {#if $list.length === 0}
      <p class="note">{visit ? 'Add photos of the place.' : "Add photos from your hike. They're pinned on your line where you took them."}</p>
    {:else}
      <ul class="grid" bind:this={grid}>
        {#each $list as p, i (p.id)}
          {@const line = status(p)}
          <li>
            <button type="button" class="thumb" data-photo={p.id} onclick={() => (viewing = p.id)}
              aria-label={p.description || `Photo ${i + 1} of ${$list.length}`}>
              {#if urls[p.id]}<img src={urls[p.id]} alt="" />{/if}
            </button>
            {#if line}<span class="status" class:err={!!p.syncError}>{line}</span>{/if}
          </li>
        {/each}
      </ul>
    {/if}
    {#if editable && $list.length}
      {#if morePhotos}{@render more(morePhotos)}
      {:else}<p class="note">{full ? new PhotoLimitError($photoLimit, visit !== null).message : `${left} more can be added.`}</p>{/if}
      {#if moreSpace}{@render more(moreSpace)}{/if}
    {/if}
    <!-- Signed out, nothing uploads: the photos wait for an account, not for this page. -->
    {#if !NATIVE && $viewer !== null && waiting.length}
      <p class="note" role="status">Still uploading {plural(waiting.length, 'photo', 'photos')}. Keep this page open.</p>
    {/if}
  </section>
{/if}

{#if viewing}
  <PhotoViewer photos={$list} startId={viewing} {editable} onclose={() => void closeViewer()} />
{/if}

<style>
  .photos { margin: 1rem 0; }
  .top { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
  h2 { font-size: var(--ks-text-lg); margin: 0.25rem 0; }
  .grid {
    list-style: none; margin: 0.5rem 0; padding: 0;
    display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.35rem;
  }
  @media (min-width: 640px) { .grid { grid-template-columns: repeat(5, 1fr); } }
  .grid li { display: grid; gap: 0.15rem; min-width: 0; }
  .thumb {
    aspect-ratio: 1; width: 100%; padding: 0; border: 0; overflow: hidden; cursor: pointer;
    background: var(--ks-page-raised); border-radius: var(--ks-radius-row);
  }
  .thumb:focus-visible { outline: 2px solid var(--ks-focus); outline-offset: 2px; }
  .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .status { font-size: var(--ks-text-xs); color: var(--ks-page-muted); line-height: 1.25; }
  .status.err { color: var(--ks-error); }
  .note { margin: 0.5rem 0; font-size: var(--ks-text-sm); line-height: 1.4; color: var(--ks-page-muted); }
  .note a { color: inherit; text-underline-offset: 2px; }
  .failed { margin: 0.5rem 0; color: var(--ks-error); font-size: var(--ks-text-sm); }
  .failed p { margin: 0; }
  .failed ul { margin: 0.25rem 0 0; padding-left: 1.1rem; }
  .import { display: inline-block; position: relative; flex: none; }
  .import input { position: absolute; inset: 0; opacity: 0; width: 100%; height: 100%; cursor: pointer; }
  .import:focus-within span { outline: 2px solid var(--ks-focus); outline-offset: 2px; }
  .import.busy span { opacity: 0.55; }
</style>
