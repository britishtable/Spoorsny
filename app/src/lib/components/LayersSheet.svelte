<script lang="ts">
  /**
   * On/off for each kind of thing the map draws, and the legend for it: a sample of the
   * symbol and one line on what it means. MapView applies the choice to every style it loads.
   */
  import { LAYER_GROUPS, GROUP_INFO, layerVisibility, type GroupId, type Section } from '$lib/map/layer-groups';
  import { imagery, PACKS, type Imagery } from '$lib/map/imagery';
  import { packs, packsAvailable, downloadPack, deletePack } from '$lib/map/packs';
  import { currentRegion } from '$lib/map/region';
  import RegionPackRow from './RegionPackRow.svelte';
  import { ICON_KINDS } from '$lib/map/landmark-icons';
  import { detail, detailLabel, MAX_LEAD } from '$lib/map/detail';

  let askOnline = $state(false);
  let pack = $derived(PACKS[$currentRegion.id]);
  let packState = $derived($packs[$currentRegion.id]);
  // Offline imagery exists only in the app, and only where a pack is published.
  let offlineOffered = $derived(!!pack && packsAvailable());
  const mb = (b: number) => `${Math.round(b / 1_000_000)} MB`;

  function choose(kind: Imagery) {
    if (kind === 'sat-online' && $imagery !== 'sat-online') {
      askOnline = true; // never streams before the hiker confirms
      return;
    }
    askOnline = false;
    imagery.set(kind);
  }

  let open = $state(false);
  const SECTIONS: Section[] = ['Landmarks', 'More landmarks', 'Lines', 'Ground'];
  const groups = Object.keys(LAYER_GROUPS) as GroupId[];

  function toggle(g: GroupId) {
    layerVisibility.update((v) => ({ ...v, [g]: !v[g] }));
  }

  /** The legend sample: icon:kind (the map's landmark icon), dot:colour, line:colour, band:colour, text:colour, lines:solid:dashed. */
  function swatch(s: string) {
    const [kind, a, b] = s.split(':');
    return { kind, a, b };
  }
</script>

