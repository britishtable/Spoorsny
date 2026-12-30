import { test, expect, type Page } from '@playwright/test';
import { SAM, ownHike, serveApi, signedIn, type Handler } from './friends-fixtures';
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

/** Two things new: a friend request, and a reaction to a hike. */
const news: Handler = ({ path }) => {
  if (path === '/api/v1/friends') {
    return { json: { friends: [SAM], incoming: [{ id: 'req-1', person: ZOLA, sentAt: '2026-12-24T10:00:00Z' }], outgoing: [] } };
  }
  if (path === '/api/v1/activity/hikes') {
    return { json: [{ hikeId: HIKE, title: 'Platteklip in the wind', routeId: null, shared: true, reactionCount: 1, commentCount: 0, newReactions: 1, newComments: 0, people: [SAM] }] };
  }
  return undefined;
};

async function startHike(page: Page, hikingMode: boolean): Promise<void> {
  await page.goto(`route/${ROUTE}`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Start hike' }).click();
  const sheet = page.getByRole('dialog', { name: 'Start hike' });
  if (hikingMode) await sheet.getByRole('checkbox', { name: /Hiking mode/ }).check();
  await sheet.getByRole('button', { name: 'Start', exact: true }).click();
}

test('on a hike started without hiking mode the friends button stays top right with its count, and after it too', { tag: '@core' }, async ({ page }) => {
  await signedIn(page, news);
  await openMap(page);
  const friends = page.getByRole('link', { name: 'Friends, 2 new', exact: true });
  await expect(friends).toBeVisible();
  await startHike(page, false);
  await expect(page.getByRole('main').getByRole('button', { name: 'End hike' })).toBeVisible();

  await page.getByRole('link', { name: 'Map', exact: true }).click();
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  await expect(page.getByText('Hike in progress')).toBeVisible();
  await expect(friends).toBeVisible();
  await expect(friends.locator('.badge')).toHaveText('2');
  const at = (await friends.boundingBox())!;
  expect(at.x + at.width).toBeGreaterThan(360 - 16);
  expect(at.y).toBeLessThan((await page.getByRole('button', { name: 'Layers' }).boundingBox())!.y);

  await page.getByRole('link', { name: 'Open', exact: true }).click();
  await page.getByRole('main').getByRole('button', { name: 'End hike' }).click();
  await page.getByRole('dialog', { name: 'End this hike?' }).getByRole('button', { name: 'Save hike' }).click();
  await expect(page.getByText('Hike ended. Nice one.')).toBeVisible();
  await page.getByRole('link', { name: 'Map', exact: true }).click();
  await expect(page.getByRole('link', { name: /^Friends/ })).toBeVisible();
});

test('hiking mode has nothing of Friends, over its own map, the whole map or as it opens again; leaving it brings the button back', { tag: '@core' }, async ({ context, page }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -33.98, longitude: 18.43, accuracy: 8 });
  await signedIn(page, news);
  await startHike(page, true);
  const friends = page.getByRole('link', { name: /^Friends/ });
  const bar = page.getByRole('navigation', { name: 'Hike' });
  await expect(page.getByTestId('hike-strip')).toBeVisible({ timeout: 30_000 });
  await expect(friends).toHaveCount(0);
  await bar.getByRole('button', { name: 'Whole map' }).click();
  await expect(page.getByRole('button', { name: 'Layers' })).toBeVisible();
  await expect(friends).toHaveCount(0);

  // Opened again on the same hike: not even for a moment.
  await page.addInitScript(() => {
    const w = window as Window & { friendsSeen?: boolean };
    new MutationObserver(() => { if (location.search.includes('hike=') && document.querySelector('.bar .right a')) w.friendsSeen = true; }).observe(document, { childList: true, subtree: true });
  });
  await page.reload();
  await expect(page.getByTestId('hike-strip')).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => (window as Window & { friendsSeen?: boolean }).friendsSeen ?? false)).toBe(false);

  // Off to another page and to the ordinary map, the hike still going.
  await page.goto('settings', { waitUntil: 'networkidle' });
  await page.getByRole('link', { name: 'Map', exact: true }).click();
  await expect(page.getByRole('link', { name: /^Back to your hike/ })).toBeVisible();
  await expect(friends).toBeVisible();
  await page.getByRole('link', { name: /^Back to your hike/ }).click();
  await expect(page.getByTestId('hike-strip')).toBeVisible({ timeout: 30_000 });
  await expect(friends).toHaveCount(0);

  await bar.getByRole('button', { name: 'End hike' }).click();
  await page.getByRole('dialog', { name: 'End this hike?' }).getByRole('button', { name: 'Save hike' }).click();
  await expect(page).toHaveURL(/\/hike\?id=/);
  await openMap(page);
  await expect(friends).toBeVisible();
});

