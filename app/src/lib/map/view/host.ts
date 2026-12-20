import type { Map as MapLibreMap } from 'maplibre-gl';

/**
 * What the parts of MapView share: the map once it is made, and whether its style and the app's
 * own layers are up. Each part lives in this folder and draws only through these, so a feature can
 * be changed without reading the others. `loaded` is reactive; `map` is not (it is set once).
 */
export interface MapHost {
  readonly map: MapLibreMap | undefined;
  readonly loaded: boolean;
}
