import { test, expect, type Page } from '@playwright/test';

// The KZN Midlands (KwaZulu-Natal): Howick, the uMngeni valley, the Karkloof and Pietermaritzburg's
// reserves. The walks listed are Bisley's two trails, drawn on mapped ways under the lines of the
// reserve's own map; the named paths on private estates are drawn and not listed. Real data; selected by role and copy. Every navigation is
// relative, so it runs under both configs.

test.describe.configure({ timeout: 90_000 });

type MapHandle = import('maplibre-gl').Map;

async function ready(page: Page, path = ''): Promise<void> {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('kzn-midlands-spec')) {
      localStorage.setItem('kaapspoor.region', 'kzn-midlands');
      sessionStorage.setItem('kzn-midlands-spec', '1');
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

test('the KZN Midlands open on their own map, Howick to Pietermaritzburg, and list no path on a private estate', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await expect(page.getByRole('button', { name: 'Region: KZN Midlands' })).toBeVisible();
  for (const name of ['Bisley Hiking Trail', 'Bisley Birding Trail']) {
    await expect(rows(page).filter({ hasText: name })).toHaveCount(1);
  }
  // Hilton College's and Mbona's paths, and one whose owner is not known, are drawn and not listed.
  await expect(rows(page).filter({ hasText: /Ellis Hut|Falcon Hut|Voortrekker Trek|Rainbow Ramble|Woodland walk/ })).toHaveCount(0);

  const seen = await onMap(page, (map) => ({
    lon: map.getCenter().lng,
    lat: map.getCenter().lat,
    trails: map.queryRenderedFeatures().filter((f) => f.source === 'trails').length
  }));
  // The focus box, not the whole tile box.
  expect(seen.lon).toBeGreaterThan(30.13);
  expect(seen.lon).toBeLessThan(30.42);
  expect(seen.lat).toBeGreaterThan(-29.67);
  expect(seen.lat).toBeLessThan(-29.38);
  expect(seen.trails).toBeGreaterThan(0);
});

test('Day hikes opens with what is known of the Midlands walks, and no multi-day hike is offered', { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=day-hikes');
  await expect(page.getByRole('heading', { name: /^Day hikes in / })).toHaveText(/^Day hikes in KZN Midlands · 2$/);
  await expect(rows(page).filter({ hasText: 'Blinkwater' })).toHaveCount(0);
});

test("Bisley's hiking trail says whose map it is from and that two stretches are not drawn", { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await rows(page).filter({ hasText: 'Bisley Hiking Trail' }).click();
  await expect(preview(page)).toContainText('Two stretches are not drawn', { timeout: 20_000 });
  await expect(preview(page)).toContainText('Bisley Nature Reserve map');
  await expect(preview(page)).toContainText('KZN Midlands');
  // Three pieces are drawn, 3.5 km of the 5 km the reserve gives: both are said, and no time.
  await expect(preview(page)).toContainText("5 km (the reserve's map)");
  await expect(preview(page)).toContainText('3.5 km');
  await expect(preview(page)).not.toContainText('(estimate)');
});

test("the uMngeni valley's card gives WESSA's levy and its words on closures", { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=explore');
  await page.getByRole('button', { name: 'uMngeni Valley Nature Reserve', exact: true }).click();
  const c = card(page, 'uMngeni Valley Nature Reserve');
  await expect(c).toBeVisible({ timeout: 20_000 });
  await expect(c).toContainText('R40 adults');
  await expect(c).toContainText('seasonal closures, signage and other access-management measures');
});

test('Explore lists the written-up places, and Howick Falls does not call the gorge walk open', { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=explore');
  await expect(page.getByRole('heading', { name: /^Explore in / })).toHaveText(/^Explore in KZN Midlands · \d+$/);
  for (const name of ['Howick Falls', 'Mandela Capture Site', 'Ferncliffe Forest']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Howick Falls', exact: true }).click();
  const c = card(page, 'Howick Falls');
  await expect(c).toBeVisible({ timeout: 20_000 });
  await expect(c).toContainText('Place of the Tall One');
  await expect(c).toContainText('No page read says that walk is open.');
});

test("the emergency sheet leads with the province's mountain rescue, then each town's own line", { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Emergency' }).click();
  const sheet = page.getByRole('dialog', { name: 'Emergency' });
  await expect(sheet).toBeVisible();
  for (const n of ['072 139 4091', '033 845 5911', '080 003 3911', '033 239 9276', '10111', '10177', '112']) await expect(sheet).toContainText(n);
  // Never Durban's or the Western Cape's line, and never the KZN line two MCSA lists disagree on.
  for (const n of ['031 361 0000', '021 937 0300', '0800 205 334']) await expect(sheet).not.toContainText(n);
});

test("at Bisley the emergency sheet names the reserve's main entrance, on foot", { tag: '@core' }, async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -29.66563, longitude: 30.39835, accuracy: 10 });
  await ready(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Emergency' }).click();
  const sheet = page.getByRole('dialog', { name: 'Emergency' });
  await expect(sheet).toContainText(/Way out: Bisley main entrance · 1\.\d km on foot/, { timeout: 20_000 });
  await expect(sheet).toContainText('No shelter known within 10 km on foot along the mapped paths.');
});
