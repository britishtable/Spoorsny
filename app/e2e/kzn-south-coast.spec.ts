import { test, expect, type Page } from '@playwright/test';

// The KZN South Coast (KwaZulu-Natal from Durban's southern edge to the Mtamvuna River): Oribi Gorge
// and the Umtamvuna gorge, with Lake Eland, Vernon Crookes, Mpenjati and the coast towns. Five walks
// are listed: four of OpenStreetMap's named paths, and Nkonka, drawn on the mapped path under the line
// of the reserve's own map. Real data; selected by role and copy. Every navigation is relative, so it
// runs under both configs.

test.describe.configure({ timeout: 90_000 });

type MapHandle = import('maplibre-gl').Map;

async function ready(page: Page, path = ''): Promise<void> {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('kzn-south-coast-spec')) {
      localStorage.setItem('kaapspoor.region', 'kzn-south-coast');
      sessionStorage.setItem('kzn-south-coast-spec', '1');
    }
  });
  await page.goto(path);
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
}

/** Waits for the map to settle (idle, or loaded and still on two looks), then runs `fn` against it. */
async function onMap<T>(page: Page, fn: (map: MapHandle) => T | Promise<T>): Promise<T> {
  return page.evaluate(async (src) => {
    const map = (document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap: MapHandle }).__maplibreMap;
    if (!map.loaded() || map.isMoving()) {
      await new Promise<void>((resolve) => {
        let still = 0;
        const look = setInterval(() => {
          still = map.loaded() && !map.isMoving() ? still + 1 : 0;
          if (still >= 2) done();
        }, 250);
        const done = () => {
          clearInterval(look);
          resolve();
        };
        map.once('idle', done);
      });
    }
    // eslint-disable-next-line no-new-func
    return new Function('map', `return (${src})(map);`)(map);
  }, fn.toString());
}

const rows = (page: Page) => page.getByTestId('route-link');
const preview = (page: Page) => page.getByLabel('Route preview');
const card = (page: Page, name: string) => page.getByRole('dialog', { name });

test('the KZN South Coast opens on its own map, on the two gorges, and lists five walks and no beach or estate path', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await expect(page.getByRole('button', { name: 'Region: KZN South Coast' })).toBeVisible();
  for (const name of ['Fish Eagle Trail', 'Hoopoe Falls Trail', 'Mziki Trail', 'Nkonka Trail', 'Samango Waterfalls Trail']) {
    await expect(rows(page).filter({ hasText: name })).toHaveCount(1);
  }
  // Numbered township lanes, a path among houses and the seafront are not walks.
  await expect(rows(page).filter({ hasText: /Lane|Imfongosi|Promenade|Beach/ })).toHaveCount(0);

  const seen = await onMap(page, (map) => ({
    lon: map.getCenter().lng,
    lat: map.getCenter().lat,
    trails: map.queryRenderedFeatures().filter((f) => f.source === 'trails').length
  }));
  // The focus box, not the whole tile box.
  expect(seen.lon).toBeGreaterThan(30.13);
  expect(seen.lon).toBeLessThan(30.48);
  expect(seen.lat).toBeGreaterThan(-31.08);
  expect(seen.lat).toBeLessThan(-30.66);
  expect(seen.trails).toBeGreaterThan(0);
});

test('Day hikes opens with five walks, and says that no page gives the condition of the paths', { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=day-hikes');
  await expect(page.getByRole('heading', { name: /^Day hikes in / })).toHaveText(/^Day hikes in KZN South Coast · 5$/);
  await expect(page.getByText('No page read says whether any of them is closed now, so ask before you go.')).toBeVisible();
});

test("the Fish Eagle Trail says its start is not on Ezemvelo's map, and carries Ezemvelo's words on the scramble", { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await rows(page).filter({ hasText: 'Fish Eagle Trail' }).click();
  await expect(preview(page)).toContainText('includes a steep scramble back down to the river', { timeout: 20_000 });
  await expect(preview(page)).toContainText('it is recommended for fit hikers');
  await expect(preview(page)).toContainText('Do not take that road as the way in');
  await expect(preview(page)).not.toContainText('(estimate)');
});

