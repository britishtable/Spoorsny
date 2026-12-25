import { test, expect, type Page } from '@playwright/test';
import { turnOn3D } from './helpers';

// Each region's map is drawn on a sparse map of the whole country (src/lib/map/backdrop.ts).
// These read the real MapLibre map, since pixels are not queryable.

const REGIONS = {
  'cape-town': { west: 18.27, south: -34.37, east: 18.51, north: -33.89 },
  'hex-river': { west: 19.15, south: -33.75, east: 20.1, north: -33.1 },
  'cape-winelands': { west: 18.78, south: -34.15, east: 19.3, north: -33.5 },
  cederberg: { west: 18.93, south: -32.72, east: 19.45, north: -32.1 },
  overberg: { west: 18.78, south: -34.62, east: 19.7, north: -34.15 }
} as const;
type RegionId = keyof typeof REGIONS;

// Every test waits for the map to settle after each move, and a region change loads a whole region's
// tiles: more than the default 30 s for a test when the machine is busy, as the multi-day specs allow.
test.describe.configure({ timeout: 90_000 });
const BACKDROP = { west: 14, south: -37, east: 35.5, north: -20.5 };

async function ready(page: Page): Promise<void> {
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
}

async function openIn(page: Page, region: RegionId): Promise<void> {
  await page.addInitScript((id) => localStorage.setItem('kaapspoor.region', id), region);
  await page.goto('');
  await ready(page);
}

/** Runs in the page with the map, once it has stopped moving and loading. */
async function onMap<T, A>(page: Page, fn: (map: import('maplibre-gl').Map, arg: A) => T, arg: A): Promise<T> {
  await page.evaluate(async () => {
    const el = document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };
    const map = el.__maplibreMap!;
    // Settled is loaded and still on two looks a quarter second apart: 'idle' alone can hang. Not
    // settled in 40 s, it fails saying which sources still have tiles loading, rather than hanging.
    await new Promise<void>((resolve, reject) => {
      let still = 0;
      const since = Date.now();
      const look = setInterval(() => {
        still = map.loaded() && !map.isMoving() ? still + 1 : 0;
        if (still >= 2) { clearInterval(look); resolve(); }
        else if (Date.now() - since > 40_000) {
          clearInterval(look);
          const style = (map as unknown as { style: { sourceCaches?: Record<string, { loaded(): boolean; _tiles: Record<string, { state: string }> }>; tileManagers?: Record<string, { loaded(): boolean; _tiles: Record<string, { state: string }> }> } }).style;
          const caches = style.sourceCaches ?? style.tileManagers ?? {};
          const notLoaded = Object.entries(caches).filter(([, c]) => !c.loaded()).map(([id, c]) => `${id}: ${Object.values(c._tiles).map((t) => t.state).join(',')}`);
          reject(new Error(`The map did not settle in 40 s: loaded=${map.loaded()} moving=${map.isMoving()} styleLoaded=${map.isStyleLoaded()} tiles=${map.areTilesLoaded()} sources=[${notLoaded.join(' | ')}] same=${(document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap?: unknown }).__maplibreMap === map}`));
        }
      }, 250);
    });
  });
  return page.evaluate(
    ([source, a]) => {
      const el = document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };
      return new Function('map', 'arg', `return (${source})(map, arg)`)(el.__maplibreMap!, a);
    },
    [fn.toString(), arg] as const
  ) as Promise<T>;
}

const jump = (page: Page, lon: number, lat: number, zoom: number) =>
  onMap(page, (map, [x, y, z]) => { map.jumpTo({ center: [x, y], zoom: z }); }, [lon, lat, zoom] as const);

