<script lang="ts">
  /**
   * The photos of a hike someone shared: a grid of thumbnails from their links, and the viewer. Read-only,
   * and held in memory only. A photo the reader reports leaves the grid at once.
   */
  import { tick } from 'svelte';
  import { fullPhotoUrl, type SharedPhoto } from '$lib/friends/hikes';
  import PhotoViewer from './PhotoViewer.svelte';
  import ReportDialog from './ReportDialog.svelte';

  let { photos, reportable, open = $bindable(null), onreported = undefined }: {
    photos: SharedPhoto[];
    /** Whether the reader may report a photo: not their own. */
    reportable: boolean;
    /** The photo the viewer is open on, or null. Set it to open one (a dot tapped on the map). */
    open?: string | null;
    /** Told once a photo's report has gone through. */
    onreported?: (id: string) => void;
  } = $props();

  let gone = $state<string[]>([]);
  let list = $derived(photos.filter((p) => !gone.includes(p.id)));
  let viewing = $derived(open !== null && list.some((p) => p.id === open) ? open : null);

  let grid = $state<HTMLElement | null>(null);
  async function closeViewer(): Promise<void> {
    const id = open;
    open = null;
    await tick();
    grid?.querySelector<HTMLButtonElement>(`[data-photo="${id}"]`)?.focus();
  }

  let reporting = $state<string | null>(null);
  let reported = false;
  function sent(): void {
    const id = reporting;
    if (!id) return;
    reported = true;
    // The viewer moves to the photo that takes its place, or closes with the last one.
    const at = list.findIndex((p) => p.id === id);
    const rest = list.filter((p) => p.id !== id);
    gone = [...gone, id];
    if (open === id) open = rest.length ? rest[Math.min(at, rest.length - 1)].id : null;
    onreported?.(id);
  }
  async function closeReport(): Promise<void> {
    reporting = null;
    if (!reported) return;
    reported = false;
    await tick();
    // The photo is gone, and its button with it: focus goes to what is left.
    (document.querySelector<HTMLElement>('.viewer .close') ?? grid?.querySelector<HTMLElement>('button'))?.focus();
  }
</script>

{#if list.length}
  <section class="photos" aria-labelledby="shared-photos-title">
    <h2 id="shared-photos-title">Photos</h2>
    <ul class="grid" bind:this={grid}>
      {#each list as p, i (p.id)}
        <li>
          <button type="button" class="thumb" data-photo={p.id} onclick={() => (open = p.id)}
            aria-label={p.description || `Photo ${i + 1} of ${list.length}`}>
            <img src={p.thumbUrl} alt="" loading="lazy" />
          </button>
        </li>
      {/each}
    </ul>
  </section>
{/if}

{#if viewing}
  <PhotoViewer photos={list} startId={viewing} editable={false} onclose={() => void closeViewer()}
    remote={{ full: fullPhotoUrl, report: reportable ? (id) => (reporting = id) : undefined }} />
{/if}

{#if reporting}
  <ReportDialog target={{ type: 'PHOTO', id: reporting, label: 'this photo' }} onclose={() => void closeReport()} onsent={sent} />
{/if}

<style>
  .photos { margin: 1rem 0; }
  h2 { font-size: var(--ks-text-lg); margin: 0.25rem 0; }
  .grid {
    list-style: none; margin: 0.5rem 0; padding: 0;
    display: grid; grid-template-columns: repeat(3, 1fr); gap: 0.35rem;
  }
  @media (min-width: 640px) { .grid { grid-template-columns: repeat(5, 1fr); } }
  .grid li { display: grid; min-width: 0; }
  .thumb {
    aspect-ratio: 1; width: 100%; padding: 0; border: 0; overflow: hidden; cursor: pointer;
    background: var(--ks-page-raised); border-radius: var(--ks-radius-row);
  }
  .thumb:focus-visible { outline: 2px solid var(--ks-focus); outline-offset: 2px; }
  .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
</style>
