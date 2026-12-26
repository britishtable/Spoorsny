import { test, expect, type Page } from '@playwright/test';
import { SAM, ownHike, serveApi, signedIn } from './friends-fixtures';
import { turnOn3D } from './helpers';

// The map's top right corner, and the menu it took Friends out of, on a phone.
test.use({ viewport: { width: 360, height: 740 } });

const ROUTE = 'table-mountain--newlands-east--skeleton-gorge';
const HIKE = '00000000-0000-4000-8000-0000000000a1';
const ZOLA = { id: '00000000-0000-4000-8000-000000000003', displayName: 'Zola Ndlovu', initials: 'ZN', mutualFriends: 1, relation: 'REQUEST_RECEIVED' };

async function openMap(page: Page): Promise<void> {
  await page.goto('');
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
}

test('signed out, the friends button has no count and opens what Friends is for', { tag: '@core' }, async ({ page }) => {
  await serveApi(page);
  await openMap(page);
  const friends = page.getByRole('link', { name: 'Friends', exact: true });
  await expect(friends).toBeVisible();
  await expect(friends.locator('.badge')).toHaveCount(0);
  await friends.click();
  await expect(page.getByRole('heading', { name: 'Hike with friends' })).toBeVisible();
});

test('signed in, the friends button counts what is new, opens Friends, and Back is the map in the same region', { tag: '@core' }, async ({ page }) => {
  await signedIn(page, ({ path }) => {
    if (path === '/api/v1/friends') {
      return { json: { friends: [SAM], incoming: [{ id: 'req-1', person: ZOLA, sentAt: '2026-12-24T10:00:00Z' }], outgoing: [] } };
    }
    if (path === '/api/v1/hikes') return { json: { hikes: [ownHike(HIKE, 'Platteklip in the wind')], next: 1, hasMore: false } };
    if (path === '/api/v1/activity/hikes') {
      return { json: [{ hikeId: HIKE, title: 'Platteklip in the wind', routeId: null, shared: true, reactionCount: 1, commentCount: 0, newReactions: 1, newComments: 0, people: [SAM] }] };
    }
    return undefined;
  });
  await openMap(page);
  await page.getByRole('button', { name: /^Region:/ }).click();
  await page.getByRole('menuitemradio', { name: 'Hex River' }).click();
  await expect(page.getByRole('button', { name: 'Region: Hex River' })).toBeVisible();

  const friends = page.getByRole('link', { name: 'Friends, 2 new', exact: true });
  await expect(friends).toBeVisible();
  await expect(friends.locator('.badge')).toHaveText('2');
  await friends.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Friends' })).toBeVisible();
  await expect(page.getByText(ZOLA.displayName)).toBeVisible();

  await page.goBack();
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Region: Hex River' })).toBeVisible();
});

test('on a hike started without hiking mode the map has nothing of Friends, and finishing it brings the button back', { tag: '@core' }, async ({ page }) => {
  await serveApi(page);
  await openMap(page);
  const friends = page.getByRole('link', { name: /^Friends/ });
  await expect(friends).toBeVisible();
  await page.goto(`route/${ROUTE}`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Start hike' }).click();
  await page.getByRole('dialog', { name: 'Start hike' }).getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Finish hike' })).toBeVisible();

  await page.getByRole('link', { name: 'Map', exact: true }).click();
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  await expect(page.getByText('Hike in progress')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Layers' })).toBeVisible();
  await expect(friends).toHaveCount(0);

  await page.getByRole('link', { name: 'Open', exact: true }).click();
  await page.getByRole('button', { name: 'Finish hike' }).click();
  await expect(page.getByText('Hike finished. Nice one.')).toBeVisible();
  await page.getByRole('link', { name: 'Map', exact: true }).click();
  await expect(friends).toBeVisible();
});

test('signed out, the menu keeps your record and the forecast, and leaves Friends to its button', { tag: '@core' }, async ({ page }) => {
  await serveApi(page);
  await openMap(page);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'My tracks' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: "Places you've been" })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Friends/ })).toHaveCount(0);
  await page.getByRole('menuitem', { name: /^Forecast: / }).click();
  await expect(page.getByRole('dialog', { name: 'Forecast' })).toBeVisible();
  await expect(page.getByRole('menu')).toHaveCount(0);
});

test('3D terrain, from Layers, puts the map in 3D', { tag: '@core' }, async ({ page }) => {
  await openMap(page);
  const in3D = () => page.evaluate(() => {
    const el = document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap: import('maplibre-gl').Map };
    return !!el.__maplibreMap.getTerrain();
  });
  expect(await in3D()).toBe(false);
  await turnOn3D(page);
  await expect.poll(in3D, { timeout: 30_000 }).toBe(true);
});