test.describe('the country backdrop', () => {
  test('the map can be moved out of the region and over the country', { tag: '@core' }, async ({ page }) => {
    await openIn(page, 'cape-town');
    await jump(page, 28.0, -26.2, 6);
    const seen = await onMap(page, (map) => ({
      lon: map.getCenter().lng, lat: map.getCenter().lat,
      trunk: map.queryRenderedFeatures({ layers: ['backdrop-roads-trunk'] }).length,
      cities: map.queryRenderedFeatures({ layers: ['backdrop-cities'] }).map((f) => f.properties.name)
    }), null);
    expect(seen.lon).toBeCloseTo(28.0, 2);
    expect(seen.lat).toBeCloseTo(-26.2, 2);
    expect(seen.trunk).toBeGreaterThan(0);
    expect(seen.cities).toContain('Johannesburg');
  });

  test('the map cannot leave the country', async ({ page }) => {
    await openIn(page, 'cape-town');
    await jump(page, 50, 10, 5);
    const c = await onMap(page, (map) => ({ lon: map.getCenter().lng, lat: map.getCenter().lat }), null);
    expect(c.lon).toBeGreaterThanOrEqual(BACKDROP.west);
    expect(c.lon).toBeLessThanOrEqual(BACKDROP.east);
    expect(c.lat).toBeGreaterThanOrEqual(BACKDROP.south);
    expect(c.lat).toBeLessThanOrEqual(BACKDROP.north);
  });

  test('the whole country can be seen at once', async ({ page }) => {
    await openIn(page, 'cape-town');
    await onMap(page, (map) => { map.fitBounds([[16.4, -34.9], [32.9, -22.1]], { animate: false }); }, null);
    const b = await onMap(page, (map) => {
      const v = map.getBounds();
      return { west: v.getWest(), south: v.getSouth(), east: v.getEast(), north: v.getNorth() };
    }, null);
    // To a millionth of a degree: the fit lands on the box to floating-point error.
    expect(b.west).toBeLessThanOrEqual(16.4 + 1e-6);
    expect(b.east).toBeGreaterThanOrEqual(32.9 - 1e-6);
    expect(b.south).toBeLessThanOrEqual(-34.9 + 1e-6);
    expect(b.north).toBeGreaterThanOrEqual(-22.1 - 1e-6);
  });

  for (const [name, size] of [['a phone', { width: 360, height: 640 }], ['a desktop', { width: 1280, height: 800 }]] as const) {
    for (const region of Object.keys(REGIONS) as RegionId[]) {
      test(`${region} opens on its own detail, on ${name}`, async ({ page }) => {
        await page.setViewportSize(size);
        await openIn(page, region);
        const seen = await onMap(page, (map) => ({
          zoom: map.getZoom(),
          own: map.queryRenderedFeatures().filter((f) => f.source === 'trails').length
        }), null);
        // Below 9 a region has no floor and none of its own layers: it would open on bare backdrop.
        expect(seen.zoom).toBeGreaterThanOrEqual(9);
        expect(seen.own).toBeGreaterThan(0);
      });
    }
  }

  for (const region of Object.keys(REGIONS) as RegionId[]) {
    test(`nothing of ${region} is drawn past its box`, async ({ page }) => {
      // Twelve camera moves, each waited on until the map is still: slow when many browsers share the machine.
      test.setTimeout(180_000);
      await openIn(page, region);
      const box = REGIONS[region];
      const mid = { lon: (box.west + box.east) / 2, lat: (box.south + box.north) / 2 };
      const edges = [
        { side: 'west', lon: box.west, lat: mid.lat },
        { side: 'east', lon: box.east, lat: mid.lat },
        { side: 'south', lon: mid.lon, lat: box.south },
        { side: 'north', lon: mid.lon, lat: box.north }
      ];
      for (const zoom of [9.5, 12, 14]) {
        for (const edge of edges) {
          await jump(page, edge.lon, edge.lat, zoom);
          // Everything rendered from the region's archives, by how far its nearest vertex lies
          // outside the box. The archives are cut at the box, so none may be past it.
          const worst = await onMap(page, (map, b) => {
            let far = 0;
            const walk = (c: unknown): void => {
              const a = c as number[] | unknown[];
              if (typeof a[0] === 'number') {
                const [x, y] = a as number[];
                far = Math.max(far, b.west - x, x - b.east, b.south - y, y - b.north);
              } else for (const part of a) walk(part);
            };
            for (const f of map.queryRenderedFeatures()) {
              if (f.source !== 'trails' && f.source !== 'contours') continue;
              walk((f.geometry as { coordinates: unknown }).coordinates);
            }
            return far;
          }, box);
          // A vertex is stored to a tile unit: 0.002 degrees is well over one at zoom 9.
          expect(worst, `${edge.side} edge at zoom ${zoom}`).toBeLessThan(0.002);
        }
      }
    });
  }

  test('a town inside the region on screen is named once, by the region', async ({ page }) => {
    await openIn(page, 'hex-river');
    // Worcester and Ceres are both inside the Hex River box.
    await jump(page, 19.45, -33.5, 10.5);
    const names = await onMap(page, (map) => ({
      backdrop: map.queryRenderedFeatures({ layers: ['backdrop-towns', 'backdrop-cities'] }).map((f) => f.properties.name),
      region: map.queryRenderedFeatures({ layers: ['places-settlement'] }).map((f) => f.properties.name)
    }), null);
    expect(names.region.length).toBeGreaterThan(0);
    for (const n of names.region) expect(names.backdrop, n).not.toContain(n);
  });
});

