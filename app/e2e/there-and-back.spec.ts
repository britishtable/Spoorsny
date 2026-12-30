import { test, expect, type Page } from '@playwright/test';
import { at, lengthOf, routeLine, walkTo } from './walk';

/**
 * A walk whose line is only the way out is given as the whole walk, wherever its figures are said:
 * the Woodstock Cave path is 3.2 km up to the cave, and 6.4 km there and back.
 */
const CAVE = 'osm-14150664';
const CAVE_TITLE = 'Chelmsford Road - Woodstock Cave';
// No source gives a time for this one, so it is estimated.
const PEAK = 'osm-way-1079408404';

const chip = (page: Page, label: string) => page.locator('.chips li').filter({ hasText: label });

test('a route page and an area page give the whole of a walk there and back @core', async ({ page }) => {
  await page.goto(`route/${CAVE}`, { waitUntil: 'networkidle' });
  await expect(chip(page, 'Distance')).toContainText('6.4 km there and back');
  await expect(chip(page, 'Shape')).toHaveCount(0);
  await expect(page.locator('.plan .total').first()).toHaveText('6.4 km there and back');
  // The line and the profile are drawn once, and the page says they are one way of the walk.
  await expect(page.locator('.plan')).toContainText('one way of it only');
  await expect(page).toHaveTitle(/6\.4 km hike/);
  await page.locator('.crumb a').click();
  await expect(page.locator('ul.routes li').filter({ hasText: CAVE_TITLE })).toContainText('6.4 km there and back');
});

test('the estimated time of a walk there and back is for both ways @core', async ({ page }) => {
  await page.goto(`route/${PEAK}`, { waitUntil: 'networkidle' });
  await expect(chip(page, 'Distance')).toContainText('6.2 km there and back');
  const estimate = page.getByText(/^About [\d½]+(–[\d½]+)? (h|min) \(estimate\)$/).first();
  await expect(estimate).toHaveAttribute('title', /^Estimated for the line walked there and back/);
});

test('Day hikes files a walk there and back by the whole of it @core', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'cape-town'));
  await page.goto('?for=day-hikes&km=5-10');
  const row = page.getByTestId('route-link').filter({ hasText: CAVE_TITLE });
  await expect(row).toContainText('6.4 km there and back', { timeout: 30_000 });
  await page.goto('?for=day-hikes&km=2-5');
  await expect(page.getByTestId('route-link').first()).toBeVisible({ timeout: 30_000 });
  await expect(row).toHaveCount(0);
});

test.describe('hiking mode', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('a walk there and back turns round at the end of its line @core', async ({ context, page }) => {
    test.setTimeout(120_000);
    await context.grantPermissions(['geolocation']);
    await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'cape-town'));
    const line = await routeLine(page, CAVE);
    await context.setGeolocation(at(line[0]));
    await page.goto(`route/${CAVE}`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Start hike' }).click();
    const sheet = page.getByRole('dialog', { name: 'Start hike' });
    await sheet.getByRole('checkbox', { name: /Hiking mode/ }).check();
    await expect(sheet.getByRole('radio', { name: 'Back the same way' })).toBeChecked();
    await sheet.getByRole('button', { name: 'Start', exact: true }).click();
    await expect(page).toHaveURL(/\?hike=/, { timeout: 30_000 });
    const strip = page.getByTestId('hike-strip').locator('[role="status"]');
    await walkTo(context, page, line, 0);
    await walkTo(context, page, line, 200);
    // What is left is counted to the cave, not to twice the way there.
    await expect(strip).toHaveText(/ to the turnaround\s*$/);
    const left = /([\d.]+) km to the turnaround/.exec((await strip.innerText()).trim());
    expect(Number(left![1])).toBeLessThan(lengthOf(line) / 1000);
  });
});
