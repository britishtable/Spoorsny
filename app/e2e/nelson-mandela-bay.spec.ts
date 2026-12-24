import { test, expect, type Page } from '@playwright/test';

// Nelson Mandela Bay (Eastern Cape): the reserves and coast round Gqeberha. Its own map on the
// Van Stadens to Cape Recife focus, the named reserve trails and no street, place cards and trail
// notes in the municipality's words, and the Eastern Cape's rescue lines with the NSRI for the sea.
// Real data; selected by role and copy. Every navigation is relative, so it runs under both configs.

test.describe.configure({ timeout: 90_000 });

type MapHandle = import('maplibre-gl').Map;
const THREE = 'A minimum number of three persons is recommended as a safety precaution.';

async function ready(page: Page, path = ''): Promise<void> {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('nelson-mandela-bay-spec')) {
      localStorage.setItem('kaapspoor.region', 'nelson-mandela-bay');
      sessionStorage.setItem('nelson-mandela-bay-spec', '1');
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
const purpose = (page: Page, name: RegExp) => page.getByRole('group', { name: 'What are you here for?' }).getByRole('button', { name });

test('Nelson Mandela Bay opens on its own map, Van Stadens to Cape Recife, and lists reserve trails, not streets', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await expect(page.getByRole('button', { name: 'Region: Nelson Mandela Bay' })).toBeVisible();
  for (const name of ['Sacramento Trail', 'Guinea Fowl Trail', 'Lady Slipper Trail', 'De Stades Trail', 'Aloe Trail', 'Forest Walk']) {
    await expect(rows(page).filter({ hasText: name })).toHaveCount(1);
  }
  // A paved footway beside a road carries the road's name in OpenStreetMap: it is not a trail.
  await expect(rows(page).filter({ hasText: /Road|Street|Avenue|Drive/ })).toHaveCount(0);
  // Day hikes and Explore are the ways in. There is no multi-day hike here and no scramble.
  await expect(purpose(page, /^Day hikes, \d+ routes$/)).toBeVisible();
  await expect(purpose(page, /^Explore/)).toBeVisible();
  await expect(purpose(page, /^Multi-day/)).toHaveCount(0);
  await expect(purpose(page, /^Scrambles/)).toHaveCount(0);

  const seen = await onMap(page, (map) => ({
    lon: map.getCenter().lng,
    lat: map.getCenter().lat,
    paths: map.queryRenderedFeatures().filter((f) => f.source === 'trails').length
  }));
  // The focus box, not the whole tile box.
  expect(seen.lon).toBeGreaterThan(25.3);
  expect(seen.lon).toBeLessThan(25.6);
  expect(seen.lat).toBeGreaterThan(-34.02);
  expect(seen.lat).toBeLessThan(-33.88);
  expect(seen.paths).toBeGreaterThan(0);
});

test("the Sacramento Trail says what the municipality says: its length, its hours and how many to walk with", { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=day-hikes');
  await expect(page.getByRole('heading', { name: /^Day hikes in / })).toHaveText(/^Day hikes in Nelson Mandela Bay · \d+$/);
  await rows(page).filter({ hasText: 'Sacramento Trail' }).click();
  await expect(preview(page)).toBeVisible({ timeout: 20_000 });
  await expect(preview(page)).toContainText('a circular route of 7.9 km, 3 to 4 hours, graded easy');
  // The line is shorter than the trail, and says so.
  await expect(preview(page)).toContainText('The line drawn here is only what OpenStreetMap has in its Sacramento Trail relation');
  await expect(preview(page)).toContainText(THREE);
  // The municipality's two pages disagree about dogs: both are given, neither is chosen.
  await expect(preview(page)).toContainText('Dogs on a leash are allowed but only on the lower trail');
  await expect(preview(page)).toContainText('Dogs on a leash are allowed only along the beach');
  await expect(preview(page)).toContainText("Nelson Mandela Bay Tourism (the municipality's tourism office)");
});

test("Explore lists the reserves and the written-up places, and Cape Recife's card gives the permit rule in the municipality's words", { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=explore');
  await expect(page.getByRole('heading', { name: /^Explore in / })).toHaveText(/^Explore in Nelson Mandela Bay · \d+$/);
  for (const name of ['Sardinia Bay Nature Reserve', 'Van Stadens Wild Flower Reserve', 'The Island Nature Reserve', 'Sacramento Memorial', 'Falcon Rock']) {
    await expect(page.getByRole('button', { name: new RegExp(`^${name}`) })).toBeVisible();
  }
  await page.getByRole('button', { name: /^Cape Recife Nature Reserve/ }).click();
  const c = card(page, 'Cape Recife Nature Reserve');
  await expect(c).toBeVisible({ timeout: 20_000 });
  await expect(c).toContainText('Checked 24 Dec 2026');
  await expect(c).toContainText('nmbt.co.za');
  await c.getByText('Getting in', { exact: true }).click();
  await expect(c).toContainText('No permit is required for hikers leaving their vehicles outside the entrance gate at Pine Lodge.');
  await c.getByText('Safety', { exact: true }).click();
  await expect(c).toContainText(THREE);
});

test('the emergency sheet gives the Eastern Cape mountain rescue lines and the NSRI for the sea, and names no shelter', { tag: '@core' }, async ({ page, context }) => {
  // Standing at the Sacramento cannon.
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -34.04032, longitude: 25.5339, accuracy: 10 });
  await ready(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Emergency' }).click();
  const sheet = page.getByRole('dialog', { name: 'Emergency' });
  await expect(sheet).toBeVisible();
  for (const n of ['041 585 1555', '073 755 2250', '087 094 9774', '10177', '112']) await expect(sheet).toContainText(n);
  await expect(sheet).toContainText('NSRI sea rescue');
  // Never the Western Cape's number.
  await expect(sheet).not.toContainText('021 937 0300');
  // No hut or shelter is written up in this region: the one place named is the way out, the car park
  // by the cannon, with the compass note beside its bearing.
  await expect(sheet).toContainText('Sacramento Trail car park', { timeout: 20_000 });
  await expect(sheet.getByRole('heading', { name: 'Nearest shelter and way out' }).locator('xpath=..').locator('strong')).toHaveCount(1);
  await expect(sheet).toContainText('No shelter known within 10 km on foot along the mapped paths.');
  await expect(sheet).toContainText('Bearings are true');
});