// Only one region's detail is loaded at a time, so moving the map is what changes region.
test.describe('changing region by moving the map', () => {
  const chip = (page: Page) => page.getByRole('button', { name: /^Region: / });

  test('resting in another region brings it up, and the camera stays where it was put', { tag: '@core' }, async ({ page }) => {
    await openIn(page, 'cape-town');
    await onMap(page, (map) => { (window as unknown as { __backdrop: unknown }).__backdrop = map.getSource('backdrop'); }, null);
    // Inside Hex River only, close in.
    await jump(page, 19.6, -33.4, 11);
    await expect(chip(page)).toHaveAccessibleName('Region: Hex River');
    await ready(page);
    const seen = await onMap(page, (map) => ({
      lon: map.getCenter().lng, lat: map.getCenter().lat, zoom: map.getZoom(),
      trails: map.queryRenderedFeatures().filter((f) => f.source === 'trails').length,
      sameBackdrop: map.getSource('backdrop') === (window as unknown as { __backdrop: unknown }).__backdrop,
      pins: !!map.getLayer('pins'),
      stored: localStorage.getItem('kaapspoor.region')
    }), null);
    expect(seen.lon).toBeCloseTo(19.6, 3);
    expect(seen.lat).toBeCloseTo(-33.4, 3);
    expect(seen.zoom).toBeCloseTo(11, 3);
    // Hex River's own map is the one drawn.
    expect(seen.trails).toBeGreaterThan(0);
    // The country under it was never taken down, so nothing flashed.
    expect(seen.sameBackdrop).toBe(true);
    // Everything the map adds for itself is back on the new style.
    expect(seen.pins).toBe(true);
    expect(seen.stored).toBe('hex-river');
  });

  test('with the map in 3D, moving into another region brings up its ground without an error', async ({ page }) => {
    // Read straight from the map: tilted over ground still loading, it is slow to call itself settled.
    type Held = HTMLElement & { __maplibreMap: import('maplibre-gl').Map };
    const ground = () => page.evaluate(() => {
      const map = (document.querySelector('[data-testid="map"]') as Held).__maplibreMap;
      return (map.getTerrain() ? (map.getStyle().sources.terrain as { url?: string } | undefined)?.url : null) ?? null;
    });
    // Ground drawn without a graphics card is slow, and slower beside other tests: twelve
    // runs four at a time took 7 to 31 seconds to come ready, every one without an error.
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await openIn(page, 'cape-town');
    await turnOn3D(page);
    await expect.poll(ground, { timeout: 60_000 }).toContain('terrain-cape-town');
    await page.evaluate(() => (document.querySelector('[data-testid="map"]') as Held).__maplibreMap.jumpTo({ center: [19.6, -33.4], zoom: 11 }));
    await expect(chip(page)).toHaveAccessibleName('Region: Hex River', { timeout: 60_000 });
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 90_000 });
    await expect.poll(ground, { timeout: 60_000 }).toContain('terrain-hex-river');
    const seen = await page.evaluate(() => {
      const map = (document.querySelector('[data-testid="map"]') as Held).__maplibreMap;
      return { lon: map.getCenter().lng, zoom: map.getZoom() };
    });
    expect(seen.lon).toBeCloseTo(19.6, 3);
    expect(seen.zoom).toBeCloseTo(11, 3);
    await page.waitForTimeout(1500);
    expect(errors).toEqual([]);
  });

  test('closing a route while the map rests in another region brings that region up, with no further move', async ({ page }) => {
    // Found in review: the region is held while a route is open, and when the route closed
    // only an accident looked again (an unrelated effect resized the map on every change of
    // selection). Without it the map sat on the bare country view until it was next moved.
    await openIn(page, 'cape-town');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByRole('combobox', { name: 'Search' }).fill('Kasteelspoort path (KP)');
    await page.getByRole('option', { name: 'Kasteelspoort path (KP)' }).first().click();
    // Waited on by the preview's own Loading line, not a clock: it reads the route's file meanwhile.
    await expect(page.getByTestId('preview-loading').or(page.getByTestId('preview-body'))).toBeVisible();
    await expect(page.getByTestId('preview-loading')).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByTestId('preview-body')).toBeVisible();
    await jump(page, 19.6, -33.4, 11);
    await onMap(page, () => null, null);
    // The route is open: a glance at the Hex River changes nothing.
    await expect(chip(page)).toHaveAccessibleName('Region: Cape Town');
    await page.getByRole('button', { name: 'Close preview' }).click();
    await expect(chip(page)).toHaveAccessibleName('Region: Hex River');
    await ready(page);
    const seen = await onMap(page, (map) => ({
      lon: map.getCenter().lng, zoom: map.getZoom(),
      trails: map.queryRenderedFeatures().filter((f) => f.source === 'trails').length
    }), null);
    expect(seen.lon).toBeCloseTo(19.6, 3);
    expect(seen.zoom).toBeCloseTo(11, 3);
    expect(seen.trails).toBeGreaterThan(0);
  });

  test('shutting the emergency sheet while the map rests in another region brings that region up', async ({ page }) => {
    // Found in review: the region is held while the sheet is open, and when it shut nothing
    // looked again, so the map sat on the bare country view until it was next moved.
    await openIn(page, 'cape-town');
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('menuitem', { name: 'Emergency' }).click();
    const sheet = page.getByRole('dialog', { name: 'Emergency' });
    await expect(sheet).toBeVisible();
    await jump(page, 19.6, -33.4, 11);
    await onMap(page, () => null, null);
    // The sheet reads its ways out from the region: a glance at the Hex River changes nothing.
    await expect(chip(page)).toHaveAccessibleName('Region: Cape Town');
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(chip(page)).toHaveAccessibleName('Region: Hex River');
    await ready(page);
    const seen = await onMap(page, (map) => ({
      lon: map.getCenter().lng, zoom: map.getZoom(),
      trails: map.queryRenderedFeatures().filter((f) => f.source === 'trails').length
    }), null);
    expect(seen.lon).toBeCloseTo(19.6, 3);
    expect(seen.zoom).toBeCloseTo(11, 3);
    expect(seen.trails).toBeGreaterThan(0);
  });

  test('looking at another region from far out changes nothing', async ({ page }) => {
    await openIn(page, 'cape-town');
    await jump(page, 19.6, -33.4, 8);
    await jump(page, 19.6, -33.41, 8);
    await expect(chip(page)).toHaveAccessibleName('Region: Cape Town');
  });

  test('where two regions overlap, the one already up stays up', async ({ page }) => {
    await openIn(page, 'cape-winelands');
    // 19.2 E is in both the Winelands and Hex River boxes.
    await jump(page, 19.2, -33.6, 12);
    await jump(page, 19.22, -33.6, 12);
    await jump(page, 19.2, -33.6, 12);
    await expect(chip(page)).toHaveAccessibleName('Region: Cape Winelands');
  });

  test('outside every region the last one stays, and the camera is left alone', async ({ page }) => {
    await openIn(page, 'cape-town');
    await jump(page, 22.0, -32.0, 11);
    await expect(chip(page)).toHaveAccessibleName('Region: Cape Town');
    const centre = await onMap(page, (map) => map.getCenter().lng, null);
    expect(centre).toBeCloseTo(22.0, 3);
  });

  test('a region is an outline with its name on the country view, and a tap on it frames it', async ({ page }) => {
    await openIn(page, 'cape-town');
    await jump(page, 19.2, -32.4, 6);
    const at = await onMap(page, (map) => {
      const names = map.queryRenderedFeatures({ layers: ['region-outline-name'] }).map((f) => f.properties.label);
      const p = map.project([19.19, -32.41]);
      return { names, x: p.x, y: p.y };
    }, null);
    expect(at.names).toContain('Cederberg');
    const box = (await page.locator('[data-testid="map"]').boundingBox())!;
    await page.mouse.click(box.x + at.x, box.y + at.y);
    await expect(chip(page)).toHaveAccessibleName('Region: Cederberg');
    await ready(page);
    const seen = await onMap(page, (map) => ({ lon: map.getCenter().lng, lat: map.getCenter().lat, zoom: map.getZoom() }), null);
    expect(seen.zoom).toBeGreaterThanOrEqual(9);
    expect(seen.lon).toBeGreaterThan(REGIONS.cederberg.west);
    expect(seen.lon).toBeLessThan(REGIONS.cederberg.east);
    expect(seen.lat).toBeGreaterThan(REGIONS.cederberg.south);
    expect(seen.lat).toBeLessThan(REGIONS.cederberg.north);
  });

  test('picking a region from the list still frames it', async ({ page }) => {
    await openIn(page, 'cape-town');
    await chip(page).click();
    await page.getByRole('menuitemradio', { name: 'Cederberg' }).click();
    await ready(page);
    const seen = await onMap(page, (map) => ({ lon: map.getCenter().lng, zoom: map.getZoom() }), null);
    expect(seen.lon).toBeGreaterThan(REGIONS.cederberg.west);
    expect(seen.lon).toBeLessThan(REGIONS.cederberg.east);
    expect(seen.zoom).toBeGreaterThanOrEqual(9);
  });

  test("a region's hiking areas are not named on the country view", async ({ page }) => {
    await openIn(page, 'cape-town');
    await jump(page, 24, -29, 5.5);
    const labels = await onMap(page, (map) => map.queryRenderedFeatures({ layers: ['area-label'] }).length, null);
    expect(labels).toBe(0);
  });
});