<div class="layers">
  <button type="button" class="open ks-control ks-hit" aria-label="Layers" title="Layers and map style" aria-expanded={open} onclick={() => (open = !open)}>
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path d="M12 4 3 9l9 5 9-5z M3 14l9 5 9-5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" />
    </svg>
  </button>
  {#if open}
    <div class="sheet">
      <section>
        <h2>Map style</h2>
        <label class="radio">
          <input type="radio" name="imagery" checked={$imagery === 'map'} onchange={() => choose('map')} />
          <span class="txt"><span class="name">Map</span><span class="help">The drawn map: paths, contours and shading.</span></span>
        </label>
        <!-- In the app only: keep this region's map on the phone, for use with no signal. -->
        <div class="keep"><RegionPackRow regionId={$currentRegion.id} /></div>
        {#if offlineOffered}
          <div class="radio">
            <input
              type="radio" name="imagery" id="img-offline"
              checked={$imagery === 'sat-offline'}
              disabled={packState?.state !== 'ready'}
              onchange={() => choose('sat-offline')} />
            <span class="txt">
              <label class="name" for="img-offline">Satellite (offline)</label>
              <span class="help">Sentinel-2 imagery at 10 m, stored on the phone. Clear ridges and kloofs; blurry close in.</span>
              {#if packState?.state === 'downloading'}
                <span class="help" role="status">Downloading… {Math.round(packState.progress * 100)}%</span>
              {:else if packState?.state === 'ready'}
                <button type="button" class="link" onclick={() => { if ($imagery === 'sat-offline') imagery.set('map'); void deletePack($currentRegion.id); }}>Delete pack ({mb(pack!.bytes)})</button>
              {:else}
                {#if packState?.state === 'error'}<span class="help err" role="status">Download failed: {packState.error}</span>{/if}
                <button type="button" class="get" onclick={() => void downloadPack($currentRegion.id)}>
                  {packState?.state === 'error' ? 'Try again' : 'Download'} ({mb(pack!.bytes)})
                </button>
              {/if}
            </span>
          </div>
        {/if}
        <label class="radio">
          <input type="radio" name="imagery" checked={$imagery === 'sat-online'} onchange={() => choose('sat-online')} />
          <span class="txt"><span class="name">Satellite (online)</span><span class="help">Sharp Esri imagery, streamed. Needs signal.</span></span>
        </label>
        {#if askOnline}
          <div class="ask" role="alert">
            <p>Online satellite uses mobile data for every part of the map you look at. Use it?</p>
            <button type="button" class="get" onclick={() => { askOnline = false; imagery.set('sat-online'); }}>Use online imagery</button>
            <button type="button" class="link" onclick={() => (askOnline = false)}>Cancel</button>
          </div>
        {/if}
      </section>
      <section>
        <h2 id="detail-h">Show details</h2>
        <div class="detail">
          <input
            type="range" min="0" max={MAX_LEAD} step="1"
            value={$detail}
            aria-labelledby="detail-h"
            aria-valuetext={detailLabel($detail)}
            oninput={(e) => detail.set(Number((e.currentTarget as HTMLInputElement).value))} />
          <span class="txt">
            <span class="name">{detailLabel($detail)}</span>
            <span class="help">Slide right to see landmarks, paths and their names from further out. Busier.</span>
          </span>
        </div>
      </section>
      {#each SECTIONS as section (section)}
        <section>
          <h2>{section}</h2>
          {#each groups.filter((g) => GROUP_INFO[g].section === section) as g (g)}
            {@const sw = swatch(GROUP_INFO[g].swatch)}
            <label>
              <input
                type="checkbox"
                checked={$layerVisibility[g]}
                onchange={() => toggle(g)}
                aria-labelledby="layer-{g}"
                aria-describedby="layer-{g}-help" />
              {#if sw.kind === 'icon' && ICON_KINDS[sw.a]}
                <svg class="sw" viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="12" cy="12" r="10.6" fill={ICON_KINDS[sw.a].colour} stroke="#fff" stroke-width="1.5" />
                  <path d={ICON_KINDS[sw.a].path} fill="#fff" fill-rule="evenodd" />
                </svg>
              {:else}
                <span class="sw {sw.kind}" style="--a:{sw.a};--b:{sw.b ?? sw.a}" aria-hidden="true">{sw.kind === 'text' ? 'Aa' : ''}</span>
              {/if}
              <span class="txt">
                <span class="name" id="layer-{g}">{GROUP_INFO[g].label}</span>
                <span class="help" id="layer-{g}-help">{GROUP_INFO[g].help}</span>
              </span>
            </label>
          {/each}
        </section>
      {/each}
      <button type="button" class="done" onclick={() => (open = false)}>Done</button>
    </div>
  {/if}
</div>

<style>
  .layers { position: relative; }
  .open {
    width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center;
  }
  .detail { display: grid; gap: 0.3rem; padding: 0.3rem 0 0.4rem; }
  .detail input { width: 100%; accent-color: var(--ks-ink, #1b2420); }
  .open[aria-expanded='true'] { background: var(--ks-ink, #1b2420); color: #fff; }
  .sheet {
    position: absolute; right: 0; top: 48px;
    width: min(22rem, calc(100vw - 20px));
    max-height: min(65vh, 34rem); overflow-y: auto; overscroll-behavior: contain;
    background: var(--ks-surface, #fafaf7); color: var(--ks-ink, #1b2420); border-radius: var(--ks-radius-card);
    padding: 0.3rem 0.9rem 0.9rem; box-shadow: var(--ks-shadow-pop);
  }
  h2 {
    margin: 0.7rem 0 0.2rem; font-size: 0.72rem; font-weight: 600;
    text-transform: uppercase; letter-spacing: 0.08em; color: var(--ks-muted, #5d6862);
  }
  label { display: flex; align-items: flex-start; gap: 0.55rem; padding: 0.35rem 0; }
  /* The ink, as the slider: the browser's blue is the one colour here that is nobody's. */
  input { width: 20px; height: 20px; margin: 0.1rem 0 0; flex: none; accent-color: var(--ks-ink, #1b2420); }
  .txt { display: flex; flex-direction: column; }
  .name { font-size: 0.9rem; }
  .help { font-size: 0.74rem; color: var(--ks-muted, #5d6862); line-height: 1.35; }
  .sw { flex: none; width: 26px; height: 20px; position: relative; margin-top: 0.05rem; }
  svg.sw { width: 20px; height: 20px; margin: 0.05rem 3px 0; }
  .sw.dot::after {
    content: ''; position: absolute; left: 7px; top: 4px; width: 11px; height: 11px;
    border-radius: 50%; background: var(--a); border: 1.5px solid #fff; box-shadow: 0 0 0 1px #ccc;
  }
  .sw.line::after { content: ''; position: absolute; left: 1px; right: 1px; top: 9px; height: 2px; background: var(--a); }
  .sw.band::after { content: ''; position: absolute; left: 1px; right: 1px; top: 5px; height: 9px; border-radius: 4px; background: var(--a); opacity: 0.55; }
  .sw.lines::before { content: ''; position: absolute; left: 1px; right: 1px; top: 5px; height: 2.5px; background: var(--a); }
  .sw.lines::after {
    content: ''; position: absolute; left: 1px; right: 1px; top: 13px; height: 2.5px;
    background: repeating-linear-gradient(90deg, var(--b) 0 5px, transparent 5px 9px);
  }
  .sw.text { font-size: 0.72rem; font-weight: 600; color: var(--a); text-align: center; line-height: 20px; }
  .keep { padding-left: calc(20px + 0.55rem); }
  .keep:empty { display: none; }
  .radio { display: flex; align-items: flex-start; gap: 0.55rem; padding: 0.35rem 0; }
  .radio .name { font-size: 0.9rem; }
  .get {
    align-self: flex-start; margin-top: 0.3rem; min-height: 40px; padding: 0 0.95rem; border: 0;
    border-radius: 999px; background: var(--ks-ink, #1b2420); color: #fff; font: inherit; font-size: 0.82rem; font-weight: 600;
  }
  .link { align-self: flex-start; border: 0; background: none; padding: 0.3rem 0; min-height: 40px; color: var(--ks-link); font: inherit; font-size: 0.78rem; text-decoration: underline; }
  .err { color: var(--ks-danger-fill); }
  .ask { background: var(--ks-ask); border-radius: var(--ks-radius-row); padding: 0.5rem 0.6rem; margin: 0.2rem 0 0.4rem; }
  .ask p { margin: 0 0 0.3rem; font-size: 0.8rem; }
  .ask .link { margin-left: 0.6rem; }
  .done {
    width: 100%; margin-top: 0.6rem; min-height: 44px; border: 0; border-radius: 999px;
    background: var(--ks-ink, #1b2420); color: #fff; font: inherit; font-size: 0.9rem; font-weight: 600;
  }
</style>
