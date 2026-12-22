import type { ExpressionSpecification } from 'maplibre-gl';
import type { ZoomBand } from './tap-pick';

/**
 * The zoom bands' opacity curves. Types only and no JSON, so anything (an e2e spec, area-style,
 * pin-layers) can import them without pulling in the style and its tile manifest.
 */

/** The zooms where the mid and close bands begin (tap-pick's zoomBand). */
export const BAND_ZOOM = { mid: 11, close: 14 } as const;

/** How far below a boundary the ease into the next band starts, so a band is in full from its own first zoom. */
const BAND_EASE = 0.5;

/** A kind's opacity where its band does not emphasise it, as a share of its full strength. */
export const BAND_FAINT = 0.35;

/**
 * One opacity for each zoom band, eased over the half zoom below each boundary. The values may read
 * feature or feature-state: ['zoom'] may only be the input of a top-level interpolate, so they sit
 * in its stops.
 */
export function bandCurve(
  out: number | ExpressionSpecification,
  mid: number | ExpressionSpecification,
  close: number | ExpressionSpecification
): ExpressionSpecification {
  return [
    'interpolate', ['linear'], ['zoom'],
    BAND_ZOOM.mid - BAND_EASE, out,
    BAND_ZOOM.mid, mid,
    BAND_ZOOM.close - BAND_EASE, mid,
    BAND_ZOOM.close, close
  ];
}

/** `strong` in the named bands, `faint` in the others. */
export function bandOpacity(strong: number, faint: number, emphasisedIn: ZoomBand[]): ExpressionSpecification {
  const value = (band: ZoomBand) => (emphasisedIn.includes(band) ? strong : faint);
  return bandCurve(value('out'), value('mid'), value('close'));
}
