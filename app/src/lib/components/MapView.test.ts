import { render, screen } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The same maplibre-gl mock as LocatorMap.test.ts, cut down: this test asks only
// which controls the map is given. It never fires 'load'.
const flag = vi.hoisted(() => ({ native: false }));
vi.mock('$lib/native/flag', () => ({
  get NATIVE() {
    return flag.native;
  }
}));

const controls: string[] = [];
const styles: { sources: Record<string, { url?: string }> }[] = [];
const bounds: unknown[] = [];
const zooms: number[] = [];
const camera = { zoom: 10, lng: 18.4, lat: -34.0 };
const ground = { on: false };
const calls: string[] = [];
const fits: unknown[] = [];

vi.mock('maplibre-gl', () => {
  class Map {
    addControl(control: { kind: string }) {
      controls.push(control.kind);
      return this;
    }
    on() {
      return this;
    }
    once() {
      return this;
    }
    setMissingStyleImageResolver() {
      return this;
    }
    fitBounds(b: unknown) {
      fits.push(b);
      // A fit leaves the camera on the middle of what it framed.
      const [[w, so], [e, n]] = b as [[number, number], [number, number]];
      camera.lng = (w + e) / 2;
      camera.lat = (so + n) / 2;
      return this;
    }
    getCenter() {
      return { lng: camera.lng, lat: camera.lat };
    }
    setStyle(style: { sources: Record<string, { url?: string }> }) {
      styles.push(style);
      calls.push('setStyle');
      return this;
    }
    setMaxBounds(b: unknown) {
      bounds.push(b);
      return this;
    }
    // What a fit left the camera at, set by a test; zooms the map then asked for.
    getZoom() {
      return camera.zoom;
    }
    setZoom(z: number) {
      zooms.push(z);
      camera.zoom = z;
      return this;
    }
    // The ground a 3D map is drawn on, set by a test; every call that takes it off or puts it on.
    getTerrain() {
      return ground.on ? { source: 'terrain' } : null;
    }
    setTerrain(t: unknown) {
      calls.push(`setTerrain:${t === null ? 'null' : 'on'}`);
      ground.on = t !== null;
      return this;
    }
    remove() {}
  }
  class AttributionControl { kind = 'attribution'; }
  class NavigationControl { kind = 'navigation'; }
  class GeolocateControl { kind = 'geolocate'; }
  class Popup {}
  return {
    Map,
    Popup,
    AttributionControl,
    NavigationControl,
    GeolocateControl,
    addProtocol: vi.fn(),
    removeProtocol: vi.fn(),
    setWorkerUrl: vi.fn()
  };
});

vi.mock('pmtiles', () => {
  class Protocol {
    tile = vi.fn();
    add = vi.fn();
  }
  class PMTiles {}
  return { Protocol, PMTiles };
});

import { get } from 'svelte/store';
import { flushSync } from 'svelte';
import MapView from './MapView.svelte';
import { currentRegion, regionById } from '$lib/map/region';
import { selection, setSelected } from '$lib/map/selection';

// The map measures where its buttons begin; jsdom has no ResizeObserver, and nothing here depends on a size.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

beforeEach(() => {
  controls.length = 0;
  styles.length = 0;
  bounds.length = 0;
  zooms.length = 0;
  camera.zoom = 10;
  ground.on = false;
  calls.length = 0;
  fits.length = 0;
  currentRegion.set(regionById('cape-town'));
  flag.native = false;
});

// Start-up has looked on the phone and found no downloaded region.
async function searched(also: string[] = []) {
  const { configureRegionPacks, checkRegionPack } = await import('$lib/map/region-packs');
  const { currentRegion } = await import('$lib/map/region');
  const { get } = await import('svelte/store');
  const id = get(currentRegion).id;
  const nothing = async () => null;
  configureRegionPacks(
    { exists: nothing, size: nothing, readText: nothing, download: async () => '', remove: async () => {}, toUrl: (u) => u, writeText: async () => {}, removeDir: async () => {}, moveDir: async () => {}, listDir: async () => [] },
    { regions: [id, ...also].map((r) => ({ id: r, bytes: 1, version: 'v', files: [] })) }
  );
  // Start-up looks for every region's copy, not only the one on screen (native/start.ts).
  for (const r of [id, ...also]) await checkRegionPack(r);
}

