<script lang="ts">
  /**
   * First run: what Spoorsny is, the hiker's area (and in the app its map, with its size, before
   * anything downloads), and why location is asked (before the system prompt, which comes only on
   * the tap). Skippable from every screen; whichever way it ends, it is done.
   */
  import { askForLocation, finishFirstRun } from '$lib/first-run';
  import { REGIONS, currentRegion, type Region } from '$lib/map/region';
  import {
    downloadRegionPack, manifest, offeredRegions, regionPacks, regionPacksAvailable, regionPacksOn
  } from '$lib/map/region-packs';
  import type { Connection } from '$lib/native/connection';
  import { NATIVE } from '$lib/native/flag';
  import { groupOfId, mayDownload, regionLimit } from '$lib/premium/region-limit';

  // The phone's own answer, loaded in the app only: behind NATIVE the website's bundle drops it.
  async function phoneConnection(): Promise<Connection> {
    if (NATIVE) return (await import('$lib/native/connection')).connection();
    return 'unknown';
  }
  /** Runs `then` once, the next time the phone has a connection. */
  function onceConnected(then: () => void): void {
    if (NATIVE) {
      void import('@capacitor/network').then(({ Network }) => {
        const handle = Network.addListener('networkStatusChange', (s) => {
          if (!s.connected) return;
          void handle.then((h) => h.remove());
          then();
        });
      });
      return;
    }
    window.addEventListener('online', then, { once: true });
  }

  let {
    onclose,
    connection = phoneConnection,
    whenOnline = onceConnected
  }: { onclose: () => void; connection?: () => Promise<Connection>; whenOnline?: (then: () => void) => void } = $props();

  let screen = $state(0);
  let heading = $state<HTMLElement | null>(null);

  // The app downloads maps; the website has none to download, so its screen 2 is the areas alone.
  let inApp = $derived($regionPacksOn || regionPacksAvailable());
  let offered = $derived($offeredRegions.length ? $offeredRegions : manifest().regions);
  let areas = $derived(inApp ? REGIONS.filter((r) => offered.some((o) => o.id === r.id)) : REGIONS);
  let picked = $derived($currentRegion);
  // The same way RegionPackRow writes a size: whole megabytes, from the manifest.
  const mb = (b: number) => `${Math.round(b / 1_000_000)} MB`;
  let size = $derived.by(() => {
    const bytes = offered.find((o) => o.id === picked.id)?.bytes;
    return bytes ? mb(bytes) : null;
  });

  // Regions whose download was tapped, and those waiting for a connection to start.
  let started = $state<string[]>([]);
  let waiting = $state<string[]>([]);
  let pack = $derived($regionPacks[picked.id]);

  // A second map on an account or phone that has its one. First run says nothing of Premium, so it only offers no download.
  let notOffered = $derived(mayDownload(groupOfId(picked.id), $regionLimit) === 'sheet');

  async function download(id: string) {
    // A failed download may be tried again; otherwise one tap starts it once.
    if (started.includes(id) && $regionPacks[id]?.status !== 'error') return;
    if (!started.includes(id)) started = [...started, id];
    // The button names the size, so the tap is the hiker's yes whatever the connection.
    if ((await connection()) === 'none') {
      waiting = [...waiting, id];
      // The first run may be long closed by then; the download still starts.
      whenOnline(() => {
        waiting = waiting.filter((w) => w !== id);
        void downloadRegionPack(id);
      });
      return;
    }
    void downloadRegionPack(id);
  }

  function pick(r: Region) {
    currentRegion.set(r);
  }

  function finish() {
    finishFirstRun();
    onclose();
  }
  function allowLocation() {
    askForLocation();
    // Whatever the answer, first run is over: the map works without a position.
    finish();
  }

  // Each screen's heading takes the focus, so a screen reader reads the new screen from its top.
  $effect(() => {
    heading?.focus();
  });

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') finish();
  }
</script>

