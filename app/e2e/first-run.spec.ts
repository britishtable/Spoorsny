import { test, expect, type Page } from '@playwright/test';

// Every other spec starts with first run done (the configs' storageState); these start as a new hiker.
test.use({ storageState: { cookies: [], origins: [] } });

const ROUTE_ID = 'table-mountain--atlantic-west--kasteelspoort';
const dialog = (page: Page) => page.getByRole('dialog');
const mapReady = (page: Page) =>
  expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
const doneFlag = (page: Page) => page.evaluate(() => localStorage.getItem('ks-first-run-done'));

test('a new hiker sees first run on the home page, once @subpath', async ({ page }) => {
  await page.goto('');
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByRole('heading')).toHaveText('Spoorsny: local, sourced write-ups, and safety first.');
  await dialog(page).getByRole('button', { name: 'Next' }).click();
  await expect(dialog(page).getByRole('heading')).toHaveText('Pick your area');
  await dialog(page).getByRole('button', { name: 'Next' }).click();
  await expect(dialog(page)).toContainText('Your position shows where you are on the trail.');
  await dialog(page).getByRole('button', { name: 'Not now' }).click();
  await expect(dialog(page)).toHaveCount(0);
  expect(await doneFlag(page)).toBe('1');
  await page.reload();
  await mapReady(page);
  await expect(dialog(page)).toHaveCount(0);
});

test('Skip on the first screen ends it for good', async ({ page }) => {
  await page.goto('');
  await dialog(page).getByRole('button', { name: 'Skip' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await mapReady(page);
  expect(await doneFlag(page)).toBe('1');
  await page.reload();
  await mapReady(page);
  await expect(dialog(page)).toHaveCount(0);
});

test('a shared route link lands on the route; first run waits for the home page @subpath', async ({ page }) => {
  await page.goto(`route/${ROUTE_ID}`);
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  await page.getByRole('link', { name: 'Map', exact: true }).click();
  await expect(dialog(page)).toBeVisible();
});

test('a shared area link lands on that area; first run waits for the bare home page', async ({ page }) => {
  await page.goto('?area=peninsula--silvermine');
  await mapReady(page);
  await expect(dialog(page)).toHaveCount(0);
  expect(await doneFlag(page)).toBeNull();
  await page.goto('');
  await expect(dialog(page)).toBeVisible();
});

test('while first run is up, the page behind it is inert', async ({ page }) => {
  await page.goto('');
  await expect(dialog(page)).toBeVisible();
  await expect(page.locator('main')).toHaveAttribute('inert', '');
  await expect(page.locator('[data-testid="banners"]')).toHaveAttribute('inert', '');
  // Tab stays in the dialog: nothing behind it takes the focus.
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]') || document.activeElement === document.body)).toBe(true);
  }
  await dialog(page).getByRole('button', { name: 'Skip' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator('main')).not.toHaveAttribute('inert');
});

test('an invite link lands on the invite, not first run', async ({ page }) => {
  await page.goto('f');
  await page.waitForLoadState('networkidle');
  await expect(page).toHaveTitle(/Invite/);
  await expect(dialog(page)).toHaveCount(0);
  expect(await doneFlag(page)).toBeNull();
});

test('on the website, picking an area puts it on the map and there is no download line', async ({ page }) => {
  await page.goto('');
  await dialog(page).getByRole('button', { name: 'Next' }).click();
  await dialog(page).getByRole('button', { name: 'Cederberg' }).click();
  await expect(dialog(page).getByRole('button', { name: 'Cederberg' })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => localStorage.getItem('kaapspoor.region'))).toBe('cederberg');
  await expect(dialog(page)).not.toContainText('Download');
  await expect(dialog(page)).not.toContainText('MB');
  await dialog(page).getByRole('button', { name: 'Skip' }).click();
  await mapReady(page);
});

test('location refused at the system prompt: first run ends and the map works without a position', async ({ page }) => {
  // The system prompt, answered no.
  await page.addInitScript(() => {
    const denied = { code: 1, message: 'User denied Geolocation', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
    navigator.geolocation.watchPosition = (_ok, fail) => {
      setTimeout(() => fail?.(denied as GeolocationPositionError), 50);
      return 1;
    };
    navigator.geolocation.getCurrentPosition = (_ok, fail) => {
      setTimeout(() => fail?.(denied as GeolocationPositionError), 50);
    };
  });
  await page.goto('');
  await dialog(page).getByRole('button', { name: 'Next' }).click();
  await dialog(page).getByRole('button', { name: 'Next' }).click();
  await dialog(page).getByRole('button', { name: 'Allow location' }).click();
  await expect(dialog(page)).toHaveCount(0);
  await mapReady(page);
  expect(await doneFlag(page)).toBe('1');
});
