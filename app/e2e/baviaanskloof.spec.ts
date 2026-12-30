import { test, expect, type Page } from '@playwright/test';

// The Baviaanskloof (Eastern Cape): Nuwekloof to the Kouga Dam. Its own map, four short walks on farms
// and camps that each say who may walk them, the Leopard Trail's partial line that says it is not the
// whole trail, and a reserve card with the buffalo notice and the road's two accounts. Real data;
// selected by role and copy. Every navigation is relative, so it runs under both configs.

test.describe.configure({ timeout: 90_000 });

type MapHandle = import('maplibre-gl').Map;

async function ready(page: Page, path = ''): Promise<void> {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('baviaanskloof-spec')) {
      localStorage.setItem('kaapspoor.region', 'baviaanskloof');
      sessionStorage.setItem('baviaanskloof-spec', '1');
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

test('the Baviaanskloof opens on its own map at the Willowmore end, and offers no multi-day hike it cannot draw', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await expect(page.getByRole('button', { name: 'Region: Baviaanskloof' })).toBeVisible();
  for (const name of ['Leopard Trail', 'Cedar Falls', 'Watervalkloof', 'Voetpad se kloof', 'Dam se kloof']) {
    await expect(rows(page).filter({ hasText: name })).toHaveCount(1);
  }
  // The box stops short of the Garden Route's Cycad Trail; the 4x4 tracks are drawn, not listed.
  await expect(rows(page).filter({ hasText: /Cycad|Dooringkloof|Bosrug/ })).toHaveCount(0);
  await expect(purpose(page, /^Day hikes, \d+ routes$/)).toBeVisible();
  await expect(purpose(page, /^Explore/)).toBeVisible();
  await expect(purpose(page, /^(Multi-day|Scrambles)/)).toHaveCount(0);

  const seen = await onMap(page, (map) => ({
    lon: map.getCenter().lng,
    lat: map.getCenter().lat,
    trails: map.queryRenderedFeatures().filter((f) => f.source === 'trails').length
  }));
  // The focus box, not the whole tile box.
  expect(seen.lon).toBeGreaterThan(23.6);
  expect(seen.lon).toBeLessThan(24.06);
  expect(seen.lat).toBeGreaterThan(-33.65);
  expect(seen.lat).toBeLessThan(-33.47);
  expect(seen.trails).toBeGreaterThan(0);
});

test("the Leopard Trail's line says it is not the whole trail and must not be followed", { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await rows(page).filter({ hasText: 'Leopard Trail' }).click();
  await expect(preview(page)).toContainText('This line is not the whole trail: do not use it to find the way.', { timeout: 20_000 });
  await expect(preview(page)).toContainText('you walk it only on a booking');
});

test('Day hikes leaves the Leopard Trail out, and each walk says who may walk it', { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=day-hikes');
  await expect(page.getByRole('heading', { name: /^Day hikes in / })).toHaveText(/^Day hikes in Baviaanskloof · 4$/);
  await expect(rows(page).filter({ hasText: 'Leopard Trail' })).toHaveCount(0);
  // Cedar Falls and Watervalkloof give the whole walk; the two at Kamerkloof, with no published length, the line once.
  await expect(rows(page).filter({ hasText: 'Cedar Falls' })).toContainText('6.5 km there and back');
  await expect(rows(page).filter({ hasText: 'Watervalkloof' })).toContainText('3.3 km there and back');
  for (const name of ['Voetpad se kloof', 'Dam se kloof']) await expect(rows(page).filter({ hasText: name })).not.toContainText('there and back');
  await rows(page).filter({ hasText: 'Cedar Falls' }).click();
  await expect(preview(page)).toContainText('The hike is only for guests staying in Cedar Falls Base Camp accommodation.', { timeout: 20_000 });
  await expect(preview(page)).toContainText('you will need to swim a few metres to get through a narrow gorge');

  await ready(page, '?for=day-hikes');
  await rows(page).filter({ hasText: 'Watervalkloof' }).click();
  await expect(preview(page)).toContainText('day visitors have to get a permit from Bo-Kloof reception', { timeout: 20_000 });
});

test("the reserve's card gives its buffalo notice with its date, and both accounts of the Patensie road", { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=explore');
  await expect(page.getByRole('heading', { name: /^Explore in / })).toHaveText(/^Explore in Baviaanskloof · \d+$/);
  await page.getByRole('button', { name: 'Baviaanskloof Nature Reserve', exact: true }).click();
  const c = card(page, 'Baviaanskloof Nature Reserve');
  await expect(c).toBeVisible({ timeout: 20_000 });
  await expect(c).toContainText('The road from Patensie remains closed and inaccessible to all vehicles.');
  await expect(c).toContainText('Open to 4x4 vehicles only.');
  await expect(c).toContainText('notice of 17 May 2012');
  await expect(c).toContainText('Buffalo are dangerous and extreme caution is to be exercised at all times');
  await expect(c).toContainText('Phone before you go: Komdomo office 087 286 6494');
});

test("the emergency sheet has the Eastern Cape's mountain rescue, the compass note, and a way out on foot from Cedar Falls", { tag: '@core' }, async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -33.6036, longitude: 23.7185, accuracy: 10 });
  await ready(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Emergency' }).click();
  const sheet = page.getByRole('dialog', { name: 'Emergency' });
  await expect(sheet).toBeVisible();
  for (const n of ['041 585 1555', '073 755 2250', '10177', '10111', '112']) await expect(sheet).toContainText(n);
  // Never the Western Cape's line.
  await expect(sheet).not.toContainText('021 937 0300');
  await expect(sheet).toContainText('There is no cell phone reception on the trail');
  await expect(sheet).toContainText('On a compass, add about 29° (declination here is about 29° west).');
  await expect(sheet).toContainText(/Way out: Cedar Falls Base Camp · [34]\.?\d* km on foot/, { timeout: 20_000 });
  // Every hut and cave here is booked or locked.
  await expect(sheet).toContainText('No shelter known within 10 km on foot along the mapped paths.');
});