test('signed out, the menu keeps your record and the forecast, and leaves Friends to its button', { tag: '@core' }, async ({ page }) => {
  await serveApi(page);
  await openMap(page);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await expect(page.getByRole('menuitem', { name: 'Routes to follow' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: "Places you've been" })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Friends/ })).toHaveCount(0);
  await page.getByRole('menuitem', { name: /^Forecast: / }).click();
  await expect(page.getByRole('dialog', { name: 'Forecast' })).toBeVisible();
  await expect(page.getByRole('menu')).toHaveCount(0);
});

/** What the server answers: `days` days from today, the figures of the first as wide as they come. */
const forecastOf = (days: number) => ({
  fetchedAt: new Date().toISOString(), altitudeM: 1000, hours: [],
  days: Array.from({ length: days }, (_, i) => {
    const d = new Date(Date.now() + i * 86_400_000);
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { date, minC: -3, maxC: 12, rainMm: i ? 0 : 112.4, maxWindKmh: 102 };
  })
});

/** How many lines the row's words are on, and whether any run out of it. */
const rowLines = (page: Page) => page.getByRole('menuitem', { name: /^Forecast: / }).evaluate((row) => {
  const range = document.createRange();
  range.selectNodeContents(row);
  const box = row.getBoundingClientRect();
  const words = [...row.querySelectorAll('span')].flatMap((s) => { range.selectNodeContents(s); return [...range.getClientRects()]; });
  const tops = words.map((r) => (r.top + r.bottom) / 2).sort((a, b) => a - b);
  return {
    lines: tops.filter((t, i) => i === 0 || t - tops[i - 1] > 8).length,
    inside: words.every((r) => r.left >= box.left && r.right <= box.right && r.top >= box.top && r.bottom <= box.bottom),
    height: box.height >= 44
  };
});

test('the forecast row says what it is and how many days there are, on two lines, and opens them', { tag: '@core' }, async ({ page }, testInfo) => {
  let up = true;
  let held: Promise<void> | null = null;
  await page.route('**/api/v1/forecast**', async (route) => {
    await held;
    await (up ? route.fulfill({ json: forecastOf(5), headers: { 'access-control-allow-origin': '*' } }) : route.abort());
  });
  await openMap(page);
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  const row = page.getByRole('menuitem', { name: /^Forecast: / });
  const shot = async (name: string) => testInfo.attach(`menu-${name}`, { body: await page.screenshot(), contentType: 'image/png' });
  const sizes = async (name: string) => {
    for (const [width, height] of [[360, 740], [320, 640]]) {
      await page.setViewportSize({ width, height });
      for (const scale of ['1', '1.25']) {
        // As the Larger text setting does it.
        await page.evaluate((s) => document.documentElement.style.setProperty('--ks-text-scale', s), scale);
        if (width === 320 && scale === '1.25') await shot(name);
        expect(await rowLines(page), `${name} at ${width} px, text ${scale}`).toEqual({ lines: 2, inside: true, height: true });
      }
    }
  };

  await menu.click();
  await expect(page.getByRole('menuitem', { name: 'Forecast: No forecast saved', exact: true })).toBeVisible();
  await sizes('none');
  await row.click();
  const panel = page.getByRole('dialog', { name: 'Forecast' });
  await panel.getByRole('button', { name: 'Update forecast' }).click();
  await expect(panel.getByRole('row')).toHaveCount(6);
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(panel).toHaveCount(0);

  await menu.click();
  await expect(page.getByRole('menuitem', { name: 'Forecast: Today -3–12°, rain 112.4 mm, wind 102 km/h, 5 days', exact: true })).toBeVisible();
  await expect(row).toHaveText(/^\s*Forecast, today\s*5 days\s*-3–12°, rain\s112\smm, wind\s102\skm\/h\s*$/);
  await sizes('saved');

  // Most of a day old and no signal: the figures stay, with their age.
  up = false;
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((k) => k.startsWith('kaapspoor.forecast.'))!;
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), fetchedAt: Date.now() - 23 * 3600_000 }));
  });
  await page.reload();
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  await menu.click();
  await expect(page.getByRole('menuitem', { name: 'Forecast: Today -3–12°, rain 112.4 mm, wind 102 km/h, 23 h old, 5 days', exact: true })).toBeVisible();
  await sizes('old');
  await row.click();
  await expect(panel.getByText('Updated 23 h ago')).toBeVisible();
  await expect(panel.getByRole('row')).toHaveCount(6);

  // While a new one is on its way.
  let release = () => {};
  held = new Promise((r) => { release = r; });
  await panel.getByRole('button', { name: 'Update forecast' }).click();
  await panel.getByRole('button', { name: 'Done' }).click();
  await expect(panel).toHaveCount(0);
  await menu.click();
  await expect(page.getByRole('menuitem', { name: /23 h old, updating…, 5 days$/ })).toBeVisible();
  await sizes('updating');
  release();
  await expect(page.getByRole('menuitem', { name: /23 h old, 5 days$/ })).toBeVisible();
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