<div class="scrim">
  <div class="card" role="dialog" aria-modal="true" aria-labelledby="first-run-title" tabindex="-1" {onkeydown}>
    <p class="step ks-muted">{screen + 1} of 3</p>
    {#if screen === 0}
      <h2 id="first-run-title" tabindex="-1" bind:this={heading}>Spoorsny: local, sourced write-ups, and safety first.</h2>
      <ul class="points">
        <li><strong>Local.</strong> South Africa's mountains, area by area.</li>
        <li><strong>Sourced.</strong> Every write-up says where it comes from.</li>
        <li><strong>Safety first.</strong> Closures, ways out and who to call.</li>
      </ul>
    {:else if screen === 1}
      <h2 id="first-run-title" tabindex="-1" bind:this={heading}>Pick your area</h2>
      <div class="areas">
        {#each areas as r (r.id)}
          <button type="button" class="ks-btn ks-btn-small area" aria-pressed={picked.id === r.id} onclick={() => pick(r)}>{r.label}</button>
        {/each}
      </div>
      {#if inApp && size}
        <div class="download">
          {#if pack?.status === 'downloading'}
            <p role="status">Downloading… {Math.round(pack.progress * 100)}%</p>
          {:else if pack?.version}
            <p role="status">Its map is on this phone.</p>
          {:else if notOffered}
            <p>With signal, this map loads as you look at it.</p>
          {:else if waiting.includes(picked.id)}
            <p role="status">No signal. The map will download when there's a connection.</p>
          {:else if pack?.status === 'error'}
            <p class="err" role="status">Download failed: {pack.error}</p>
            <button type="button" class="ks-btn ks-btn-wide" onclick={() => void download(picked.id)}>Try again ({size})</button>
          {:else if started.includes(picked.id)}
            <p role="status">Downloading…</p>
          {:else}
            <button type="button" class="ks-btn ks-btn-wide" onclick={() => void download(picked.id)}>Download its map ({size})</button>
          {/if}
        </div>
      {/if}
    {:else}
      <h2 id="first-run-title" tabindex="-1" bind:this={heading}>Your position</h2>
      <p class="about">Your position shows where you are on the trail. It stays on your phone unless you share a hike.</p>
    {/if}
    <div class="actions">
      {#if screen < 2}
        <button type="button" class="ks-btn ks-btn-primary ks-btn-wide" onclick={() => (screen += 1)}>Next</button>
      {:else}
        <button type="button" class="ks-btn ks-btn-primary ks-btn-wide" onclick={allowLocation}>Allow location</button>
        <button type="button" class="ks-btn ks-btn-wide" onclick={finish}>Not now</button>
      {/if}
      <button type="button" class="ks-btn ks-btn-quiet ks-btn-wide" onclick={finish}>Skip</button>
    </div>
  </div>
</div>

<style>
  .scrim {
    position: fixed; inset: 0; z-index: 50; display: flex; align-items: center; justify-content: center;
    padding: 1rem; background: color-mix(in srgb, var(--ks-page-ink) 45%, transparent);
  }
  .card {
    display: grid; gap: 0.9rem; width: 100%; max-width: 26rem; max-height: 100%; overflow-y: auto;
    padding: 1.25rem 1.1rem 1rem; border-radius: var(--ks-radius-card);
    --ks-page: var(--ks-sheet); background: var(--ks-page); color: var(--ks-page-ink); outline: none;
  }
  .step { margin: 0; font-size: var(--ks-text-xs); font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; }
  h2 { margin: 0; font-size: var(--ks-text-lg); line-height: 1.25; outline: none; }
  .points { margin: 0; padding: 0; list-style: none; display: grid; gap: 0.5rem; font-size: var(--ks-text-md); line-height: 1.4; }
  .about { margin: 0; font-size: var(--ks-text-md); line-height: 1.45; }
  .areas { display: flex; flex-wrap: wrap; gap: 0.5rem; }
  .area[aria-pressed='true'] { background: var(--ks-accent-fill); color: #fff; }
  .download p { margin: 0; font-size: var(--ks-text-sm); color: var(--ks-page-muted); }
  .download .err { color: var(--ks-error); }
  .actions { display: grid; gap: 0.5rem; margin-top: 0.25rem; }
</style>
