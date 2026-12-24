import { expect, test, type Page } from '@playwright/test';

// The emergency sheet's nearest shelter and way out, in regions that had none until December 2026.
// Real data; the hiker is placed on a real route. Every navigation is relative.

test.describe.configure({ timeout: 90_000 });

/** Johnson Hut (data/landmarks-cape-winelands.json). */
const JOHNSON = { lon: 18.95581, lat: -34.05598 };

async function sheetAt(page: Page, region: string, latitude: number, longitude: number) {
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
});

test('on the map a locked club hut is not offered as shelter, however near', { tag: '@core' }, async ({ page }) => {
  // At Johnson Hut in the Winelands, which is on the map as a hut and may not be used.
  const sheet = await sheetAt(page, 'cape-winelands', JOHNSON.lat, JOHNSON.lon);
  await expect(sheet).toContainText('Bearings are true', { timeout: 20_000 });
  await expect(sheet).not.toContainText('Johnson Hut');
  const sms = await sheet.getByRole('link', { name: 'Send my location by SMS' }).getAttribute('href');
  expect(decodeURIComponent(sms!)).not.toContain('Hut');
});
