import { test, expect, type Page } from '@playwright/test';

// On the mapped Pells Hut - Perry Refuge path, and Perry Refuge itself (data/landmarks-hex-river.json).
const ON_PATH = { longitude: 19.322337, latitude: -33.492211, accuracy: 8 };
const OFF_PATH = { longitude: 19.322337, latitude: -33.492211 - 600 / 110_900, accuracy: 8 };
const PERRY = { kind: 'point', name: 'Perry Refuge', lon: 19.38486, lat: -33.49599 };

/** Opens the Hex with Navigate here already running to Perry Refuge, as after a restart. */
async function guideToPerry(page: Page) {
  await page.addInitScript((g) => {
    localStorage.setItem('kaapspoor.region', 'hex-river');
    localStorage.setItem('kaapspoor.guidance', JSON.stringify(g));
  }, PERRY);
  await page.goto('', { waitUntil: 'networkidle' });
}

/** The bases of the guide source's features, read off the map. */
const guideBases = (page: Page) =>
  page.evaluate(async () => {
    const el = document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };
    const src = el?.__maplibreMap?.getSource('guide') as import('maplibre-gl').GeoJSONSource | undefined;
    const data = (await src?.getData()) as { features?: { properties: { basis: string } }[] } | undefined;
    return (data?.features ?? []).map((f) => f.properties.basis);
  });

test.describe('Navigate here along the network', () => {
  test.beforeEach(async ({ context }) => {
    await context.grantPermissions(['geolocation']);
  });

  test('on the path: the walk along the lines, with the straight distance beside it', { tag: '@core' }, async ({ context, page }) => {
    await context.setGeolocation(ON_PATH);
    await guideToPerry(page);
    const strip = page.getByRole('status').filter({ hasText: 'Perry Refuge' });
    await expect(strip).toContainText('km to walk', { timeout: 20_000 });
    await expect(strip).toContainText('straight');
    await expect.poll(() => guideBases(page), { timeout: 20_000 }).toEqual(expect.arrayContaining(['osm']));
  });

  test('600 m off every line: how far to rejoin it', async ({ context, page }) => {
    await context.setGeolocation(OFF_PATH);
    await guideToPerry(page);
    const strip = page.getByRole('status').filter({ hasText: 'Perry Refuge' });
    await expect(strip).toContainText('Off the line:', { timeout: 20_000 });
    await expect.poll(() => guideBases(page), { timeout: 20_000 }).toContain('straight');
  });

  test('before the network has loaded, guidance is straight and nothing breaks', async ({ context, page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/network-hex-river.geojson', (r) => r.abort());
    await context.setGeolocation(ON_PATH);
    await guideToPerry(page);
    const strip = page.getByRole('status').filter({ hasText: 'Perry Refuge' });
    await expect(strip).toContainText(/\d+(\.\d)? k?m \d+° true/, { timeout: 20_000 });
    await expect(strip).not.toContainText('km to walk');
    expect(errors).toEqual([]);
  });
});

test('a compass reading puts a cone on the dot', async ({ context, page }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation(ON_PATH);
  await guideToPerry(page);
  await expect(page.getByRole('status').filter({ hasText: 'Perry Refuge' })).toContainText('km to walk', { timeout: 20_000 });
  const cones = () =>
    page.evaluate((alpha) => {
      const e = new Event('deviceorientationabsolute');
      Object.assign(e, { alpha, absolute: true });
      window.dispatchEvent(e);
      const el = document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };
      const map = el.__maplibreMap!;
      return map.getLayer('position-facing') ? map.queryRenderedFeatures(undefined, { layers: ['position-facing'] }).length : -1;
    }, 0);
  await expect.poll(cones, { timeout: 20_000 }).toBeGreaterThan(0);
});

test('landmarks are drawn as icons, with no image missing', async ({ page }) => {
  const warnings: string[] = [];
  page.on('console', (m) => { if (/could not be loaded|image .* missing/i.test(m.text())) warnings.push(m.text()); });
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'hex-river'));
  await page.goto('', { waitUntil: 'networkidle' });
  const icons = () =>
    page.evaluate(() => {
      const el = document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };
      const map = el.__maplibreMap!;
      if (map.getZoom() < 13 || map.isMoving()) map.jumpTo({ center: [19.38486, -33.49599], zoom: 14 });
      return map.hasImage('lm-hut') ? map.queryRenderedFeatures(undefined, { layers: ['pois-hut-dot', 'peaks-dot'] }).length : 0;
    });
  await expect.poll(icons, { timeout: 30_000 }).toBeGreaterThan(0);
  expect(warnings).toEqual([]);
});
