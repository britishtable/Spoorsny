import { test, expect } from '@playwright/test';

test('the published build draws the country and a region from tiles.spoorsny.app', async ({ page }) => {
  test.setTimeout(120_000);
  const answered: { file: string; status: number }[] = [];
  const failed: string[] = [];
  const fromTheSite: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.hostname === 'localhost' && u.pathname.endsWith('.pmtiles')) fromTheSite.push(u.pathname);
  });
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.hostname === 'tiles.spoorsny.app') answered.push({ file: u.pathname, status: r.status() });
  });
  page.on('requestfailed', (r) => {
    // A tile no longer wanted once the camera moves is cancelled, not broken.
    if (r.url().includes('.pmtiles') && r.failure()?.errorText !== 'net::ERR_ABORTED') failed.push(`${r.url()} ${r.failure()?.errorText}`);
  });

  await page.goto('');
  const mapEl = page.locator('[data-testid="map"][data-map-ready="true"]');
  await expect(mapEl).toBeAttached({ timeout: 30_000 });
  await expect.poll(() => answered.some((a) => a.file.startsWith('/backdrop-za.')), { timeout: 30_000 }).toBe(true);

  // Table Mountain, close enough for paths: features must come out, not only bytes go in.
  await page.evaluate(() => {
    const el = document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };
    el.__maplibreMap!.jumpTo({ center: [18.41, -33.965], zoom: 13 });
  });
  const features = (source: string) =>
    page.evaluate((id) => {
      const el = document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };
      const map = el.__maplibreMap!;
      return map.queryRenderedFeatures().filter((f) => f.source === id).length;
    }, source);
  for (const source of ['trails', 'contours']) {
    await expect.poll(() => features(source), { timeout: 45_000, message: source }).toBeGreaterThan(0);
  }

  for (const name of ['backdrop-za', 'backdrop-relief-za', 'trails-cape-town', 'contours-cape-town', 'hillshade-cape-town']) {
    expect(answered.filter((a) => a.file.startsWith(`/${name}.`)).length, name).toBeGreaterThan(0);
  }
  expect(answered.filter((a) => a.status !== 206)).toEqual([]);
  expect(failed).toEqual([]);
  expect(fromTheSite).toEqual([]);
});
