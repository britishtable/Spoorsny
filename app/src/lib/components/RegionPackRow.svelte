<script lang="ts">
  /**
   * One region's map: download it to the phone, see it is there, update it, delete it.
   * Wi-Fi starts a download at once; on mobile data, or when the phone cannot say which it is
   * on, the hiker is asked first. Renders nothing on the website, which has no downloads.
   * A region Premium does not cover opens the sheet about it in place of the download, and one that is
   * paused can only be deleted (premium/region-limit.ts).
   * A region that is on the phone but no longer offered keeps its row, to be deleted from.
   */
  import { regionPacks, regionPacksOn, offeredRegions, downloadRegionPack, deleteRegionPack } from '$lib/map/region-packs';
  import { REGIONS } from '$lib/map/region';
  import type { Connection } from '$lib/native/connection';

  import { NATIVE } from '$lib/native/flag';
  import { hikeSession } from '$lib/hike/session.svelte';
  import { askMayDownload, groupOfId, mayDownload, regionLimit } from '$lib/premium/region-limit';
  import FreeMapSheet from './FreeMapSheet.svelte';

  // The phone's own answer, loaded in the app only: behind NATIVE the website's bundle drops it.
  async function phoneConnection(): Promise<Connection> {
    if (NATIVE) return (await import('$lib/native/connection')).connection();
    return 'unknown';
  }

  let { regionId, connection = phoneConnection }: { regionId: string; connection?: () => Promise<Connection> } = $props();

  const mb = (b: number) => `${Math.round(b / 1_000_000)} MB`;

  let st = $derived($regionPacks[regionId]);
  let offered = $derived($offeredRegions.find((r) => r.id === regionId));
  let size = $derived(offered ? mb(offered.bytes) : '');
  let onPhone = $derived(!!st?.version);
  let paused = $derived(st?.status === 'paused');
  // A map kept from an older app may be of a region this one no longer knows by name.
  let label = $derived(
    REGIONS.find((r) => r.id === regionId)?.label ?? regionId.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase())
  );
  // Until start-up has looked on the phone, nothing is known: offering a download would be wrong
  // for a region that is there.
  let known = $derived(!!st && st.status !== 'unknown');
  let asking = $state(false);
  let noSignal = $state(false);
  let sheet = $state(false);
  // In hiking mode, where nothing is said of Premium, what would only open the sheet is not offered.
  let hushed = $derived($hikeSession !== null && mayDownload(groupOfId(regionId), $regionLimit) === 'sheet');

  async function get() {
    if ((await downloadRegionPack(regionId)) === 'sheet') sheet = true;
  }

  async function start() {
    noSignal = false;
    const via = await connection();
    if (via === 'none') {
      noSignal = true;
      return;
    }
    // Before the question about mobile data: nobody is asked to agree to what then does not come.
    if ((await askMayDownload(regionId)) === 'sheet') sheet = true;
    else if (via === 'wifi') void get();
    else asking = true;
  }
  function confirm() {
    asking = false;
    void get();
  }
</script>

{#if $regionPacksOn && (offered || onPhone)}
  <div class="row" data-region={regionId}>
    <div class="head">
      <span class="name">{label}</span>
      <span class="state">
        {#if st?.status === 'downloading'}
          <span role="status">Downloading… {Math.round(st.progress * 100)}%</span>
        {:else if paused}
          Paused · on this phone, {mb(st?.bytes ?? 0)}
        {:else if onPhone}
          On this phone · {mb(st?.bytes ?? offered?.bytes ?? 0)}
        {:else if known}
          Not downloaded
        {:else}
          Checking…
        {/if}
      </span>
    </div>
    {#if st?.status === 'downloading'}
      <progress max="1" value={st.progress} aria-label="Downloading {label}"></progress>
    {:else if known}
      {#if st?.error}<p class="err" role="status">Download failed: {st.error}</p>{/if}
      {#if noSignal}<p class="err" role="status">No signal. Connect to download this map.</p>{/if}
      {#if asking}
        <div class="ask" role="alert">
          <p>You are on mobile data. Download {size}?</p>
          <button type="button" class="get" onclick={confirm}>Download</button>
          <button type="button" class="link" onclick={() => (asking = false)}>Cancel</button>
        </div>
      {:else}
        <div class="acts">
          {#if !offered || paused || hushed}
            <!-- Nothing to download or update: only the space to give back. -->
          {:else if onPhone && st?.updateTo}
            <button type="button" class="get" onclick={start}>{st?.error ? 'Try again' : 'Update'} ({size})</button>
          {:else if !onPhone}
            <button type="button" class="get" onclick={start}>{st?.error ? 'Try again' : 'Download'} ({size})</button>
          {/if}
          {#if onPhone}
            <button type="button" class="link" onclick={() => void deleteRegionPack(regionId)}>Delete</button>
          {/if}
        </div>
        {#if !offered}<p class="help">This map is no longer offered. Delete it to free the space.</p>{/if}
        {#if offered && onPhone && !paused && st?.updateTo}<p class="help">A newer map is available. The one on this phone stays in use until the new one has downloaded.</p>{/if}
      {/if}
    {/if}
  </div>
  {#if sheet && $hikeSession === null}
    <FreeMapSheet {regionId} onclose={() => (sheet = false)} onfree={() => { sheet = false; void start(); }} />
  {/if}
{/if}

<style>
  .row { display: grid; gap: 0.25rem; padding: 0.55rem 0; width: 100%; }
  .head { display: flex; justify-content: space-between; align-items: baseline; gap: 0.75rem; }
  .name { font-size: var(--ks-text-md); font-weight: 600; }
  .state, .help { font-size: var(--ks-text-sm); color: var(--ks-muted, #5d6862); }
  .help, .err, .ask p { margin: 0; line-height: 1.35; }
  .err { font-size: var(--ks-text-sm); color: var(--ks-error); }
  progress { width: 100%; height: 6px; accent-color: var(--ks-ink, #1b2420); }
  .acts { display: flex; align-items: center; gap: 1rem; flex-wrap: wrap; }
  /* An outline, not a block of ink: four of these stack in Settings, and none is the page's
     one thing to do. 44 px to hit, 36 px to look at. */
  .get {
    position: relative; min-height: 36px; margin: 4px 0; padding: 0 0.95rem;
    border: 0; border-radius: 999px;
    background: var(--ks-page-tonal); color: inherit; font: inherit; font-size: var(--ks-text-sm); font-weight: 600;
  }
  .get::after { content: ''; position: absolute; inset: -5px 0; }
  .get:active { background: var(--ks-page-tonal-strong); }
  .link {
    min-height: 44px; padding: 0 0.2rem; border: 0; background: none; color: var(--ks-link);
    font: inherit; font-size: var(--ks-text-sm); text-decoration: underline;
  }
  .ask { background: var(--ks-ask); border-left: 3px solid var(--ks-mark); color: #1b2420; border-radius: var(--ks-radius-row, 0.5rem); padding: 0.55rem 0.7rem; display: flex; flex-wrap: wrap; align-items: center; gap: 0.2rem 1rem; }
  .ask p { flex: 1 0 100%; font-size: var(--ks-text-sm); }
</style>
