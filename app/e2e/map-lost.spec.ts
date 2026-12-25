import { test, expect, type Page } from '@playwright/test';

// The browser can take the map's WebGL context away (a phone short of memory, a graphics driver that
// restarts). The map stops drawing; the menu and the emergency numbers must not stop with it.
// WEBGL_lose_context takes the context away on purpose. Relative navigation, so it runs under both configs.

test.describe.configure({ timeout: 90_000 });

type Loser = Window & { __lose?: WEBGL_lose_context };

async function ready(page: Page): Promise<void> {
  await page.goto('');
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
}

async function loseMap(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="map"] canvas.maplibregl-canvas')!;
    const gl = (canvas.getContext('webgl2') ?? canvas.getContext('webgl')) as WebGL2RenderingContext;
    const lost = new Promise((resolve) => canvas.addEventListener('webglcontextlost', resolve, { once: true }));
    (window as Loser).__lose = gl.getExtension('WEBGL_lose_context')!;
    (window as Loser).__lose!.loseContext();
    await lost;
  });
}

function pageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

/** Points at an area in the list: the map lifts its wash, which it cannot do once it is lost. */
async function pointAtAnArea(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^Silvermine/ }).hover();
}

test('with the map lost, the menu opens and Emergency gives its numbers', { tag: '@core' }, async ({ page }) => {
  const errors = pageErrors(page);
  await ready(page);
  await loseMap(page);
  await pointAtAnArea(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Emergency' }).click();
  const sheet = page.getByRole('dialog', { name: 'Emergency' });
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('021 937 0300');
  expect(errors).toEqual([]);
});

/** The sheet of a hiker in the Tugela Gorge, opened once the map is lost. */
async function sheetInTheGorge(page: Page) {
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation({ latitude: -28.7489, longitude: 28.9069, accuracy: 10 });
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'drakensberg-north'));
  await ready(page);
  await loseMap(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Emergency' }).click();
  return page.getByRole('dialog', { name: 'Emergency' });
}

test('with the map lost, Emergency still measures the walk to the way out', { tag: '@core' }, async ({ page }) => {
  const errors = pageErrors(page);
  const sheet = await sheetInTheGorge(page);
  await expect(sheet).toContainText(/Way out: Tugela Gorge car park · \d\.\d km on foot/, { timeout: 30_000 });
  await expect(sheet).toContainText('No shelter known within 10 km on foot along the mapped paths.');
  expect(errors).toEqual([]);
});

test('with the map lost and the paths unreadable, Emergency gives the straight line and says it is one', { tag: '@core' }, async ({ page }) => {
  const errors = pageErrors(page);
  await page.route('**/data/network-*.geojson', (route) => route.abort());
  const sheet = await sheetInTheGorge(page);
  await expect(sheet).toContainText(/Way out: .+ · \d\.\d km in a straight line · /, { timeout: 30_000 });
  await expect(sheet).toContainText('10177');
  // No distance is claimed as walked. That no shelter is within 10 km on foot holds without measuring.
  await expect(sheet).not.toContainText(/km on foot ·/);
  expect(errors).toEqual([]);
});

/** Gives the context back, as the browser does once it can, and waits for the map to say it is up. */
async function giveBack(page: Page): Promise<void> {
  await page.evaluate(() => (window as Loser).__lose!.restoreContext());
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
}

/** The features drawn from the region's own map, and whether the area pointed at is lifted, read once the map is idle. */
async function drawn(page: Page): Promise<{ trails: number; lifted: number }> {
  return page.evaluate(async () => {
    type MapHandle = import('maplibre-gl').Map;
    const map = (document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap: MapHandle }).__maplibreMap;
    for (let i = 0; i < 100 && !(map.loaded() && !map.isMoving()); i++) await new Promise((r) => setTimeout(r, 200));
    return {
      trails: map.queryRenderedFeatures().filter((f) => f.source === 'trails').length,
      lifted: map.queryRenderedFeatures({ layers: ['area-fill'] }).filter((f) => f.state.hovered).length
    };
  });
}

test('the map says it stopped, and when it is given back it draws again and answers the list', async ({ page }) => {
  const errors = pageErrors(page);
  await ready(page);
  await loseMap(page);
  await expect(page.getByText('The map stopped drawing.')).toBeVisible();
  await giveBack(page);
  await expect(page.getByText('The map stopped drawing.')).toBeHidden();
  await pointAtAnArea(page);
  await expect.poll(async () => (await drawn(page)).lifted, { timeout: 30_000 }).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('a region picked while the map is lost is the one that comes back, in 3D too', async ({ page }) => {
  const errors = pageErrors(page);
  await ready(page);
  await page.getByRole('button', { name: '3D' }).click();
  await drawn(page);
  await loseMap(page);
  await page.getByRole('button', { name: /^Region:/ }).click();
  await page.getByRole('menuitemradio', { name: 'Hex River' }).click();
  await expect(page.getByRole('button', { name: 'Region: Hex River' })).toBeVisible();
  await giveBack(page);
  await expect
    .poll(() => page.evaluate(() => {
      const map = (document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap: import('maplibre-gl').Map }).__maplibreMap;
      return JSON.stringify(map.getStyle()?.sources ?? {}).includes('trails-hex-river');
    }), { timeout: 30_000 })
    .toBe(true);
  await expect.poll(async () => (await drawn(page)).trails, { timeout: 30_000 }).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});