describe('MapView controls', () => {
  it("has one locate button, the app's own, on the web", () => {
    render(MapView, { entries: [] });
    expect(controls).toEqual(['attribution', 'navigation']);
    expect(screen.getByRole('button', { name: 'Show where I am' })).toBeTruthy();
  });

  it('has the same locate button in the app, which runs the GPS only once tapped', () => {
    flag.native = true;
    render(MapView, { entries: [] });
    expect(controls).toEqual(['attribution', 'navigation']);
    expect(screen.getByRole('button', { name: 'Show where I am' })).toBeTruthy();
  });
});

describe('MapView region switch', () => {
  it("rebuilds the style from the new region's archives, and leaves the camera free across the country", () => {
    render(MapView, { entries: [] });
    currentRegion.set(regionById('hex-river'));
    flushSync();
    expect(styles.at(-1)?.sources.trails.url).toMatch(/trails-hex-river\.pmtiles$/);
    // The camera is held to the country's box from the start, the same for every region:
    // a switch never touches it.
    expect(bounds).toEqual([]);
  });

  it('takes the ground off a 3D map before the style under it changes', () => {
    // A frame drawn with the old style gone and its terrain still set throws inside MapLibre.
    render(MapView, { entries: [] });
    ground.on = true;
    calls.length = 0;
    currentRegion.set(regionById('hex-river'));
    flushSync();
    expect(calls.slice(0, 2)).toEqual(['setTerrain:null', 'setStyle']);
  });

  it('opens a region no further out than where its own map begins', () => {
    // A region too large for a small screen fits below zoom 9, where it is only an outline
    // on the backdrop (the Winelands on a phone measured 8.66).
    render(MapView, { entries: [] });
    camera.zoom = 8.66;
    currentRegion.set(regionById('cape-winelands'));
    flushSync();
    expect(zooms).toEqual([9]);
  });

  it('leaves alone a region that fits at its own zoom or closer', () => {
    render(MapView, { entries: [] });
    camera.zoom = 10.4;
    currentRegion.set(regionById('hex-river'));
    flushSync();
    expect(zooms).toEqual([]);
  });

  it('drops a selection from the region it leaves', () => {
    render(MapView, { entries: [] });
    setSelected('table-mountain--x');
    currentRegion.set(regionById('hex-river'));
    flushSync();
    expect(get(selection).selectedId).toBeNull();
  });

  it("opens a region on its walking area, not its whole tile extent", () => {
    render(MapView, { entries: [] });
    currentRegion.set(regionById('hex-river'));
    flushSync();
    const f = regionById('hex-river').focus!;
    expect(fits.at(-1)).toEqual([[f.west, f.south], [f.east, f.north]]);
  });

  it('says nothing about signal on the website, or in the app while there is a connection', () => {
    render(MapView, { entries: [] });
    expect(screen.queryByText(/needs signal, or a download/)).toBeNull();
    flag.native = true;
    render(MapView, { entries: [] });
    expect(screen.queryByText(/needs signal, or a download/)).toBeNull();
  });

  it('in the app, with no connection and no download, says why the map is empty', async () => {
    flag.native = true;
    await searched();
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(MapView, { entries: [] });
    expect(screen.getByText(/The detailed map of .+ needs signal, or a download in Settings\./)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Downloaded maps' })).toBeTruthy();
    onLine.mockRestore();
  });

  it('with no connection, names the region the map has just moved into and has no copy of', async () => {
    // The country map is in the app, so the map itself stays; only this says what is missing.
    flag.native = true;
    await searched(['hex-river']);
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(MapView, { entries: [] });
    currentRegion.set(regionById('hex-river'));
    flushSync();
    expect(screen.getByRole('status').textContent).toContain('The detailed map of Hex River needs signal, or a download in Settings.');
    onLine.mockRestore();
  });

  it('draws the map again when the signal comes back: a failed first read is never retried on its own', async () => {
    flag.native = true;
    await searched();
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(MapView, { entries: [] });
    const before = styles.length;
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(screen.queryByText(/needs signal, or a download/)).toBeNull());
    expect(styles.length).toBe(before + 1);
    onLine.mockRestore();
  });
});
