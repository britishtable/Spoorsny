import { test, expect, type Page } from '@playwright/test';

// Magoebaskloof (Limpopo): Haenertsburg, the Woodbush forests and the Wolkberg. Its own map, SAFCOL's
// hut trail as one three-day hike, trail notes and place cards that say where two sources disagree and
// where no managing body's page was found, and the Gauteng rescue team's lines, which cover Limpopo.
// Real data; selected by role and copy. Every navigation is relative, so it runs under both configs.

test.describe.configure({ timeout: 90_000 });

type MapHandle = import('maplibre-gl').Map;
const HUTS = 'Magoebaskloof Hiking Trail: three-day loop';

async function ready(page: Page, path = ''): Promise<void> {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('magoebaskloof-spec')) {
      localStorage.setItem('kaapspoor.region', 'magoebaskloof');
      sessionStorage.setItem('magoebaskloof-spec', '1');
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

const day = (page: Page, n: number) => preview(page).getByRole('button', { name: new RegExp(`^Day ${n} `) });

test('Magoebaskloof opens on its own map, the hut trail to the Wolkberg, and lists its mapped trails once each', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await expect(page.getByRole('button', { name: 'Region: Magoebaskloof' })).toBeVisible();
  for (const name of ['Louis Changuion Trail', 'Iron Crown Trail', 'Serala Trail', HUTS]) {
    await expect(rows(page).filter({ hasText: name })).toHaveCount(1);
  }
  // The three relations the hike walks are the hike, not rows of their own.
  await expect(rows(page).filter({ hasText: /Hiking Trail Route [123]/ })).toHaveCount(0);
  // Paths in the grounds of a hotel and a guest farm are drawn but not listed.
  await expect(rows(page).filter({ hasText: /Bramasole|River Walk/ })).toHaveCount(0);
  await expect(purpose(page, /^Day hikes, \d+ routes$/)).toBeVisible();
  await expect(purpose(page, /^Explore/)).toBeVisible();
  await expect(purpose(page, /^Multi-day/)).toBeVisible();

  const seen = await onMap(page, (map) => ({
    lon: map.getCenter().lng,
    lat: map.getCenter().lat,
    paths: map.queryRenderedFeatures().filter((f) => f.source === 'trails').length
  }));
  // The focus box, not the whole tile box.
  expect(seen.lon).toBeGreaterThan(29.93);
  expect(seen.lon).toBeLessThan(30.1);
  expect(seen.lat).toBeGreaterThan(-24.0);
  expect(seen.lat).toBeLessThan(-23.83);
  expect(seen.paths).toBeGreaterThan(0);
});

test("SAFCOL's hut trail is one three-day hike: booked in SAFCOL's words, its stages credited, its line all mapped", { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=multi-day');
  await expect(page.getByRole('heading', { name: /^Multi-day hikes in / })).toHaveText('Multi-day hikes in Magoebaskloof · 1');
  await rows(page).filter({ hasText: HUTS }).click();
  await expect(day(page, 1)).toBeVisible({ timeout: 20_000 });
  await expect(day(page, 1)).toContainText('Dokolewa Pools Hut to Seepsteen Hut');
  await expect(day(page, 3)).toContainText('to Dokolewa Pools Hut');
  await expect(preview(page)).toContainText('from 2 to 5 nights with distances of 20.5 to 60.4 kilometres, all served by overnight huts');
  await expect(preview(page)).toContainText('It does not list the stages: the three here are the first three of a five-day example on SA-Venues');
  await expect(preview(page)).toContainText('Book via the Selah App or contact the SAFCOL Ecotourism office directly.');
  // The hut the path does not reach is said, not joined with a guess.
  await expect(preview(page)).toContainText('about 280 m from the hut: OpenStreetMap has no path between the two');
  const drawn = () =>
    onMap(page, (map) =>
      map.getSource('hike-days')
        ? [...new Set(map.querySourceFeatures('hike-days').map((f) => `${f.properties?.day} ${f.properties?.basis}`))].sort()
        : []
    );
  await expect.poll(drawn, { timeout: 30_000 }).toEqual(['1 mapped', '2 mapped', '3 mapped']);
});

test("the Louis Changuion Trail gives its two lengths and its fire rule, and a Wolkberg path says that no permit page was found", { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=day-hikes');
  await expect(page.getByRole('heading', { name: /^Day hikes in / })).toHaveText(/^Day hikes in Magoebaskloof · \d+$/);
  await rows(page).filter({ hasText: 'Louis Changuion Trail' }).click();
  await expect(preview(page)).toBeVisible({ timeout: 20_000 });
  await expect(preview(page)).toContainText('a walk of about 5 km (white footprints) and one of 10 km (yellow footprints)');
  await expect(preview(page)).toContainText('smoking and the lighting of fires are strictly prohibited');

  await ready(page, '?for=day-hikes');
  await rows(page).filter({ hasText: 'Serala Trail' }).click();
  await expect(preview(page)).toBeVisible({ timeout: 20_000 });
  // Two published pages disagree: both are given, neither is chosen.
  await expect(preview(page)).toContainText('There are no trails and hiking should only be undertaken by experienced hikers.');
  await expect(preview(page)).toContainText('There are marked trails, but you can walk anywhere you want');
  await expect(preview(page)).toContainText('we cannot say what permit or fee applies: ask before you go');
});

test("Explore lists the written-up places, and Debengeni's card gives SAFCOL's warning and fee", { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=explore');
  await expect(page.getByRole('heading', { name: /^Explore in / })).toHaveText(/^Explore in Magoebaskloof · \d+$/);
  for (const name of ['Wolkberg Wilderness Area', 'Woodbush State Forest', 'The Three Matrons', 'Long Tom View Site', 'Iron Crown']) {
    await expect(page.getByRole('button', { name: new RegExp(`^${name}`) }).first()).toBeVisible();
  }
  await page.getByRole('button', { name: /^Debengeni Falls/ }).first().click();
  const c = card(page, 'Debengeni Falls');
  await expect(c).toBeVisible({ timeout: 20_000 });
  await expect(c).toContainText('Smooth rocks and strong currents - swim with care.');
  await expect(c).toContainText('R55 per person');
  await expect(c).toContainText('safcol.co.za');
});

test('the emergency sheet gives the Gauteng rescue lines, which cover Limpopo, and the compass note for 18° west', { tag: '@core' }, async ({ page, context }) => {
  // Standing at Woodbush Hut: the compass note is said beside the bearing to the nearest way out.
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -23.8426, longitude: 29.9875, accuracy: 10 });
  await ready(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Emergency' }).click();
  const sheet = page.getByRole('dialog', { name: 'Emergency' });
  await expect(sheet).toBeVisible();
  for (const n of ['074 125 1385', '074 163 3952', '10111', '10177', '112']) await expect(sheet).toContainText(n);
  await expect(sheet).toContainText('The Gauteng mountain rescue team also assists in Limpopo');
  await expect(sheet).not.toContainText('021 937 0300');
  await expect(sheet).toContainText('On a compass, add about 18° (declination here is about 18° west).', { timeout: 20_000 });
  await expect(sheet).toContainText('Way out: Forest Drive at Woodbush Hut');
  // SAFCOL's huts are booked, and no page read says one can be used unlocked.
  await expect(sheet).toContainText('No shelter known within 10 km on foot along the mapped paths.');
});