test.describe('outside the regions', () => {
  const notice = (page: Page) => page.getByText('No detailed map here yet.');

  test('zoomed in outside every region, the map says there is no detailed map', async ({ page }) => {
    await openIn(page, 'cape-town');
    // The Karoo: on the country map, in no region.
    await jump(page, 22.0, -32.0, 9);
    await expect(notice(page)).toHaveCount(0);
    await jump(page, 22.0, -32.0, 12);
    await expect(notice(page)).toBeVisible();
    await expect(notice(page)).toHaveAttribute('role', 'status');
    // The country is still drawn under it.
    const land = await onMap(page, (map) => map.queryRenderedFeatures({ layers: ['backdrop-countries'] }).length, null);
    expect(land).toBeGreaterThan(0);
    await jump(page, 22.0, -32.0, 8);
    await expect(notice(page)).toHaveCount(0);
  });

  test('it says nothing inside a region', async ({ page }) => {
    await openIn(page, 'cape-town');
    await jump(page, 18.41, -33.96, 14);
    await expect(notice(page)).toHaveCount(0);
    // Nor in a region the map has only just moved into.
    await jump(page, 19.6, -33.4, 12);
    await expect(page.getByRole('button', { name: 'Region: Hex River' })).toBeVisible();
    await expect(notice(page)).toHaveCount(0);
  });
});

