import { AttributionControl, type Map as MapLibreMap } from 'maplibre-gl';

/**
 * The map's credit, folded to its (i) until it is tapped. MapLibre opens a compact credit when its
 * first words arrive, a bar across the foot of a phone's map; it does so only to a control not yet
 * marked compact, so this one is marked from the start.
 */
export class FoldedCredit extends AttributionControl {
  constructor() {
    super({ compact: true });
  }

  override onAdd(map: MapLibreMap): HTMLElement {
    const el = super.onAdd(map);
    el.classList.add('maplibregl-compact');
    el.classList.remove('maplibregl-compact-show');
    el.removeAttribute('open');
    return el;
  }
}
