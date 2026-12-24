import { expect, test, type Page } from '@playwright/test';

// The emergency sheet's nearest shelter and way out, in regions that had none until December 2026.
// Real data; the hiker is placed on a real route. Every navigation is relative.

test.describe.configure({ timeout: 90_000 });

/** Johnson Hut (data/landmarks-cape-winelands.json). */
const JOHNSON = { lon: 18.95581, lat: -34.05598 };

async function sheetAt(page: Page, region: string, latitude: number, longitude: number, beforeOpening = async () => {}) {
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation({ latitude, longitude, accuracy: 10 });
  await page.addInitScript((id) => {
    if (!sessionStorage.getItem('ways-out-spec')) {
      localStorage.setItem('kaapspoor.region', id);
      sessionStorage.setItem('ways-out-spec', '1');
    }
  }, region);
  await page.goto('');
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  await beforeOpening();
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Emergency' }).click();
  const sheet = page.getByRole('dialog', { name: 'Emergency' });
  await expect(sheet).toBeVisible();
  return sheet;
}

test('on the Otter Trail the emergency sheet names the nearest escape route, with SANParks\' words and rangers\' number', { tag: '@core' }, async ({ page }) => {
  const sheet = await sheetAt(page, 'garden-route', -34.0092, 23.8005);
  await expect(sheet).toContainText('Otter Trail escape route E3', { timeout: 20_000 });
  await expect(sheet).toContainText('only to be taken in the case of an emergency');
  await expect(sheet).toContainText('072 917 5079');
});

test('in the Cederberg it names a bad-weather hut and a way out, and says when that is known from the map alone', { tag: '@core' }, async ({ page }) => {
  const sheet = await sheetAt(page, 'cederberg', -32.50852, 19.19765);
  await expect(sheet).toContainText('Sneeuberg Hut', { timeout: 20_000 });
  await expect(sheet).toContainText('Maltese Cross parking');
  await expect(sheet).toContainText('From OpenStreetMap, not checked');
  // A shelter's note is shown as a way out's is.
  await expect(sheet).toContainText(/bad.weather/i);
});

test('in the Tugela Gorge, with the signal gone, it names the car park down the path, not the one at the top of the cliffs', { tag: '@core' }, async ({ page, context }) => {
  // Sentinel Car Park is 3 km off in a straight line, about 1,000 m up, and over 20 km round on foot.
  const sheet = await sheetAt(page, 'drakensberg-north', -28.7489, 28.9069, async () => {
    // The map has read the region's files by now; the sheet must need nothing more.
    await page.waitForLoadState('networkidle');
    await context.setOffline(true);
  });
  await expect(sheet).toContainText(/Way out: Tugela Gorge car park · \d\.\d km on foot/, { timeout: 30_000 });
  await expect(sheet).not.toContainText('Sentinel');
  await expect(sheet).toContainText('No shelter known within 10 km on foot along the mapped paths.');
  await expect(sheet).toContainText('A bearing points straight at the place: check the map for cliffs and rivers in the way.');
  // The text message names no shelter when the sheet names none.
  const sms = await sheet.getByRole('link', { name: 'Send my location by SMS' }).getAttribute('href');
  expect(decodeURIComponent(sms!)).not.toMatch(/shelter|Cave/);
});

test('on the map a locked club hut is not offered as shelter, however near', { tag: '@core' }, async ({ page }) => {
  // At Johnson Hut in the Winelands, which is on the map as a hut and may not be used.
  const sheet = await sheetAt(page, 'cape-winelands', JOHNSON.lat, JOHNSON.lon);
  await expect(sheet).toContainText('No shelter known within 10 km', { timeout: 20_000 });
  await expect(sheet).not.toContainText('Johnson Hut');
  const sms = await sheet.getByRole('link', { name: 'Send my location by SMS' }).getAttribute('href');
  expect(decodeURIComponent(sms!)).not.toContain('Hut');
});
