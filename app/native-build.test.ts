import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve, join } from 'node:path';

// Guarded like build-output.test.ts: asserts only on a machine that has run
// `npm run build:native` (and `npm run build` for the last test).
const native = resolve(process.cwd(), 'build-native');
const web = resolve(process.cwd(), 'build');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

describe('the native build', () => {
  it('is a single page app with the bundled content', () => {
    if (!existsSync(native)) return;
    for (const f of ['index.html', 'data/routes-index.json', 'data/tile-regions.json']) {
      expect(existsSync(resolve(native, f)), f).toBe(true);
    }
  });

  it("carries the map of the country and no region's map: those are read from the site, or downloaded", () => {
    if (!existsSync(native)) return;
    const maps = files(native).filter((f) => f.endsWith('.pmtiles')).map((f) => f.slice(native.length + 1).replace(/\\/g, '/'));
    expect(maps.sort()).toEqual(['tiles/backdrop-relief-za.pmtiles', 'tiles/backdrop-za.pmtiles']);
    expect(maps.filter((f) => /-(cape-town|hex-river|cape-winelands|cederberg|overberg|garden-route|little-karoo|magaliesberg|drakensberg-north|drakensberg-south|mpumalanga-escarpment|amathole|west-coast|groot-winterhoek|golden-gate|durban|nelson-mandela-bay|magoebaskloof|kzn-midlands|kzn-south-coast|wild-coast|pondoland|baviaanskloof|soutpansberg)\.pmtiles$/.test(f))).toEqual([]);
    // Whole, not stubs: with no signal they are the only map there is.
    for (const f of maps) expect(statSync(resolve(native, f)).size, f).toBeGreaterThan(1024 * 1024);
  });

  it('carries no source maps: they go to Sentry, never into the APK', () => {
    if (!existsSync(native)) return;
    expect(files(native).filter((f) => f.endsWith('.map'))).toEqual([]);
  });

  it('has no route editor and no prerendered route pages', () => {
    if (!existsSync(native)) return;
    expect(existsSync(resolve(native, 'draw'))).toBe(false);
    expect(existsSync(resolve(native, 'route'))).toBe(false);
  });

  it('does not carry a developer server address', () => {
    if (!existsSync(native)) return;
    const hits = files(resolve(native, '_app')).filter((f) =>
      readFileSync(f, 'utf-8').includes('localhost:8080')
    );
    expect(hits).toEqual([]);
  });
});

describe('the web build', () => {
  it('has no Capacitor in it', () => {
    if (!existsSync(web)) return;
    const hits = files(resolve(web, '_app')).filter((f) =>
      readFileSync(f, 'utf-8').includes('registerPlugin')
    );
    expect(hits).toEqual([]);
  });
});
