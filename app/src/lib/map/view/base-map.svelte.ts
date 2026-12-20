import { fromStore } from 'svelte/store';
import { base } from '$app/paths';
import { applyDetail, detail, minzoomsOf } from '$lib/map/detail';
import { HIDDEN_UNDER_IMAGERY, imagery, imageryBefore, imageryLayer, imagerySource } from '$lib/map/imagery';
import { applyVisibility, layerVisibility } from '$lib/map/layer-groups';
import { packs } from '$lib/map/packs';
import { terrainSource } from '$lib/map/style';
import { terrain3d, TERRAIN_EXAGGERATION, TERRAIN_PITCH } from '$lib/map/terrain';
import type { MapHost } from './host';

/** What the reader has chosen for the map itself: layers, detail, satellite and 3D. Call while MapView is being set up. */
export function baseMapOn(host: MapHost) {
  const level = fromStore(detail);
  const visible = fromStore(layerVisibility);
  const picture = fromStore(imagery);
  const packsNow = fromStore(packs);
  const threeD = fromStore(terrain3d);

  let detailBase: Record<string, number> = {};
  $effect(() => {
    const d = level.current;
    if (host.map && host.loaded) applyDetail(host.map, detailBase, d);
  });

  $effect(() => {
    const vis = visible.current;
    if (host.map && host.loaded) {
      applyVisibility(host.map, vis);
      imageryShown = null;
      showImagery();
    }
  });

  // Satellite under the lines and labels, when chosen. Offline imagery only once its pack is
  // on the phone; until then the drawn map shows.
  let imageryShown: string | null = null;
  function showImagery(): void {
    if (!host.map) return;
    const kind = picture.current === 'sat-offline' && packsNow.current[host.region.id]?.state !== 'ready' ? 'map' : picture.current;
    const key = `${kind}:${host.region.id}`;
    if (key === imageryShown) return;
    imageryShown = key;
    if (host.map.getLayer('imagery')) host.map.removeLayer('imagery');
    if (host.map.getSource('imagery')) host.map.removeSource('imagery');
    const src = imagerySource(kind, base, host.region);
    if (src) {
      host.map.addSource('imagery', src);
      // Over the backdrop's fills, the floor and the sea; under every drawn line and label.
      host.map.addLayer(imageryLayer(), imageryBefore(host.map.getStyle().layers));
    }
    for (const id of HIDDEN_UNDER_IMAGERY) {
      if (!host.map.getLayer(id)) continue;
      const hiddenByToggle = id === 'hillshade' && !visible.current.hillshade;
      host.map.setLayoutProperty(id, 'visibility', src || hiddenByToggle ? 'none' : 'visible');
    }
  }

  $effect(() => {
    void picture.current;
    void packsNow.current;
    if (host.map && host.loaded) showImagery();
  });

  // 3D: the terrain under the map and the camera tilted to see it; flat again off.
  // Acts on a change only: a style load re-attaches terrain in addRuntimeLayers
  // and must not also move the camera. Plain, not $state, for the same reason
  // as shownRegion.
  let terrainShown = false;
  $effect(() => {
    const on = threeD.current;
    if (!host.map || !host.loaded || on === terrainShown) return;
    terrainShown = on;
    if (on) {
      showTerrain();
      host.map.easeTo({ pitch: TERRAIN_PITCH, duration: 600 });
    } else {
      host.map.setTerrain(null);
      // Removed, not just detached: a declared source keeps its archive in memory.
      if (host.map.getSource('terrain')) host.map.removeSource('terrain');
      host.map.easeTo({ pitch: 0, bearing: 0, duration: 600 });
    }
  });

  function showTerrain(): void {
    if (!host.map) return;
    if (!host.map.getSource('terrain')) host.map.addSource('terrain', terrainSource(base, host.region));
    host.map.setTerrain({ source: 'terrain', exaggeration: TERRAIN_EXAGGERATION });
  }

  return {
    /** A new style starts at its own zooms, drawn and flat: the reader's choices go on again. */
    styleLoaded(): void {
      if (!host.map) return;
      // The style's own starting zooms, before "Show details" moves any of them.
      detailBase = minzoomsOf(host.map);
      applyDetail(host.map, detailBase, level.current);
      imageryShown = null;
      showImagery();
      if (threeD.current) showTerrain();
    }
  };
}
