<script lang="ts">
  /**
   * The 3D view and the map's style, then on/off for each kind of thing the map draws, and the
   * legend for it: a sample of the symbol and one line on what it means. MapView applies the
   * choice to every style it loads.
   */
  import { LAYER_GROUPS, GROUP_INFO, layerVisibility, type GroupId, type Section } from '$lib/map/layer-groups';
  import { imagery, PACKS, type Imagery } from '$lib/map/imagery';
  import { packs, packsAvailable, downloadPack, deletePack } from '$lib/map/packs';
  import { currentRegion } from '$lib/map/region';
  import { terrain3d } from '$lib/map/terrain';
  import { closeOnBack } from '$lib/native/back';
  import { onDestroy } from 'svelte';
  import { layersOpen } from '$lib/map/guidance';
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
  $effect(() => layersOpen.set(open));
  onDestroy(() => layersOpen.set(false));
  let button = $state<HTMLElement>();
  // The phone's Back closes the list, back to its button.
  $effect(() => {
    if (!open) return;
    return closeOnBack(() => {
      open = false;
      button?.focus();
    });
  });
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
  <button type="button" bind:this={button} class="open ks-control ks-hit" aria-label="Layers" title="Layers and map style" aria-expanded={open} onclick={() => (open = !open)}>
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path d="M12 4 3 9l9 5 9-5z M3 14l9 5 9-5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" />
    </svg>
  </button>
  {#if open}
    <div class="sheet">
      <section>
        <label class="layer">
          <span class="txt">
            <span class="name" id="terrain-3d">3D terrain</span>
            <span class="help" id="terrain-3d-help">Tilt the map to see the shape of the ground.</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            class="ks-switch"
            bind:checked={$terrain3d}
            aria-labelledby="terrain-3d"
            aria-describedby="terrain-3d-help" />
        </label>
      </section>
      <section>
        <h2 id="style-h">Map style</h2>
        <!-- One control of a few choices, as on the pages; the full name of each is its label. -->
        <div class="ks-choice style" role="radiogroup" aria-labelledby="style-h">
          <label>
            <input type="radio" name="imagery" checked={$imagery === 'map'} onchange={() => choose('map')} />Map
          </label>
          {#if offlineOffered}
            <label class:off={packState?.state !== 'ready'}>
              <input
                type="radio" name="imagery" aria-label="Satellite (offline)"
                checked={$imagery === 'sat-offline'}
                disabled={packState?.state !== 'ready'}
                onchange={() => choose('sat-offline')} />Satellite
            </label>
          {/if}
          <label>
            <input type="radio" name="imagery" aria-label="Satellite (online)" checked={$imagery === 'sat-online'} onchange={() => choose('sat-online')} />{offlineOffered ? 'Online' : 'Satellite'}
          </label>
        </div>
        <p class="help style-help">
          {#if $imagery === 'sat-offline'}Sentinel-2 imagery at 10 m, stored on the phone. Clear ridges and kloofs; blurry close in.
          {:else if $imagery === 'sat-online'}Sharp Esri imagery, streamed. Needs signal.
          {:else}The drawn map: paths, contours and shading.{/if}
        </p>
        <!-- The greyed choice says why, and where its Download is. -->
        {#if offlineOffered && packState?.state !== 'ready'}
          <p class="help">Satellite offline: download it below first.</p>
        {/if}
        {#if askOnline}
          <div class="ask" role="alert">
            <p>Online satellite uses mobile data for every part of the map you look at. Use it?</p>
            <button type="button" class="get" onclick={() => { askOnline = false; imagery.set('sat-online'); }}>Use online imagery</button>
            <button type="button" class="link" onclick={() => (askOnline = false)}>Cancel</button>
          </div>
        {/if}
        <!-- In the app only: keep this region's map on the phone, for use with no signal. -->
        <div class="keep"><RegionPackRow regionId={$currentRegion.id} /></div>
        {#if offlineOffered}
          <div class="pack">
            <span class="name">Satellite for offline use</span>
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
            <label class="layer">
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
              <!-- On the right, as a switch: the page vocabulary's on/off. -->
              <input
                type="checkbox"
                role="switch"
                class="ks-switch"
                checked={$layerVisibility[g]}
                onchange={() => toggle(g)}
                aria-labelledby="layer-{g}"
                aria-describedby="layer-{g}-help" />
            </label>
          {/each}
        </section>
      {/each}
      <button type="button" class="ks-btn ks-btn-primary ks-btn-wide done" onclick={() => (open = false)}>Done</button>
    </div>
  {/if}
</div>

<style>
  .layers { position: relative; }
  .open {
    width: var(--ks-bar-h); height: var(--ks-bar-h); border-radius: 50%; display: grid; place-items: center;
  }
  .open[aria-expanded='true'] { background: var(--ks-ink); color: #fff; }
  .sheet {
    position: absolute; right: var(--layers-list-right, 0px); left: var(--layers-list-left, auto); top: calc(var(--ks-bar-h) + 8px + var(--list-down, 0px));
    /* Padding inside the width, so it is never wider than the screen less its margins. */
    box-sizing: border-box; width: min(22rem, calc(100vw - 20px));
    /* Down to 8 px off the screen's foot, from wherever the bar has put the button (--layers-down). On a hike it
       is between hiking mode's strip (--list-down) and its bar (--list-foot). */
    max-height: min(65vh, 34rem, 100dvh - 24px - var(--ks-bar-h) - var(--layers-down, 0px) - var(--list-down, 0px) - var(--list-foot, 0px) - var(--above-map, 0px) - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px));
    overflow-y: auto; overscroll-behavior: contain;
    background: var(--ks-surface); color: var(--ks-ink); border-radius: var(--ks-radius-card);
    padding: 0.3rem 0.9rem 0.9rem; box-shadow: var(--ks-shadow-pop);
    /* The page vocabulary (.ks-choice, .ks-switch, .ks-btn) on the chrome, which stays light in
       either scheme: its ink and paper are the chrome's here. */
    --ks-page: var(--ks-surface);
    --ks-page-ink: var(--ks-ink);
    --ks-page-tonal: color-mix(in srgb, var(--ks-ink) 9%, transparent);
    --ks-page-tonal-strong: color-mix(in srgb, var(--ks-ink) 16%, transparent);
  }
  h2 {
    margin: 0.9rem 0 0.35rem; font-size: var(--ks-text-xs); font-weight: 600;
    text-transform: uppercase; letter-spacing: 0.08em; color: var(--ks-muted);
  }
  .txt { display: flex; flex-direction: column; min-width: 0; }
  .name { font-size: var(--ks-text-sm); }
  .help { font-size: var(--ks-text-xs); color: var(--ks-muted); line-height: 1.35; }
  .style { display: flex; }
  .style label { flex: 1; justify-content: center; min-height: 44px; }
  .style label.off { opacity: 0.5; }
  .style-help { margin: 0.4rem 0.25rem 0; }
  .pack { display: flex; flex-wrap: wrap; align-items: center; gap: 0.2rem 0.75rem; padding: 0.5rem 0 0; }
  .keep:empty { display: none; }
  /* A layer: its legend sample, what it is, and its switch on the right. */
  .layer { display: flex; align-items: center; gap: 0.6rem; min-height: 48px; }
  .layer .txt { flex: 1; }
  .layer .ks-switch { margin: 0; }
  .sw { flex: none; width: 26px; height: 20px; position: relative; }
  svg.sw { width: 20px; height: 20px; margin: 0 3px; }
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
  .sw.text { font-size: var(--ks-text-xs); font-weight: 600; color: var(--a); text-align: center; line-height: 20px; }
  /* The detail slider, drawn with the tokens: a tonal track and the accent thumb. */
  .detail { display: grid; gap: 0.3rem; padding: 0.3rem 0 0.4rem; }
  .detail input {
    appearance: none; width: 100%; height: 44px; margin: 0; background: transparent; cursor: pointer;
  }
  .detail input::-webkit-slider-runnable-track { height: 6px; border-radius: 999px; background: var(--ks-page-tonal-strong); }
  .detail input::-moz-range-track { height: 6px; border-radius: 999px; background: var(--ks-page-tonal-strong); }
  .detail input::-webkit-slider-thumb {
    appearance: none; width: 24px; height: 24px; margin-top: -9px; border-radius: 50%;
    background: var(--ks-accent-fill); border: 3px solid #fff; box-shadow: 0 1px 3px rgb(12 20 16 / 0.3);
  }
  .detail input::-moz-range-thumb {
    width: 18px; height: 18px; border-radius: 50%;
    background: var(--ks-accent-fill); border: 3px solid #fff; box-shadow: 0 1px 3px rgb(12 20 16 / 0.3);
  }
  .get {
    align-self: flex-start; margin-top: 0.3rem; min-height: 44px; padding: 0 1rem; border: 0;
    border-radius: 999px; background: var(--ks-page-tonal); color: inherit; font: inherit; font-size: var(--ks-text-sm); font-weight: 600;
  }
  .link { align-self: flex-start; border: 0; background: none; padding: 0.3rem 0; min-height: 44px; color: var(--ks-link); font: inherit; font-size: var(--ks-text-xs); text-decoration: underline; }
  .err { color: var(--ks-danger-fill); }
  .ask { background: var(--ks-ask); border-left: 3px solid var(--ks-mark); border-radius: var(--ks-radius-row); padding: 0.5rem 0.6rem; margin: 0.5rem 0 0.4rem; }
  .ask p { margin: 0 0 0.3rem; font-size: var(--ks-text-xs); }
  .ask .link { margin-left: 0.6rem; }
  .done { margin-top: 0.9rem; }
</style>
