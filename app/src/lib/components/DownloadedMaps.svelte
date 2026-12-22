<script lang="ts">
  /**
   * Settings' list of what is kept on the phone: each region's map, and under a region that
   * has one, its satellite pack. Renders nothing on the website.
   */
  import { regionPacks, regionPacksOn, offeredRegions, usedBytes } from '$lib/map/region-packs';
  import { packs, packsAvailable, downloadPack, deletePack } from '$lib/map/packs';
  import { imagery, PACKS } from '$lib/map/imagery';
  import type { Connection } from '$lib/native/connection';
  import RegionPackRow from './RegionPackRow.svelte';

  let { connection }: { connection?: () => Promise<Connection> } = $props();

  const mb = (b: number) => `${Math.round(b / 1_000_000)} MB`;
  let satBytes = $derived(
    Object.entries($packs).reduce((n, [id, s]) => n + (s.state === 'ready' ? (PACKS[id]?.bytes ?? 0) : 0), 0)
  );
  let used = $derived($usedBytes + satBytes);

  // What is offered, then anything still on the phone that no longer is: it takes space, so it
  // is shown and can be deleted.
  let rows = $derived([
    ...$offeredRegions.map((r) => r.id),
    ...Object.entries($regionPacks)
      .filter(([id, s]) => s.version && !$offeredRegions.some((r) => r.id === id))
      .map(([id]) => id)
  ]);

  function deleteSatellite(id: string) {
    if ($imagery === 'sat-offline') imagery.set('map');
    void deletePack(id);
  }
</script>

{#if $regionPacksOn}
  <section class="maps" aria-labelledby="maps-h">
    <h2 id="maps-h" class="ks-group-title">Downloaded maps</h2>
    <p class="lead">
      With signal the map loads as you look at it. Download a region to use its map with no signal.
    </p>
    <p class="used">{used > 0 ? `Using ${mb(used)} on this phone` : 'Nothing downloaded yet'}</p>
    <ul class="ks-group">
      {#each rows as id (id)}
        <li>
          <RegionPackRow regionId={id} {connection} />
          {#if PACKS[id] && packsAvailable()}
            {@const sat = $packs[id]}
            <div class="sat">
              <span class="name">Satellite imagery</span>
              {#if sat?.state === 'downloading'}
                <span class="state" role="status">Downloading… {Math.round(sat.progress * 100)}%</span>
              {:else if sat?.state === 'ready'}
                <span class="state">On this phone · {mb(PACKS[id]!.bytes)}</span>
                <button type="button" class="link" onclick={() => deleteSatellite(id)}>Delete satellite imagery</button>
              {:else}
                {#if sat?.state === 'error'}<span class="state err" role="status">Download failed: {sat.error}</span>{/if}
                <button type="button" class="link" onclick={() => void downloadPack(id)}>
                  {sat?.state === 'error' ? 'Try again' : 'Download satellite imagery'} ({mb(PACKS[id]!.bytes)})
                </button>
              {/if}
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  </section>
{/if}

<style>
  .maps { display: grid; gap: 0.4rem; --ks-link: var(--ks-accent-text); }
  h2 { margin-bottom: 0.1rem; }
  .lead, .used { margin: 0; padding: 0 0.25rem; font-size: var(--ks-text-md); line-height: 1.4; }
  .used { color: var(--ks-page-muted); margin-bottom: 0.4rem; }
  li { padding-top: 0.45rem; padding-bottom: 0.45rem; }
  .sat { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 0.8rem; padding: 0; font-size: var(--ks-text-sm); }
  .sat .name { font-weight: 600; }
  .state { color: var(--ks-muted, #5d6862); font-size: var(--ks-text-sm); }
  .err { color: var(--ks-error); }
  .link {
    min-height: 44px; padding: 0; border: 0; background: none; color: var(--ks-link);
    font: inherit; font-size: var(--ks-text-sm); text-decoration: underline;
  }
</style>
