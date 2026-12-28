import type { SourceSpecification } from 'maplibre-gl';
import { NATIVE } from '$lib/native/flag';
import { REMOTE_TILES } from './remote-tiles';
import { countryFileUrl } from './tile-manifest';

// Apart from backdrop.ts because region.ts reads that one, and the data scripts read region.ts
// in plain Node, where the build flags used here do not exist.

/** The two archives, each one file for the whole country: `<name>-za.pmtiles`. */
export const BACKDROP_ARCHIVES = ['backdrop', 'backdrop-relief'] as const;

/**
 * Where a backdrop archive lives. The Android app carries both files inside itself (unlike a
 * region's); the published website reads them from their public address, like every archive.
 */
export const backdropArchiveUrl = (name: (typeof BACKDROP_ARCHIVES)[number], base: string) =>
  REMOTE_TILES && !NATIVE ? countryFileUrl(name) : `${base}/tiles/${name}-za.pmtiles`;

/**
 * OpenStreetMap's credit. Every source that names OpenStreetMap builds its credit from this exact
 * string: MapLibre drops a credit only when another one contains it, letter for letter.
 */
export const ATTRIBUTION_OSM = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

export function backdropSources(base: string): Record<string, SourceSpecification> {
  return {
    backdrop: {
      type: 'vector',
      url: `pmtiles://${backdropArchiveUrl('backdrop', base)}`,
      // Built zoom 0-9: past it MapLibre draws the zoom-9 tiles larger.
      maxzoom: 9,
      attribution: ATTRIBUTION_OSM
    },
    'backdrop-relief': {
      type: 'raster',
      url: `pmtiles://${backdropArchiveUrl('backdrop-relief', base)}`,
      tileSize: 256,
      maxzoom: 8,
      attribution: ATTRIBUTION_OSM
    }
  };
}
