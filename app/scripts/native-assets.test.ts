import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { missingAssets, nativeEnv, keepOnlyBackdrop, removeSourceMaps, wrongStoreKey } from './native-assets.mjs';

let dir: string;
const MB = 1024 * 1024;

function put(rel: string, bytes = 1) {
  const p = join(dir, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, Buffer.alloc(bytes));
}

// 101 glyph files, the content the app carries, and the list of maps it can download.
function complete() {
  for (let i = 0; i < 101; i++) put(`fonts/Open Sans Regular/${i}.pbf`);
  put('data/tile-regions.json');
  put('data/routes-index.json');
  put('data/route-lines.geojson');
  put('data/network-hex-river.geojson');
  put('data/routes/a.json');
  put('maplibre/maplibre-gl-worker.mjs');
  // The one map the app carries: the sparse map of the country, and its relief.
  put('tiles/backdrop-za.pmtiles', MB);
  put('tiles/backdrop-relief-za.pmtiles', MB);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ks-native-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('missingAssets', () => {
  it("asks for no region's map: the app reads those from the site or from downloaded regions", () => {
    complete();
    expect(missingAssets(dir).filter((m) => m.includes('.pmtiles'))).toEqual([]);
  });

  it.each(['tiles/backdrop-za.pmtiles', 'tiles/backdrop-relief-za.pmtiles'])('names %s when it is absent, or too small to be the real one', (rel) => {
    // Without it the app has no map at all when there is no signal.
    complete();
    rmSync(join(dir, rel));
    expect(missingAssets(dir)).toEqual([expect.stringContaining(rel)]);
    put(rel, MB - 1);
    expect(missingAssets(dir)).toEqual([expect.stringContaining(rel)]);
  });

  it('is empty for a complete folder', () => {
    complete();
    expect(missingAssets(dir)).toEqual([]);
  });

  it.each([
    ['data/tile-regions.json', 'tile-regions.json'],
    ['data/routes-index.json', 'routes-index.json'],
    ['data/route-lines.geojson', 'route-lines.geojson'],
    ['data/network-hex-river.geojson', 'network-hex-river.geojson'],
    ['data/routes/a.json', 'data/routes'],
    ['maplibre/maplibre-gl-worker.mjs', 'maplibre-gl-worker.mjs']
  ])('names %s when it is absent', (rel, name) => {
    complete();
    rmSync(join(dir, rel));
    const missing = missingAssets(dir);
    expect(missing).toHaveLength(1);
    expect(missing[0]).toContain(name);
  });

  it('names the fonts when there are too few', () => {
    complete();
    rmSync(join(dir, 'fonts'), { recursive: true });
    put('fonts/Open Sans Regular/0.pbf');
    const missing = missingAssets(dir);
    expect(missing).toHaveLength(1);
    expect(missing[0]).toContain('fonts');
  });

});

describe('nativeEnv', () => {
  it('points the app at the live server, empties the base path and sets the flag', () => {
    expect(
      nativeEnv({ VITE_API_BASE_URL: 'http://localhost:8080', BASE_PATH: '/KaapSpoor', PATH: 'x' })
    ).toEqual({ VITE_API_BASE_URL: 'https://api.spoorsny.app', BASE_PATH: '', VITE_KS_NATIVE: '1', PATH: 'x' });
  });
});

describe('wrongStoreKey', () => {
  it("lets no key and RevenueCat's public Google key through, and stops a secret one", () => {
    expect(wrongStoreKey({})).toBe(null);
    expect(wrongStoreKey({ VITE_REVENUECAT_ANDROID_KEY: '' })).toBe(null);
    expect(wrongStoreKey({ VITE_REVENUECAT_ANDROID_KEY: ' goog_x' })).toBe(null);
    expect(wrongStoreKey({ VITE_REVENUECAT_ANDROID_KEY: 'appl_x' })).toContain('starts with goog_');
    const secret = wrongStoreKey({ VITE_REVENUECAT_ANDROID_KEY: 'sk_abc' });
    expect(secret).toContain('It is a secret key');
    expect(secret).not.toContain('sk_abc');
  });
});

describe('keepOnlyBackdrop', () => {
  it("leaves the country backdrop in the app's tiles folder and takes every region's map out", () => {
    for (const r of ['cape-town', 'hex-river', 'cape-winelands', 'cederberg', 'overberg', 'garden-route', 'little-karoo', 'magaliesberg', 'drakensberg-north', 'drakensberg-south', 'mpumalanga-escarpment', 'amathole', 'west-coast', 'groot-winterhoek', 'golden-gate', 'durban', 'nelson-mandela-bay', 'magoebaskloof', 'kzn-midlands', 'kzn-south-coast', 'wild-coast', 'pondoland', 'baviaanskloof', 'soutpansberg']) {
      for (const a of ['trails', 'contours', 'hillshade', 'terrain']) put(`tiles/${a}-${r}.pmtiles`);
    }
    put('tiles/backdrop-za.pmtiles');
    put('tiles/backdrop-relief-za.pmtiles');
    put('tiles/README.txt');
    keepOnlyBackdrop(join(dir, 'tiles'));
    expect(readdirSync(join(dir, 'tiles')).sort()).toEqual(['backdrop-relief-za.pmtiles', 'backdrop-za.pmtiles']);
  });

  it('is quiet about a folder that is not there', () => {
    expect(() => keepOnlyBackdrop(join(dir, 'tiles'))).not.toThrow();
  });
});

describe('removeSourceMaps', () => {
  it('deletes every .map file at any depth and nothing else', () => {
    put('_app/immutable/chunks/a.js');
    put('_app/immutable/chunks/a.js.map');
    put('_app/immutable/entry/start.js.map');
    put('index.html');
    const gone = removeSourceMaps(dir);
    expect(gone).toHaveLength(2);
    expect(readdirSync(join(dir, '_app/immutable/chunks'))).toEqual(['a.js']);
    expect(readdirSync(join(dir, '_app/immutable/entry'))).toEqual([]);
    expect(readdirSync(dir).sort()).toEqual(['_app', 'index.html']);
  });

  it('is quiet about a folder that is not there', () => {
    expect(removeSourceMaps(join(dir, 'nothing'))).toEqual([]);
  });
});
