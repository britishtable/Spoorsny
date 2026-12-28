/**
 * A hike's map as one picture: the look of the small map on an opened hike (LocatorMap), drawn once on
 * a map nobody sees, read back, and taken away again. It draws the line it is given and nothing else
 * of the hiker's: whoever calls it gives the line as friends get it, never the phone's own track.
 */
import { base } from '$app/paths';
import { get } from 'svelte/store';
import {
  addProtocol, removeProtocol, setWorkerUrl, Map as MapLibreMap,
  type LineLayerSpecification, type StyleSpecification
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { NATIVE } from '$lib/native/flag';
import { myTrackLayers } from '$lib/tracks/layer';
import { currentRegion, regionAt, regionContaining, type Region } from './region';
import { buildStyle, SHIPPED_BASEMAP } from './style';
import { createTileProtocol, releaseProtocol, releaseRegion } from './tiles';

export const PICTURE = { width: 960, height: 720 } as const;
/** The server takes no more than this. */
export const PICTURE_MAX_BYTES = 1_000_000;
/**
 * How large the map draws its lines and names: 1 gives a map 960 wide, 2 a map 480 wide at twice the
 * detail, so everything on it comes out twice the size in the same picture.
 */
const SCALE = 1;
/** Room around the line, clear of the credit in the corner. */
const MARGIN = 72;
/** As close as the small map goes. */
const MAX_ZOOM = 15;
const CREDIT = '© OpenStreetMap';
/** All of it: the map, the line and the reading back. A slower map is left for another time. */
export const TIME_LIMIT_MS = 30_000;

/**
 * This map's own name for the tile protocol. A map on screen has registered `pmtiles`, and taking that
 * name away when this one is done would leave the hiker's map with no tiles.
 */
const SCHEME = 'pmtiles-picture';

type Line = [number, number][][];
export type Bounds = [[number, number], [number, number]];

const drawable = (line: Line): Line => line.filter((run) => run.length > 1);

/** The box round the whole line; null for a line with nothing to draw. */
export function boundsOf(line: Line): Bounds | null {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of drawable(line).flat()) {
    w = Math.min(w, lon); e = Math.max(e, lon);
    s = Math.min(s, lat); n = Math.max(n, lat);
  }
  return w === Infinity ? null : [[w, s], [e, n]];
}

/** The region whose map shows the line: that of its middle, else that of the first point in one. */
export function regionOf(line: Line, [[w, s], [e, n]]: Bounds): Region {
  const middle = regionContaining((w + e) / 2, (s + n) / 2);
  if (middle) return middle;
  for (const [lon, lat] of line.flat()) {
    const r = regionContaining(lon, lat);
    if (r) return r;
  }
  return regionAt({ lon: w, lat: s });
}

/** What other maps add to the style for the hiker alone, their own trip above all: never in a picture others see. */
const NOT_IN_PICTURE = new Set(['trip', 'route-lines', 'landmarks']);

/** The app's map style without the hiker's own layers, reading its tiles under this map's own protocol. */
export function pictureStyle(style: StyleSpecification): StyleSpecification {
  const sources = Object.fromEntries(
    Object.entries(style.sources)
      .filter(([id]) => !NOT_IN_PICTURE.has(id))
      .map(([id, s]) => [
        id,
        'url' in s && typeof s.url === 'string' ? { ...s, url: s.url.replace(/^pmtiles:/, `${SCHEME}:`) } : s
      ])
  ) as StyleSpecification['sources'];
  const layers = style.layers.filter((l) => !('source' in l && typeof l.source === 'string' && NOT_IN_PICTURE.has(l.source)));
  return { ...style, sources, layers };
}

/**
 * Whether what was drawn is no map: nearly all of it one colour. Asked before the line is added, which
 * would hide that. `data` is RGBA; colours a hair apart count as one.
 */
export function isBlank(data: Uint8ClampedArray): boolean {
  const seen = new Map<number, number>();
  let looked = 0;
  // Every seventh pixel is plenty, and falls out of step with any grid on the map.
  for (let i = 0; i < data.length; i += 28) {
    const colour = data[i + 3] === 0 ? -1 : ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
    seen.set(colour, (seen.get(colour) ?? 0) + 1);
    looked++;
  }
  return looked === 0 || Math.max(...seen.values()) / looked > 0.985;
}

/** The credit the map's licence asks for, in the picture itself, on a pale backing that reads on any map. */
function drawCredit(ctx: CanvasRenderingContext2D): void {
  ctx.font = '600 22px "Open Sans", Roboto, system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  const h = 36;
  const w = Math.ceil(ctx.measureText(CREDIT).width) + 24;
  const x = PICTURE.width - w - 12;
  const y = PICTURE.height - h - 12;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 8);
  ctx.fill();
  ctx.fillStyle = '#22302a';
  ctx.fillText(CREDIT, x + 12, y + h / 2 + 1);
}

