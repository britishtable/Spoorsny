import { test, expect, type Page } from '@playwright/test';

// Durban (KwaZulu-Natal): the first city region since Cape Town. Its map is built without the
// street footpaths (tools/tiles/off_street.py), so no numbered township lane is drawn or listed;
// Krantzkloof's trails carry the reserve's own distances, warnings and closures; the emergency sheet
// leads with the municipality's line. Real data; selected by role and copy. Every navigation is
// relative, so it runs under both configs.

test.describe.configure({ timeout: 90_000 });

type MapHandle = import('maplibre-gl').Map;

async function ready(page: Page, path = ''): Promise<void> {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('durban-spec')) {
      localStorage.setItem('kaapspoor.region', 'durban');
      sessionStorage.setItem('durban-spec', '1');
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

test('Durban opens on its own map, Kloof to the beachfront, and lists trails but no street footpath', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await expect(page.getByRole('button', { name: 'Region: Durban' })).toBeVisible();
  for (const name of ['Mpithi Trail', 'Beacon Trail', 'Kloof Falls Trail', 'Long Shadows Trail', 'Virginia Bush']) {
    await expect(rows(page).filter({ hasText: name })).toHaveCount(1);
  }
  // No lane named by its street-register number, no street, and neither of the two relations left out.
  await expect(rows(page).filter({ hasText: /\d{4,6} (Track|Street)|parkrun|uShaka/ })).toHaveCount(0);

  // The two paved beachfront promenades are drawn on the map and not listed as walks.
  await expect(rows(page).filter({ hasText: 'Promenade' })).toHaveCount(0);

  const seen = await onMap(page, (map) => ({
    lon: map.getCenter().lng,
    lat: map.getCenter().lat,
    paths: map.queryRenderedFeatures().filter((f) => f.source === 'trails').length,
    // Every named path the loaded tiles carry: none is a register number.
    lanes: map
      .querySourceFeatures('trails', { sourceLayer: 'paths' })
      .map((f) => String(f.properties?.name ?? ''))
      .filter((n) => /^\d{4,6}\s+\w+$/.test(n)).length
  }));
  // The focus box, not the whole tile box.
  expect(seen.lon).toBeGreaterThan(30.76);
  expect(seen.lon).toBeLessThan(31.06);
  expect(seen.lat).toBeGreaterThan(-29.92);
  expect(seen.lat).toBeLessThan(-29.72);
  expect(seen.paths).toBeGreaterThan(0);
  expect(seen.lanes).toBe(0);
  const drawn = await onMap(page, (map) =>
    map.querySourceFeatures('trails', { sourceLayer: 'paths' }).map((f) => String(f.properties?.name ?? ''))
  );
  expect(drawn).toContain('Durban Promenade');
});

test('Day hikes lists Durban\'s trails as mapped paths, with no written guide and no multi-day hike', { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=day-hikes');
  await expect(page.getByRole('heading', { name: /^Day hikes in / })).toHaveText(/^Day hikes in Durban · \d+$/);
  await expect(rows(page).filter({ hasText: 'Mpithi Trail' })).toHaveCount(1);
  await expect(rows(page).filter({ hasText: 'Beacon Trail' })).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Mapped paths' })).toBeVisible();
  // A path named only "Trail" is drawn and not listed. A row's text runs on into its length ("Trail0.7 km").
  await expect(rows(page).locator('.title').filter({ hasText: /^Trail(?! )/ })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Written guides' })).toHaveCount(0);
});

test("a Krantzkloof trail says what the reserve's own map says: the Forest Trail is closed beyond its upper section", { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await rows(page).filter({ hasText: 'Forest Trail' }).click();
  await expect(preview(page)).toContainText('a short (but moderately steep) section of the longer Forest Trail, which is currently closed', { timeout: 20_000 });
  await expect(preview(page)).toContainText('Most of this line is closed.');
  await expect(preview(page)).toContainText('read 24 December 2026');
});

test('wherever the Forest Trail is listed with its length, its closure is said beside it', { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=day-hikes');
  const row = rows(page).filter({ hasText: 'Forest Trail' });
  await expect(row).toContainText('4.9 km');
  await expect(row).toContainText('Closure notice, undated (may have changed)');
  await page.goto('area/durban');
  const listed = page.locator('.routes li').filter({ hasText: 'Forest Trail' });
  await expect(listed).toContainText('4.9 km');
  await expect(listed).toContainText('Closure notice, undated (may have changed)');
});

test("Explore lists Krantzkloof's written-up places, and Kloof Falls opens with the reserve's own account of it", { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=explore');
  await expect(page.getByRole('heading', { name: /^Explore in / })).toHaveText(/^Explore in Durban · \d+$/);
  for (const name of ['Kloof Falls', 'Mpithi Falls', 'The Cellar', 'Rumdoodle']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Kloof Falls', exact: true }).click();
  const c = card(page, 'Kloof Falls');
  await expect(c).toBeVisible({ timeout: 20_000 });
  await expect(c).toContainText('the highest falls in the reserve');
  await expect(c).toContainText('kknr.org.za');
});

test("the emergency sheet leads with eThekwini's line, then mountain rescue, Krantzkloof's own number and sea rescue", { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Emergency' }).click();
  const sheet = page.getByRole('dialog', { name: 'Emergency' });
  await expect(sheet).toBeVisible();
  for (const n of ['031 361 0000', '072 139 4091', '031 941 4070', '10111', '087 094 9774']) await expect(sheet).toContainText(n);
  await expect(sheet).toContainText('Krantzkloof Nature Reserve emergency contact (the reserve only)');
  // Never the Western Cape's number, and never the KZN line two MCSA lists disagree on.
  await expect(sheet).not.toContainText('021 937 0300');
  await expect(sheet).not.toContainText('0800 205 334');
});
