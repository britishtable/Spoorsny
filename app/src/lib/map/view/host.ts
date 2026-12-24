import type { Map as MapLibreMap } from 'maplibre-gl';
import type { Region } from '$lib/map/region';

/**
 * What the parts of MapView share: the map once it is made, and whether its style and the app's
 * own layers are up. Each part lives in this folder and draws only through these, so a feature can
 * be changed without reading the others. `loaded` is reactive; `map` is set once, and is undefined while
 * the browser has taken the map's WebGL context away, when nothing can be asked of it.
 */
export interface MapHost {
  readonly map: MapLibreMap | undefined;
  readonly loaded: boolean;
  /** The region whose style the map is showing, which a switch changes last. Not reactive. */
  readonly region: Region;
}
