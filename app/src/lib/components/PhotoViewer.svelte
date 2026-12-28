<script lang="ts">
  /**
   * One photo, full screen: its description, where it's pinned, and (editable) changing or deleting
   * it. The full photo comes from the device, or is downloaded and kept; the thumbnail shows until then.
   *
   * With `remote` the photos are someone else's: read-only, shown from links, and nothing of them is
   * read from or written to this device's photo store.
   */
  import { onDestroy, onMount, untrack } from 'svelte';
  import { get } from 'svelte/store';
  import { api, session } from '$lib/account/session';
  import { deletePhoto, photoBlob, PHOTO_DESCRIPTION_MAX, updatePhoto, type Photo } from '$lib/photos/store';
  import { fullPhoto } from '$lib/photos/sync';
  import { Offline } from '$lib/sync/errors';

  /** A photo of someone else's hike: a link to its thumbnail, and where on the line it is, if that is shown. */
  interface RemotePhoto { id: string; description: string; pin: [number, number] | null; thumbUrl: string }

  let { photos, startId, editable, onclose, remote = undefined }: {
    photos: Photo[] | RemotePhoto[];
    startId: string;
    editable: boolean;
    onclose: () => void;
    /** Someone else's photos: `full` gives a link to a photo's full file (null when it may not be seen), `report` is told which photo to report. */
    remote?: { full(id: string): Promise<string | null>; report?: (id: string) => void };
  } = $props();

  // Someone else's photos are never changed, whatever `editable` says.
  let canEdit = $derived(editable && !remote);
  /** The photo as this device's own: only read when there is no `remote`. */
  const own = (p: Photo | RemotePhoto) => p as Photo;

  // Where it opens; it moves on its own from there.
  let currentId = $state(untrack(() => startId));
  let index = $derived(Math.max(0, photos.findIndex((p) => p.id === currentId)));
  let photo = $derived(photos[index] as Photo | RemotePhoto | undefined);
  let draft = $state('');
  let confirming = $state(false);
  let problem = $state<string | null>(null);
  let needsSignal = $state(false);
  let src = $state<string | null>(null);
  let dialog = $state<HTMLElement | null>(null);

  // The description being typed belongs to the photo shown.
  let draftFor = '';
  $effect(() => {
    const p = photo;
    if (p && p.id !== draftFor) {
      draftFor = p.id;
      draft = p.description;
      confirming = false;
      problem = null;
    }
  });

  // The thumbnail at once, then the full photo when it's here.
  let shown: string | null = null;
  const show = (u: string | null) => {
    // Only what this page made is let go: a link to someone else's photo is not an object URL.
    if (shown && !remote) URL.revokeObjectURL(shown);
    shown = u;
    src = u;
  };
  /** Links to full files already asked for, by photo: each is asked for once. */
  const fullLinks = new Map<string, Promise<string | null>>();
  let loadingFor = '';
  $effect(() => {
    const p = photo;
    if (!p || p.id === loadingFor) return;
    loadingFor = p.id;
    needsSignal = false;
    show(null);
    const id = p.id;
    if (remote) {
      const from = remote;
      show((p as RemotePhoto).thumbUrl);
      let link = fullLinks.get(id);
      if (!link) {
        link = from.full(id);
        fullLinks.set(id, link);
      }
      link.then((u) => { if (u && loadingFor === id) show(u); })
        .catch(() => {
          // Not kept: the next look at this photo asks again.
          fullLinks.delete(id);
          if (loadingFor === id) needsSignal = true;
        });
      return;
    }
    const mine = own(p);
    void (async () => {
      const p = mine;
      const thumb = p.hasThumb ? await photoBlob(id, 'thumb') : undefined;
      if (thumb && loadingFor === id) show(URL.createObjectURL(thumb));
      try {
        let full = p.hasFull ? await photoBlob(id, 'full') : undefined;
        if (!full) {
          const client = api();
          const me = get(session)?.id ?? null;
          if (!client || !me) throw new Offline();
          full = await fullPhoto(client, me, id);
        }
        if (full && loadingFor === id) show(URL.createObjectURL(full));
      } catch (e) {
        if (e instanceof Offline && loadingFor === id) needsSignal = true;
      }
    })();
  });
  onDestroy(() => show(null));

  onMount(() => {
    dialog?.querySelector<HTMLElement>('.close')?.focus();
  });

  const go = (step: number) => {
    const n = photos.length;
    if (n === 0) return;
    currentId = photos[(index + step + n) % n].id;
  };

  function onkeydown(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      onclose();
    } else if (e.key === 'ArrowRight' && !(e.target instanceof HTMLTextAreaElement)) {
      go(1);
    } else if (e.key === 'ArrowLeft' && !(e.target instanceof HTMLTextAreaElement)) {
      go(-1);
    } else if (e.key === 'Tab' && dialog) {
      // Focus stays inside the dialog.
      const items = [...dialog.querySelectorAll<HTMLElement>('button, textarea, [tabindex]:not([tabindex="-1"])')]
        .filter((el) => !el.hasAttribute('disabled'));
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  async function save(text: string): Promise<void> {
    if (!photo || !canEdit) return;
    problem = null;
    draft = text;
    try {
      await updatePhoto(photo.id, { description: text });
    } catch (e) {
      problem = e instanceof Error && e.name === 'LockedPhotoError' ? e.message : "Couldn't save that on this device.";
    }
  }

  async function removePin(): Promise<void> {
    if (!photo || !canEdit) return;
    try {
      await updatePhoto(photo.id, { pin: null });
    } catch {
      problem = "Couldn't save that on this device.";
    }
  }

  async function remove(): Promise<void> {
    if (!photo || !canEdit) return;
    const id = photo.id;
    const rest = photos.filter((p) => p.id !== id);
    try {
      await deletePhoto(id);
      confirming = false;
      if (rest.length === 0) onclose();
      else currentId = rest[Math.min(index, rest.length - 1)].id;
    } catch {
      problem = "Couldn't delete that on this device.";
    }
  }

  const km = (m: number) => `${(m / 1000).toFixed(1)} km`;
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="viewer" role="dialog" aria-modal="true" aria-label="Photo" tabindex="-1" bind:this={dialog} {onkeydown}>
  <div class="bar">
    <span class="count">Photo {index + 1} of {photos.length}</span>
    <button type="button" class="ks-btn ks-btn-small ks-btn-quiet close" onclick={onclose}>Close</button>
  </div>
  <div class="stage">
    {#if src}<img {src} alt={photo?.description || ''} />{/if}
    {#if needsSignal}<p class="signal">This photo needs signal to open.</p>{/if}
  </div>
  {#if photos.length > 1}
    <div class="nav">
      <button type="button" class="ks-btn ks-btn-small" onclick={() => go(-1)}>Previous photo</button>
      <button type="button" class="ks-btn ks-btn-small" onclick={() => go(1)}>Next photo</button>
    </div>
  {/if}
  {#if photo}
    <div class="about">
      {#if canEdit}
        <label class="field"><span>Description</span>
          <textarea class="ks-input" rows="3" maxlength={PHOTO_DESCRIPTION_MAX} placeholder="Say something about this photo"
            bind:value={draft} onchange={(e) => void save(e.currentTarget.value)}></textarea>
        </label>
        {#if draft.length >= 450}<p class="counter">{draft.length} of {PHOTO_DESCRIPTION_MAX}</p>{/if}
      {:else if photo.description}
        <p class="description">{photo.description}</p>
      {/if}
      {#if remote}
        <!-- No distance along the line: it would give away how much of the start is hidden. -->
        {#if photo.pin}<p class="pin">Pinned on the line</p>{/if}
        {#if remote.report}
          <button type="button" class="ks-btn ks-btn-small ks-btn-quiet report" onclick={() => photo && remote?.report?.(photo.id)}>Report photo</button>
        {/if}
      {:else if !own(photo).visitId}
        <!-- A photo on a place ticked by hand belongs to the place: it has no pin on a line. -->
        {@const pin = own(photo).pin}
        <p class="pin">
          {pin ? `Pinned on your line at ${km(pin.alongM)}` : 'Not pinned'}
          {#if canEdit && pin}
            <button type="button" class="ks-btn ks-btn-small ks-btn-quiet" onclick={() => void removePin()}>Remove pin</button>
          {/if}
        </p>
      {/if}
      {#if canEdit}
        {#if confirming}
          <div class="ks-ask-box confirm" role="alertdialog" aria-labelledby="photo-del-q">
            <p id="photo-del-q">Delete this photo? It's removed from {own(photo).visitId ? 'this place' : 'your hike'} and your account.</p>
            <div class="pair">
              <button type="button" class="ks-btn ks-btn-quiet" onclick={() => (confirming = false)}>Cancel</button>
              <button type="button" class="ks-btn ks-btn-danger sure" onclick={() => void remove()}>Delete</button>
            </div>
          </div>
        {:else}
          <button type="button" class="ks-btn ks-btn-quiet ks-btn-danger" onclick={() => (confirming = true)}>Delete photo</button>
        {/if}
      {/if}
      {#if problem}<p class="error" role="alert">{problem}</p>{/if}
    </div>
  {/if}
</div>

<style>
  .viewer {
    position: fixed; inset: 0; z-index: 50; overflow-y: auto;
    display: flex; flex-direction: column; gap: 0.6rem; padding: 0.75rem;
    background: var(--ks-page); color: var(--ks-page-ink);
  }
  .bar { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
  .count { font-weight: 600; }
  .stage {
    flex: 1 1 auto; min-height: 40vh; display: grid; place-items: center;
    background: var(--ks-page-raised); border-radius: var(--ks-radius-card); overflow: hidden;
  }
  .stage img { max-width: 100%; max-height: 70vh; object-fit: contain; display: block; }
  .signal { margin: 1rem; color: var(--ks-page-muted); text-align: center; }
  .nav { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; }
  .about { display: grid; gap: 0.5rem; max-width: 40rem; width: 100%; margin: 0 auto; }
  .field { display: grid; gap: 0.3rem; font-weight: 600; }
  .field textarea { resize: vertical; line-height: 1.4; padding-top: 0.6rem; }
  .counter, .pin { margin: 0; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
  .pin { display: flex; align-items: center; gap: 0.6rem; flex-wrap: wrap; }
  .description { margin: 0; line-height: 1.45; white-space: pre-wrap; }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 0.6rem; }
  .confirm p { margin: 0 0 0.6rem; line-height: 1.4; }
  .sure { background: color-mix(in srgb, var(--ks-error) 14%, transparent); }
  .error { margin: 0; color: var(--ks-error); }
  .report { justify-self: start; }
</style>