test.describe('on a phone, coming back out of a hiking area', () => {
  test.use({ viewport: { width: 360, height: 640 } });

  for (const [region, area] of [['cape-winelands', /^Jonkershoek/], ['cape-town', /^Silvermine/]] as const) {
    test(`${region}: the map lands on the region's own detail, not the country view`, async ({ page }) => {
      // Found in review: the fit back to the whole region had no floor, and a region wider
      // than the phone landed under zoom 9, where none of it is drawn.
      await openIn(page, region);
      await page.getByRole('button', { name: 'Hiking areas' }).click().catch(() => {});
      await page.getByRole('button', { name: area }).first().click();
      await expect(page).toHaveURL(/\?area=/);
      await onMap(page, () => null, null);
      // Coming back out moves the camera from the area to the region: waited on by that move ending,
      // not a clock, so the settled view read below is the one it lands on and not the area's.
      await page.evaluate(() => {
        const map = (document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap: import('maplibre-gl').Map }).__maplibreMap;
        const w = window as unknown as { __movedOut?: boolean };
        w.__movedOut = false;
        map.once('moveend', () => { w.__movedOut = true; });
      });
      await page.goBack();
      await expect(page).not.toHaveURL(/\?area=/);
      await page.waitForFunction(() => (window as unknown as { __movedOut?: boolean }).__movedOut === true, null, { timeout: 30_000 });
      const seen = await onMap(page, (map) => ({
        zoom: map.getZoom(),
        own: map.queryRenderedFeatures().filter((f) => f.source === 'trails').length
      }), null);
      expect(seen.zoom).toBeGreaterThanOrEqual(9);
      expect(seen.own).toBeGreaterThan(0);
    });
  }
});
