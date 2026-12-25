import { test, expect, type Page } from '@playwright/test';

// Pondoland (Port St Johns and Silaka to Mkambati and the Mtentu), the Wild Coast's other map. Two
// walks are listed, both parts of the one long coast path from Mbotyi: Waterfall Bluff and Cathedral
// Rock, with a gap at the river between them that OpenStreetMap marks as a ford. Real data; selected
// by role and copy. Every navigation is relative, so it runs under both configs.

test.describe.configure({ timeout: 90_000 });

type MapHandle = import('maplibre-gl').Map;

async function ready(page: Page, path = ''): Promise<void> {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('pondoland-spec')) {
      localStorage.setItem('kaapspoor.region', 'pondoland');
      sessionStorage.setItem('pondoland-spec', '1');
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

test('Pondoland opens on its own map, from Port St Johns to the Mtentu, and lists its two walks', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await expect(page.getByRole('button', { name: 'Region: Pondoland' })).toBeVisible();
  for (const name of ['Waterfall Bluff', 'Cathedral Rock']) await expect(rows(page).filter({ hasText: name })).toHaveCount(1);
  await expect(rows(page).filter({ hasText: /Street|Port St\.? Jo/ })).toHaveCount(0);

  const seen = await onMap(page, (map) => ({
    lon: map.getCenter().lng,
    lat: map.getCenter().lat,
    trails: map.queryRenderedFeatures().filter((f) => f.source === 'trails').length
  }));
  expect(seen.lon).toBeGreaterThan(29.45);
  expect(seen.lon).toBeLessThan(30.03);
  expect(seen.lat).toBeGreaterThan(-31.68);
  expect(seen.lat).toBeLessThan(-31.22);
  expect(seen.trails).toBeGreaterThan(0);
});

test('Waterfall Bluff gives its line there and back, and says that it is not the long walk from Mbotyi', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await rows(page).filter({ hasText: 'Waterfall Bluff' }).click();
  await expect(preview(page)).toContainText('This is not the long walk from Mbotyi.', { timeout: 20_000 });
  await expect(preview(page)).toContainText('28 km there and back for that walk');
  await expect(preview(page)).toContainText('experienced hikers');
  await expect(preview(page)).toContainText('6.8 km there and back');
});

test('Cathedral Rock is drawn with a gap at the river, and its card says that it is a ford with no bridge', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await rows(page).filter({ hasText: 'Cathedral Rock' }).click();
  await expect(preview(page)).toContainText('OpenStreetMap marks the path there as a ford, with no bridge, and no page read says when it can be crossed.', { timeout: 20_000 });
  await expect(preview(page)).toContainText('3.1 km mapped');
  // In two pieces, so its figures stay the line's, and its note says how it is walked.
  await expect(preview(page)).toContainText('it is walked there and back: the distance shown is of the mapped line once');
});

test('Day hikes opens with two walks, and gives the crime notice with its date', { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=day-hikes');
  await expect(page.getByRole('heading', { name: /^Day hikes in / })).toHaveText(/^Day hikes in Pondoland · 2$/);
  await expect(page.getByText('After a meeting on 26 April 2023')).toBeAttached();
});

test("Mkambati's card says that its walks have no names on the map, and gives no fee it did not find", { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=explore');
  await page.getByRole('button', { name: 'Mkambati Nature Reserve', exact: true }).click();
  const c = card(page, 'Mkambati Nature Reserve');
  await expect(c).toBeVisible({ timeout: 20_000 });
  await expect(c).toContainText('Self-guided nature walks');
  await expect(c).toContainText("No day visitor's fee for now was found");
});

test('Explore lists the falls and Silaka', { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=explore');
  for (const name of ['Magwa Falls', 'Silaka Nature Reserve', 'Mkambati Nature Reserve']) {
    await expect(page.getByRole('button', { name, exact: true }).first()).toBeVisible();
  }
});

test('above Cathedral Rock the emergency sheet names Mbotyi, on foot, and the river mouth on the way', { tag: '@core' }, async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -31.434554, longitude: 29.809105, accuracy: 10 });
  await ready(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Emergency' }).click();
  const sheet = page.getByRole('dialog', { name: 'Emergency' });
  await expect(sheet).toContainText(/Way out: Mbotyi · 9(\.\d)? km on foot/, { timeout: 20_000 });
  await expect(sheet).toContainText('Mkhosi River mouth, with no bridge mapped');
});
