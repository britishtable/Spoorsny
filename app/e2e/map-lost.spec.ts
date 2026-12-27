import { test, expect, type Locator, type Page } from '@playwright/test';
import { phoneFont, turnOn3D } from './helpers';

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

/** Whether the area pointed at is lifted, read once the map is idle. */
async function drawn(page: Page): Promise<{ lifted: number }> {
  return page.evaluate(async () => {
    type MapHandle = import('maplibre-gl').Map;
    const map = (document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap: MapHandle }).__maplibreMap;
    for (let i = 0; i < 100 && !(map.loaded() && !map.isMoving()); i++) await new Promise((r) => setTimeout(r, 200));
    return {
      lifted: map.queryRenderedFeatures({ layers: ['area-fill'] }).filter((f) => f.state.hovered).length
    };
  });
}

/**
 * What the map shows this moment: the paths drawn from a region's own map, which region's, and whether it
 * is in 3D. It does not wait for the map to be idle, as `drawn` does: in 3D, drawn without a graphics card,
 * the paths are up some ten seconds before the last heights are, so waiting for those spends the time a
 * poll has on one look.
 */
async function showing(page: Page): Promise<{ hexRiver: boolean; in3D: boolean; paths: boolean }> {
  return page.evaluate(() => {
    const map = (document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap: import('maplibre-gl').Map }).__maplibreMap;
    return {
      hexRiver: JSON.stringify(map.getStyle()?.sources ?? {}).includes('trails-hex-river'),
      in3D: !!map.getTerrain(),
      paths: map.queryRenderedFeatures().some((f) => f.source === 'trails')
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
  await turnOn3D(page);
  // In 3D when it is lost, which is what has to come back: its paths need not be up yet.
  await expect.poll(() => showing(page), { timeout: 30_000 }).toMatchObject({ hexRiver: false, in3D: true });
  await loseMap(page);
  await page.getByRole('button', { name: /^Region:/ }).click();
  await page.getByRole('menuitemradio', { name: 'Hex River' }).click();
  await expect(page.getByRole('button', { name: 'Region: Hex River' })).toBeVisible();
  await giveBack(page);
  // Drawn again after 16 s on an idle machine without a graphics card, and after up to 30 s on a busy one.
  await expect.poll(() => showing(page), { timeout: 60_000 }).toEqual({ hexRiver: true, in3D: true, paths: true });
  expect(errors).toEqual([]);
});

/** What lies over the notice: Layers, a strip, one of the map's buttons, or hiking mode's bar. */
async function overTheNotice(page: Page, notice: Locator): Promise<string[]> {
  return notice.evaluate((el) => {
    const n = el.getBoundingClientRect();
    return ['.layers > button', 'a.corner', '.strip', '.locate-slot button', 'nav[aria-label="Hike"]'].filter((sel) => {
      const r = document.querySelector(sel)?.getBoundingClientRect();
      return !!r && r.left < n.right && n.left < r.right && r.top < n.bottom && n.top < r.bottom;
    });
  });
}

for (const [width, larger] of [[360, false], [320, true]] as const) {
  test.describe(`a phone ${width} px wide${larger ? ' with Larger text' : ''}`, () => {
    test.use({ viewport: { width, height: 640 } });
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((on) => localStorage.setItem('ks-larger-text', on ? '1' : '0'), larger);
    });
    const scaled = (page: Page) =>
      expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--ks-text-scale'))).toBe(larger ? '1.25' : '1');

    test('nothing covers the notice that the map stopped, nor the one that there is no detailed map', { tag: '@core' }, async ({ page }, testInfo) => {
      await ready(page);
      await scaled(page);
      await expect(page.getByRole('button', { name: 'Layers' })).toBeVisible();
      await page.evaluate(() => {
        const el = document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap: import('maplibre-gl').Map };
        el.__maplibreMap.jumpTo({ center: [22, -32], zoom: 12 });
      });
      const short = page.getByText('No detailed map here yet.');
      await expect(short).toBeVisible();
      await testInfo.attach('no-detail', { body: await page.screenshot(), contentType: 'image/png' });
      expect(await overTheNotice(page, short)).toEqual([]);
      await loseMap(page);
      const stopped = page.getByText('The map stopped drawing.');
      await expect(stopped).toBeVisible();
      await testInfo.attach('stopped', { body: await page.screenshot(), contentType: 'image/png' });
      expect(await overTheNotice(page, stopped)).toEqual([]);
    });

    test('while guiding, the notice that the map stopped is below the strip and clear of Layers', async ({ context, page }, testInfo) => {
      await context.grantPermissions(['geolocation']);
      await context.setGeolocation({ latitude: -33.95, longitude: 18.41, accuracy: 8 });
      await page.addInitScript(() =>
        localStorage.setItem('kaapspoor.guidance', JSON.stringify({ kind: 'point', name: 'Maclears Beacon', lon: 18.42, lat: -33.96 })));
      await ready(page);
      await scaled(page);
      await expect(page.locator('.strip')).toBeVisible();
      await loseMap(page);
      const stopped = page.getByText('The map stopped drawing.');
      await expect(stopped).toBeVisible();
      await testInfo.attach('stopped-guiding', { body: await page.screenshot(), contentType: 'image/png' });
      expect(await overTheNotice(page, stopped)).toEqual([]);
    });
  });
}

for (const [width, height, larger, font] of [[360, 640, false, '100%'], [320, 640, true, '100%'], [320, 568, true, '130%']] as const) {
  test(`in hiking mode at ${width} x ${height}, ${larger ? 'Larger' : 'usual'} text, font ${font}: the notice that the map stopped is clear of the strip, the buttons and the bar`, { tag: '@core' }, async ({ context, page }, testInfo) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript((on) => localStorage.setItem('ks-larger-text', on ? '1' : '0'), larger);
    await phoneFont(page);
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: -33.9735, longitude: 18.399, accuracy: 8 });
    await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'cape-town'));
    await ready(page);
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('menuitem', { name: 'Free walk in hiking mode' }).click();
    const strip = page.getByTestId('hike-strip');
    await expect(strip).toBeVisible({ timeout: 30_000 });
    await context.setGeolocation({ latitude: -33.97351, longitude: 18.399, accuracy: 8 });
    await expect(strip.getByRole('button')).toHaveCount(3, { timeout: 15_000 });
    await page.addStyleTag({ content: `html { font-size: ${font}; }` });
    await loseMap(page);
    const stopped = page.getByText('The map stopped drawing.');
    await expect(stopped).toBeVisible();
    const bar = page.getByRole('navigation', { name: 'Hike' });
    for (const other of ['Back to hike', 'Whole map']) {
      await page.screenshot({ path: testInfo.outputPath(`stopped-hiking-${width}x${height}-${other === 'Whole map' ? 'whole-map' : 'hike'}.png`) });
      await expect.poll(() => overTheNotice(page, stopped)).toEqual([]);
      await bar.getByRole('button', { name: /^(Whole map|Back to hike)$/ }).click();
      await expect(bar.getByRole('button', { name: other })).toBeVisible();
    }
  });
}