const encode = (canvas: HTMLCanvasElement, type: string, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

/** WebP, or JPEG where the browser cannot write WebP; null when neither comes out small enough. */
async function toFile(canvas: HTMLCanvasElement): Promise<Blob | null> {
  for (const [type, quality] of [['image/webp', 0.85], ['image/jpeg', 0.85], ['image/jpeg', 0.6]] as const) {
    const blob = await encode(canvas, type, quality);
    // Asked for a type it cannot write, a browser gives a PNG.
    if (blob && blob.type === type && blob.size > 0 && blob.size <= PICTURE_MAX_BYTES) return blob;
  }
  return null;
}

/** One map at a time: each holds a WebGL context, and a phone has few. */
let drawing = false;

/**
 * The line on its map as a WebP or JPEG of 960 by 720. Null, and never a throw, when it could not be
 * drawn whole: a tile did not come, it took too long, the page went out of sight, or `signal` stopped it.
 */
export async function drawMapPicture(line: Line, opts: { signal?: AbortSignal } = {}): Promise<Blob | null> {
  const bounds = boundsOf(line);
  if (!bounds || drawing || opts.signal?.aborted || document.visibilityState !== 'visible') return null;
  drawing = true;
  const region = regionOf(line, bounds);
  const protocol = createTileProtocol();
  const box = document.createElement('div');
  // On the page, or the map has no size and is never painted; off its edge, so it is never seen.
  box.setAttribute('aria-hidden', 'true');
  box.inert = true;
  box.style.cssText =
    `position:fixed;left:-${PICTURE.width * 2}px;top:0;width:${PICTURE.width / SCALE}px;height:${PICTURE.height / SCALE}px;` +
    'overflow:hidden;pointer-events:none;contain:strict';
  let map: MapLibreMap | undefined;
  let giveUp: () => void = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const onHidden = () => { if (document.visibilityState !== 'visible') giveUp(); };
  try {
    // One failed tile, the time limit, or the page going away ends it wherever it has got to.
    const failed = new Promise<null>((resolve) => (giveUp = () => resolve(null)));
    timer = setTimeout(giveUp, TIME_LIMIT_MS);
    opts.signal?.addEventListener('abort', giveUp, { once: true });
    document.addEventListener('visibilitychange', onHidden);

    setWorkerUrl(`${base}/maplibre/maplibre-gl-worker.mjs`);
    addProtocol(SCHEME, async (params, abort) => {
      const answer = await protocol.tilev4({ ...params, url: params.url.replace(`${SCHEME}:`, 'pmtiles:') }, abort);
      // An archive's own description names its tiles by the usual protocol: they are this map's too.
      const data = answer.data as { tiles?: string[] } | null;
      return data && Array.isArray(data.tiles)
        ? { ...answer, data: { ...data, tiles: data.tiles.map((t) => t.replace(/^pmtiles:/, `${SCHEME}:`)) } }
        : answer;
    });
    document.body.append(box);
    map = new MapLibreMap({
      container: box,
      style: pictureStyle(buildStyle(SHIPPED_BASEMAP, base, region)),
      bounds,
      fitBoundsOptions: { padding: MARGIN / SCALE, maxZoom: MAX_ZOOM },
      interactive: false,
      attributionControl: false,
      trackResize: false,
      // Labels at full strength in the frame that is read, not part-way through appearing.
      fadeDuration: 0,
      pixelRatio: SCALE,
      // The frame stays readable after it is painted.
      canvasContextAttributes: { preserveDrawingBuffer: true }
    });
    const m = map;
    m.on('error', giveUp);
    m.on('webglcontextlost', giveUp);
    /** The map has nothing more to load or paint. */
    const settled = () => Promise.race([failed, new Promise<true>((resolve) => void m.once('idle', () => resolve(true)))]);

    const canvas = document.createElement('canvas');
    canvas.width = PICTURE.width;
    canvas.height = PICTURE.height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    const read = () => ctx.drawImage(m.getCanvas(), 0, 0, PICTURE.width, PICTURE.height);

    if (!(await settled()) || !m.areTilesLoaded()) return null;
    read();
    if (isBlank(ctx.getImageData(0, 0, PICTURE.width, PICTURE.height).data)) return null;

    const [casing, stroke] = myTrackLayers() as LineLayerSpecification[];
    const round = { 'line-cap': 'round', 'line-join': 'round' } as const;
    m.addSource('walk', {
      type: 'geojson',
      data: { type: 'Feature', geometry: { type: 'MultiLineString', coordinates: drawable(line) }, properties: {} }
    });
    m.addLayer({ id: 'walk-casing', type: 'line', source: 'walk', layout: round, paint: casing.paint });
    m.addLayer({ id: 'walk', type: 'line', source: 'walk', layout: round, paint: stroke.paint });
    if (!(await settled()) || !m.areTilesLoaded()) return null;
    read();
    drawCredit(ctx);
    return await toFile(canvas);
  } catch {
    // No WebGL, or a browser that would not have it: there is no picture today.
    return null;
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', giveUp);
    document.removeEventListener('visibilitychange', onHidden);
    try { map?.remove(); } catch { /* never finished starting */ }
    box.remove();
    removeProtocol(SCHEME);
    releaseProtocol(protocol);
    // On the phone a downloaded region is read whole into memory: let it go unless the map is on it.
    if (NATIVE && region.id !== get(currentRegion).id) releaseRegion(region.id);
    drawing = false;
  }
}
