import { test, expect, type Page } from '@playwright/test';

// On a phone the map is the page: the list folds to one bar until it is asked for.
test.use({ viewport: { width: 390, height: 800 }, hasTouch: true });

async function ready(page: Page): Promise<void> {
  await page.goto('');
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
}
// Folded: the bar, and the three choices under it (PurposeCards), which stay in sight.
const FOLDED = 170;
const sheetHeight = (page: Page) => page.locator('aside.sheet').evaluate((el) => el.getBoundingClientRect().height);

test('the list starts folded to its bar and the three choices, and the map has the rest', async ({ page }) => {
  await ready(page);
  expect(await sheetHeight(page)).toBeLessThan(FOLDED);
  await expect(page.getByRole('heading', { name: 'Hiking areas' })).toBeHidden();
  const map = await page.getByTestId('map').evaluate((el) => el.getBoundingClientRect().height);
  expect(map).toBeGreaterThan(600);
});

test('a press on the bar opens the list, and another folds it', async ({ page }) => {
  await ready(page);
  await page.getByRole('button', { name: 'Show Hiking areas' }).click();
  await expect(page.getByRole('heading', { name: 'Hiking areas' })).toBeVisible();
  expect(await sheetHeight(page)).toBeGreaterThan(FOLDED + 100);
  await page.getByRole('button', { name: 'Hide Hiking areas' }).click();
  expect(await sheetHeight(page)).toBeLessThan(FOLDED);
});

test('picking a route opens the sheet on it', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('combobox', { name: 'Search' }).fill('kasteelspoort path');
  await page.getByRole('option', { name: /Kasteelspoort path \(KP\)/ }).click();
  await expect(page.getByLabel('Route preview')).toBeVisible();
});

test("search results show their names when the phone is in dark mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await ready(page);
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('combobox', { name: 'Search' }).fill('platteklip');
  const name = page.getByRole('option').first().locator('.name');
  await expect(name).toBeVisible();
  // Dark ink on the light list: every channel well below the list's near-white.
  const rgb = await name.evaluate((el) => getComputedStyle(el).color.match(/\d+/g)!.slice(0, 3).map(Number));
  expect(Math.max(...rgb)).toBeLessThan(90);
});
