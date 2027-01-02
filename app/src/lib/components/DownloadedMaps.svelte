<script lang="ts">
  /**
   * Settings' list of what is kept on the phone: each region's map, and under a region that
   * has one, its satellite pack. Renders nothing on the website.
   */
  import { regionPacks, regionPacksOn, offeredRegions, usedBytes, downloadRegionPack } from '$lib/map/region-packs';
  import { currentRegion, REGIONS, SHIPPED_REGION } from '$lib/map/region';
  import { NATIVE } from '$lib/native/flag';
  import EmptyState from './EmptyState.svelte';
  import { packs, packsAvailable, downloadPack, deletePack } from '$lib/map/packs';
  import { imagery, PACKS } from '$lib/map/imagery';
  import type { Connection } from '$lib/native/connection';
  import { askMayDownload, groupOfId, mayDownload, regionLimit } from '$lib/premium/region-limit';
  import { stayLine } from '$lib/premium/words';
  import { hikeSession } from '$lib/hike/session.svelte';
  import { trackState } from '$lib/track/recorder';
  import FreeMapSheet from './FreeMapSheet.svelte';
  import KeepMapSheet from './KeepMapSheet.svelte';
  import RegionPackRow from './RegionPackRow.svelte';

  // The phone's own answer, loaded in the app only: behind NATIVE the website's bundle drops it.
  async function phoneConnection(): Promise<Connection> {
    if (NATIVE) return (await import('$lib/native/connection')).connection();
    return 'unknown';
  }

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

  // Nothing on the phone: one sentence, and the map open now (or the default one) to download,
  // asked first on mobile data as its row asks. Not offered while a download runs or before
  // start-up has looked on the phone.
  let first = $derived(
    $offeredRegions.find((r) => r.id === $currentRegion.id) ??
      $offeredRegions.find((r) => r.id === SHIPPED_REGION.id) ??
      $offeredRegions[0]
  );
  let firstLabel = $derived(first ? (REGIONS.find((r) => r.id === first.id)?.label ?? first.id) : '');
  let firstSt = $derived(first ? $regionPacks[first.id] : undefined);
  let nothing = $derived(used === 0 && !Object.values($regionPacks).some((s) => s.status === 'downloading'));
  let offerFirst = $derived(!!first && (firstSt?.status === 'absent' || firstSt?.status === 'error'));
  let firstAsk = $state<'mobile' | 'none' | null>(null);
  let sheetFor = $state<string | null>(null);
  // On a hike nothing is said of Premium: a download that would open the sheet is not offered, as in a region's row.
  let hiking = $derived($hikeSession !== null);
  let hushed = $derived(hiking && !!first && mayDownload(groupOfId(first.id), $regionLimit) === 'sheet');
  function openSheet(id: string) {
    if (!hiking) sheetFor = id;
  }
  async function download(id: string) {
    if ((await downloadRegionPack(id)) === 'sheet') openSheet(id);
  }
  async function getFirst() {
    if (!first) return;
    const id = first.id;
    firstAsk = null;
    const via = await (connection ?? phoneConnection)();
    if (via === 'none') firstAsk = 'none';
    else if ((await askMayDownload(id)) === 'sheet') openSheet(id);
    else if (via === 'wifi') void download(id);
    else firstAsk = 'mobile';
  }
  function confirmFirst() {
    firstAsk = null;
    if (first) void download(first.id);
  }
  let firstSize = $derived(first ? `${firstLabel} (${mb(first.bytes)})` : '');
  let empty = $derived(
    !offerFirst || hushed
      ? { text: 'No maps on this phone yet.' }
      : firstAsk === 'mobile'
        ? { text: `You are on mobile data. Download ${firstSize}?`, action: { label: 'Download', run: confirmFirst } }
        : firstAsk === 'none'
          ? { text: 'No signal. Connect to download this map.', action: { label: 'Try again', run: () => void getFirst() } }
          : { text: 'No maps on this phone yet.', action: { label: `Download ${firstSize}`, run: () => void getFirst() } }
  );

  let stays = $derived(hiking ? null : stayLine($regionLimit, Date.now()));
  // Which map to keep, where none was ever chosen. Not on a hike: no map changes until it is saved.
  let askKeep = $derived(
    $regionLimit.limit && !$regionLimit.premium && $regionLimit.askWhichToKeep && $regionLimit.groupsOnPhone.length > 1 &&
      !hiking && !$trackState.recording
  );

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
    {#if nothing}
      <div class="none"><EmptyState text={empty.text} action={empty.action} /></div>
    {:else}
      <p class="used">{used > 0 ? `Using ${mb(used)} on this phone` : 'Nothing downloaded yet'}</p>
    {/if}
    {#if stays}<p class="stays">{stays}</p>{/if}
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
  {#if sheetFor && !hiking}
    <FreeMapSheet regionId={sheetFor} onclose={() => (sheetFor = null)} onfree={() => { sheetFor = null; void getFirst(); }} />
  {:else if askKeep}
    <KeepMapSheet />
  {/if}
{/if}

<style>
  .maps { display: grid; gap: 0.4rem; --ks-link: var(--ks-accent-text); --ks-muted: var(--ks-page-muted); }
  h2 { margin-bottom: 0.1rem; }
  .lead, .used, .stays { margin: 0; font-size: var(--ks-text-md); line-height: 1.4; }
  .used { color: var(--ks-page-muted); margin-bottom: 0.4rem; }
  .none { padding: 0.2rem 0 0.6rem; }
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
