import { test, expect, type Page } from '@playwright/test';

// A link from outside the app to a place on the map: ?place=<name>&kind=<kind>&at=<lat>,<lon>. Contour
// Golf ends every hole with one, to the hole's flag. Navigation is relative, so the spec runs under
// both configs' base paths.

test.describe.configure({ timeout: 90_000 });

type MapHandle = import('maplibre-gl').Map;

async function open(page: Page, path: string): Promise<void> {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('place-link-spec')) {
      localStorage.setItem('kaapspoor.region', 'cape-town');
      sessionStorage.setItem('place-link-spec', '1');
    }
  });
  await page.goto(path);
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
}
const centre = (page: Page) =>
  page.evaluate(() => {
    const map = (document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap: MapHandle }).__maplibreMap;
    const c = map.getCenter();
    return { lng: c.lng, lat: c.lat, zoom: map.getZoom() };
  });
const offBy = async (page: Page, lng: number, lat: number) => { const c = await centre(page); return Math.max(Math.abs(c.lng - lng), Math.abs(c.lat - lat)); };

test.describe('A link to a place on the map', () => {
  test('opens the map at the place, close in, with its card', { tag: '@core' }, async ({ page }) => {
    await open(page, '?place=Johalvin%20Cave&kind=cave&at=-34.11195,18.43077');
    await expect(page.getByRole('dialog', { name: /Johalvin Cave/ })).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => offBy(page, 18.43077, -34.11195), { timeout: 30_000 }).toBeLessThan(0.01);
    expect((await centre(page)).zoom).toBeGreaterThanOrEqual(15);
    await expect(page.getByRole('button', { name: 'Region: Cape Town' })).toBeVisible();
  });

  test('a place in another region than the one last open brings that region up', async ({ page }) => {
    await open(page, '?place=Thomas%20Hut&kind=hut&at=-33.54942,19.40529');
    await expect(page.getByRole('button', { name: 'Region: Hex River' })).toBeVisible();
    await expect(page.getByRole('dialog', { name: /Thomas Hut/ })).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => offBy(page, 19.40529, -33.54942), { timeout: 30_000 }).toBeLessThan(0.01);
  });

  test('an address with a position outside every region opens the map as usual', async ({ page }) => {
    await open(page, '?place=London&at=51.5,-0.12');
    await expect(page.getByRole('button', { name: 'Region: Cape Town' })).toBeVisible();
    await expect(page.getByRole('dialog', { name: /London/ })).toHaveCount(0);
  });
});
