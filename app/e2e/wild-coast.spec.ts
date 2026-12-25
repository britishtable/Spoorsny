import { test, expect, type Page } from '@playwright/test';

// The Wild Coast (the Great Kei mouth to Hluleka) and Pondoland (Port St Johns to the Mtentu), two
// maps that count as one region. Three walks are listed, all OpenStreetMap's named paths: Mphu Tshenge
// at Hluleka, and the two parts of the coast path at Waterfall Bluff. Footpaths end at the rivers they
// cross. Real data; selected by role and copy. Every navigation is relative, so it runs under both
// configs. Pondoland has its own spec.

test.describe.configure({ timeout: 90_000 });

type MapHandle = import('maplibre-gl').Map;

async function ready(page: Page, path = ''): Promise<void> {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('wild-coast-spec')) {
      localStorage.setItem('kaapspoor.region', 'wild-coast');
      sessionStorage.setItem('wild-coast-spec', '1');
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

test('the Wild Coast opens on its own map, from Dwesa to Hluleka, and lists its one named walk', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await expect(page.getByRole('button', { name: 'Region: Wild Coast' })).toBeVisible();
  await expect(rows(page).filter({ hasText: 'Mphu Tshenge' })).toHaveCount(1);
  // The rowing-boat crossing, a street and the half-mapped coast route are not walks.
  await expect(rows(page).filter({ hasText: /Ferry|Street|Drive|Port St\.? Jo/ })).toHaveCount(0);

  const seen = await onMap(page, (map) => ({
    lon: map.getCenter().lng,
    lat: map.getCenter().lat,
    trails: map.queryRenderedFeatures().filter((f) => f.source === 'trails').length
  }));
  // The focus box, not the whole tile box.
  expect(seen.lon).toBeGreaterThan(28.72);
  expect(seen.lon).toBeLessThan(29.42);
  expect(seen.lat).toBeGreaterThan(-32.31);
  expect(seen.lat).toBeLessThan(-31.8);
  expect(seen.trails).toBeGreaterThan(0);
});

test('no path is drawn over the Mtakatyi, which OpenStreetMap crosses by boat, and the paths on its banks are', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await onMap(page, (map) => { map.jumpTo({ center: [29.273, -31.852], zoom: 15 }); });
  const drawn = await onMap(page, (map) => {
    const paths = (p: [number, number]) => {
      const c = map.project(p);
      return map.queryRenderedFeatures([[c.x - 6, c.y - 6], [c.x + 6, c.y + 6]]).filter((f) => f.sourceLayer === 'paths').length;
    };
    const all = map.queryRenderedFeatures().filter((f) => f.sourceLayer === 'paths').length;
    return { middle: paths([29.27305, -31.8521]), all };
  });
  // The paths on both banks are drawn, so the empty middle is the river's.
  expect(drawn.all).toBeGreaterThan(0);
  expect(drawn.middle).toBe(0);
});

test('Mphu Tshenge says that its distance is one way, and whose name it is', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await rows(page).filter({ hasText: 'Mphu Tshenge' }).click();
  await expect(preview(page)).toContainText('The distance and time shown are one way: you come back the same way, about 3.1 km in all.', { timeout: 20_000 });
  await expect(preview(page)).toContainText('Out and back');
  await expect(preview(page)).toContainText('All activities are at own risk.');
});

test('Day hikes opens with one walk, and says that the paths stop at the rivers', { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=day-hikes');
  await expect(page.getByRole('heading', { name: /^Day hikes in / })).toHaveText(/^Day hikes in (the )?Wild Coast · 1$/);
  await expect(page.getByText('No official page read says when any of them can be crossed.')).toBeAttached();
});

test("Dwesa-Cwebe's card gives the hiking permit, the buffalo and no way over the Mbashe", { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=explore');
  await page.getByRole('button', { name: 'Dwesa-Cwebe Nature Reserve', exact: true }).click();
  const c = card(page, 'Dwesa-Cwebe Nature Reserve');
  await expect(c).toBeVisible({ timeout: 20_000 });
  await expect(c).toContainText('Hiking permit');
  await expect(c).toContainText('African buffalo and crocodile');
  await expect(c).toContainText('No page read says how or when the Mbashe can be crossed on foot.');
});

test('Explore lists the written-up places, and says why the long coastal hike is not listed', { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=explore');
  for (const name of ['Hole in the Wall', 'Hluleka Nature Reserve', 'Dwesa-Cwebe Nature Reserve']) {
    await expect(page.getByRole('button', { name, exact: true }).first()).toBeVisible();
  }
  await expect(page.getByText('nothing read shows it can be booked now, and it is not listed.')).toBeAttached();
});

test('the emergency sheet gives both mountain rescue teams, sea rescue, and at Mphu Tshenge the reserve as the way out, on foot', { tag: '@core' }, async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -31.828176, longitude: 29.282244, accuracy: 10 });
  await ready(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Emergency' }).click();
  const sheet = page.getByRole('dialog', { name: 'Emergency' });
  await expect(sheet).toBeVisible();
  for (const n of ['041 585 1555', '073 755 2250', '072 139 4091', '087 094 9774', '10111', '10177', '112']) await expect(sheet).toContainText(n);
  await expect(sheet).not.toContainText('021 937 0300');
  await expect(sheet).toContainText(/Way out: Hluleka Nature Reserve · 2(\.\d)? km on foot/, { timeout: 20_000 });
  await expect(sheet).toContainText('No shelter known within 10 km on foot along the mapped paths.');
});
