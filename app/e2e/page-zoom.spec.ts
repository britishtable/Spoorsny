import { test, expect, type Page } from '@playwright/test';

// A phone: pages can be pinched larger to read them, and on the map a pinch zooms the map alone.
test.use({ viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true });

const pageScale = (page: Page) => page.evaluate(() => window.visualViewport!.scale);
const mapZoom = (page: Page) =>
  page.evaluate(() => (document.querySelector('[data-testid="map"]') as unknown as { __maplibreMap: import('maplibre-gl').Map }).__maplibreMap.getZoom());

/** Two fingers moved apart to twice the distance. Real touches: a synthesized pinch gesture never reaches the page's own zoom. */
async function pinchOut(page: Page, x: number, y: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const fingers = (apart: number) => [{ x: x - apart, y, id: 0 }, { x: x + apart, y, id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(40) });
  for (let apart = 45; apart <= 90; apart += 5) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(apart) });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

test('a page of text can be pinched larger, and the map takes its own pinch and double tap', { tag: '@core' }, async ({ page }) => {
  test.slow();
  await page.goto('privacy');
  await expect(page.getByRole('heading', { name: 'Privacy policy', level: 1 })).toBeVisible();
  await pinchOut(page, 195, 400);
  await expect.poll(() => pageScale(page)).toBeGreaterThan(1.3);

  // To the map with the page still zoomed: it is put back, or the map would fill the screen and
  // swallow every pinch, with no way out.
  await page.evaluate(() => (document.querySelector('header a.back') as HTMLElement).click());
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  await expect.poll(() => pageScale(page)).toBe(1);

  const before = await mapZoom(page);
  await pinchOut(page, 195, 330);
  await expect.poll(() => mapZoom(page)).toBeGreaterThan(before + 0.5);
  expect(await pageScale(page)).toBe(1);

  await expect.poll(() => page.evaluate(() => !(document.querySelector('[data-testid="map"]') as unknown as { __maplibreMap: import('maplibre-gl').Map }).__maplibreMap.isMoving())).toBe(true);
  const pinched = await mapZoom(page);
  // Tried again when it doesn't take: on a busy machine the second tap can come too late to be a double tap.
  await expect(async () => {
    await page.touchscreen.tap(195, 330);
    await page.touchscreen.tap(195, 330);
    await expect.poll(() => mapZoom(page), { timeout: 2_000 }).toBeGreaterThan(pinched + 0.5);
  }).toPass({ timeout: 20_000 });
  expect(await pageScale(page)).toBe(1);

  // Back on the page of text, without a reload, it can be zoomed again.
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Privacy policy', level: 1 })).toBeVisible();
  await pinchOut(page, 195, 400);
  await expect.poll(() => pageScale(page)).toBeGreaterThan(1.3);
});