test("the Nkonka Trail says whose map it is from and that it comes back the same way", { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await rows(page).filter({ hasText: 'Nkonka Trail' }).click();
  await expect(preview(page)).toContainText('to the end of the mapped path, and back the same way.', { timeout: 20_000 });
  await expect(preview(page)).toContainText('Ezemvelo KZN Wildlife, November 2025');
  await expect(preview(page)).toContainText('5.4 km there and back');
});

test('the walks to the waterfalls are given there and back, and Mziki, which ends at the camp, is not', { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=day-hikes');
  for (const [name, km] of [['Hoopoe Falls Trail', '8.1 km there and back'], ['Samango Waterfalls Trail', '1.5 km there and back'], ['Nkonka Trail', '5.4 km there and back']]) {
    await expect(rows(page).filter({ hasText: name })).toContainText(km);
  }
  await expect(rows(page).filter({ hasText: 'Mziki Trail' })).toContainText('4.1 km');
  await expect(rows(page).filter({ hasText: 'Mziki Trail' })).not.toContainText('there and back');
});

test("Oribi Gorge's card gives Ezemvelo's hours, its caution on the river, and says its tariff has run out", { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=explore');
  await page.getByRole('button', { name: 'Oribi Gorge Nature Reserve', exact: true }).click();
  const c = card(page, 'Oribi Gorge Nature Reserve');
  await expect(c).toBeVisible({ timeout: 20_000 });
  await expect(c).toContainText('R50 adults (old tariff)');
  await expect(c).toContainText('tariff that ended on 31 October 2026. No newer one was found');
  await expect(c).toContainText('Visitors should exercise caution after heavy rains when water levels rise.');
});

test('nothing about access is said of the Red Desert, whose own page could not be read', async ({ page }) => {
  await ready(page, '?for=explore');
  await page.getByRole('button', { name: 'Red Desert Nature Reserve', exact: true }).click();
  const c = card(page, 'Red Desert Nature Reserve');
  await expect(c).toContainText('Bare red sand hills', { timeout: 20_000 });
  await expect(c).not.toContainText(/visit themselves|entrance fee|Getting in/i);
});

test('Explore lists the written-up places, and Vernon Crookes sends the reader to Ezemvelo for access', { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=explore');
  await expect(page.getByRole('heading', { name: /^Explore in / })).toHaveText(/^Explore in KZN South Coast · \d+$/);
  for (const name of ["Lehr's Falls", 'Lake Eland suspension bridge', 'Botha House', 'Red Desert Nature Reserve']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Vernon Crookes Nature Reserve', exact: true }).click();
  await expect(card(page, 'Vernon Crookes Nature Reserve')).toContainText('For current access and permit requirements', { timeout: 20_000 });
});

test("the emergency sheet leads with the province's mountain rescue and says how far Durban's line reaches", { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Emergency' }).click();
  const sheet = page.getByRole('dialog', { name: 'Emergency' });
  await expect(sheet).toBeVisible();
  for (const n of ['072 139 4091', '10111', '10177', '112', '087 094 9774', '031 361 0000']) await expect(sheet).toContainText(n);
  await expect(sheet).toContainText('Amanzimtoti to Umkomaas only');
  // Never the Western Cape's line, nor the KZN line two MCSA lists disagree on.
  for (const n of ['021 937 0300', '0800 205 334']) await expect(sheet).not.toContainText(n);
});

test('on the Hoopoe Falls Trail the emergency sheet names the bridge picnic site, on foot, and no shelter', { tag: '@core' }, async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -30.714766, longitude: 30.250669, accuracy: 10 });
  await ready(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Emergency' }).click();
  const sheet = page.getByRole('dialog', { name: 'Emergency' });
  await expect(sheet).toContainText(/Way out: Oribi Gorge bridge picnic site · 4(\.\d)? km on foot/, { timeout: 20_000 });
  await expect(sheet).toContainText('No shelter known within 10 km on foot along the mapped paths.');
});
