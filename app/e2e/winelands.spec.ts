import { test, expect } from '@playwright/test';

const D = process.env.KS_SHOTS;

// A third region: its hiking areas come from the guide's Winelands chapter, one level deeper than Cape Town's.
test('the Cape Winelands open on their hiking areas, and Jonkershoek lists guide and map routes together', { tag: '@core' }, async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'cape-winelands'));
  await page.goto('');
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Hiking areas' })).toBeVisible();
  for (const name of ['Jonkershoek', 'Helderberg', 'Franschhoek', 'Du Toits Kloof']) {
    await expect(page.getByRole('button', { name: new RegExp(`^${name}`) })).toBeVisible();
  }
  // No Cape Town or Cederberg route has come along.
  await expect(page.getByRole('button', { name: /^Silvermine/ })).toHaveCount(0);
  if (D) { await page.waitForTimeout(4000); await page.screenshot({ path: `${D}/wl-areas.png` }); }

  await page.getByRole('button', { name: /^Jonkershoek/ }).click();
  await expect(page).toHaveURL(/\?area=cape-country--winelands--jonkershoek$/);
  await expect(page.getByTestId('route-link').filter({ hasText: 'Victoria Peak' }).first()).toBeVisible();
  await expect(page.getByTestId('route-link').filter({ hasText: 'Panorama Trail' }).first()).toBeVisible();
  if (D) { await page.waitForTimeout(4000); await page.screenshot({ path: `${D}/wl-jonkershoek.png` }); }
});

// The Hex River map and the Winelands map share a strip of Du Toits Kloof.
test("a neighbouring region's wash is not drawn where two maps overlap", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'hex-river'));
  await page.goto('');
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  const drawn = await page.evaluate(async () => {
    type M = { jumpTo(o: object): void; loaded(): boolean; isMoving(): boolean; queryRenderedFeatures(o: object): unknown[] };
    const map = (document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap: M }).__maplibreMap;
    // The south-west corner of the Hex River map, inside the Du Toits Kloof shape.
    map.jumpTo({ center: [19.152, -33.74], zoom: 11 });
    await new Promise<void>((resolve) => {
      let still = 0;
      const look = setInterval(() => {
        still = map.loaded() && !map.isMoving() ? still + 1 : 0;
        if (still >= 2) { clearInterval(look); resolve(); }
      }, 250);
    });
    return map.queryRenderedFeatures({ layers: ['area-fill'] }).length;
  });
  expect(drawn).toBe(0);
});

test('the Winelands map ends where the Overberg begins: the Steenbras routes are only on the Overberg', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'cape-winelands'));
  await page.goto('');
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  await expect(page.getByTestId('route-link').filter({ hasText: 'Gantouwpas' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Overberg coast, \d+ routes/ })).toHaveCount(0);
  for (const gone of ['Crystal Pools at Steenbras', 'Wildekrans']) {
    await expect(page.getByTestId('route-link').filter({ hasText: gone })).toHaveCount(0);
  }
});

test('the Overberg has its own map: the coast area, a footpath beyond it, and its peaks in search', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'overberg'));
  await page.goto('');
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  await expect(page.getByTestId('route-link').filter({ hasText: 'Haarkapper Hiking Trail' })).toBeVisible();
  await expect(page.getByTestId('route-link').filter({ hasText: 'Wildekrans Tokoloshe Climb' })).toBeVisible();
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('combobox', { name: 'Search' }).fill('platberg');
  await expect(page.getByRole('option', { name: /Platberg.*peak/i }).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Overberg coast, \d+ routes/ }).click();
  await expect(page.getByTestId('route-link').filter({ hasText: 'Hangklip' }).first()).toBeVisible();
});

// A region with a single guide area has no washes: its routes are listed flat.
test('the Cederberg lists its routes without areas, and search finds its peaks', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'cederberg'));
  await page.goto('');
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  await expect(page.getByRole('heading', { name: 'Routes', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Hiking areas' })).toHaveCount(0);
  await expect(page.getByTestId('route-link').filter({ hasText: 'Wolfberg Cracks' })).toBeVisible();
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('combobox', { name: 'Search' }).fill('tafelberg');
  await expect(page.getByRole('option', { name: /Tafelberg.*peak/i }).first()).toBeVisible();
});

test('a named OpenStreetMap footpath is a route: listed, drawn and sourced', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'cederberg'));
  await page.goto('');
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  await page.getByTestId('route-link').filter({ hasText: 'Duiwelsgat' }).click();
  const preview = page.getByLabel('Route preview');
  await expect(preview.getByRole('heading', { name: 'Duiwelsgat' })).toBeVisible();
  await expect(preview.getByText('From a named path in OpenStreetMap.')).toBeVisible();
  await expect(preview.getByText('15.4 km')).toBeVisible();
});
