import { test, expect, type Page } from '@playwright/test';

// Golden Gate (Free State): the first region of "More provinces". Its own map on the Clarens to
// Glen Reenen focus, SANParks' Ribbok as a two-day hike drawn only where it is mapped (its line has gaps),
// the park's and Clarens' place cards, and the Free State's emergency numbers with Lesotho's below.
// Real data; selected by role and copy. Every navigation is relative, so it runs under both configs.

test.describe.configure({ timeout: 90_000 });

type MapHandle = import('maplibre-gl').Map;
const RIBBOK = 'Ribbok Hiking Trail';

async function ready(page: Page, path = ''): Promise<void> {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('golden-gate-spec')) {
      localStorage.setItem('kaapspoor.region', 'golden-gate');
      sessionStorage.setItem('golden-gate-spec', '1');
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
const day = (page: Page, n: number) => preview(page).getByRole('button', { name: new RegExp(`^Day ${n} `) });
const card = (page: Page, name: string) => page.getByRole('dialog', { name });

test('Golden Gate opens on its own map, Clarens to Glen Reenen, and lists its mapped trails', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await expect(page.getByRole('button', { name: 'Region: Golden Gate' })).toBeVisible();
  for (const name of ['Wodehouse Trail', RIBBOK, 'Echo Ravine Trail', 'Holkrans Trail', 'Caracal Contour']) {
    await expect(rows(page).filter({ hasText: name })).toHaveCount(1);
  }
  // No route of the Northern Drakensberg, which shares the 28.78 E edge.
  await expect(rows(page).filter({ hasText: /Tugela|Sentinel/ })).toHaveCount(0);

  const seen = await onMap(page, (map) => ({
    lon: map.getCenter().lng,
    lat: map.getCenter().lat,
    paths: map.queryRenderedFeatures().filter((f) => f.source === 'trails').length
  }));
  // The focus box, not the whole tile box: its centre is between Clarens and Glen Reenen.
  expect(seen.lon).toBeGreaterThan(28.38);
  expect(seen.lon).toBeLessThan(28.68);
  expect(seen.lat).toBeGreaterThan(-28.6);
  expect(seen.lat).toBeLessThan(-28.44);
  expect(seen.paths).toBeGreaterThan(0);
});

test("the Ribbok is a two-day hike with one hut, in SANParks' words, drawn only where it is mapped and saying where it is not", { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=multi-day');
  await expect(page.getByRole('heading', { name: /^Multi-day hikes in / })).toHaveText('Multi-day hikes in Golden Gate · 1');
  const row = rows(page).filter({ hasText: RIBBOK });
  // Measured, not published: SANParks gives no distance for either day. And only of what is mapped.
  await expect(row).toContainText('2 days · 22.3 km mapped · 1 hut');
  await expect(row).not.toContainText('published');

  await row.click();
  await expect(day(page, 1)).toBeVisible({ timeout: 20_000 });
  await expect(day(page, 1)).toContainText('Glen Reenen Rest Camp to Ribbok Hut');
  await expect(day(page, 2)).toContainText('Ribbok Hut to Glen Reenen Rest Camp');
  await expect(preview(page)).toContainText('The trail starts off with a steep introduction as it ascends up Brandwag.');
  await expect(preview(page)).toContainText('it can take up to 8 hours to complete');
  // Nothing is guessed: the line is not called approximate, and each day's figure is of what is mapped.
  await expect(preview(page)).toContainText('2 days · 22.3 km mapped · ↑ 1,254 m · the rest not drawn');
  await expect(day(page, 1)).toContainText('12.5 km mapped');
  await expect(day(page, 2)).toContainText('9.8 km mapped');
  await expect(preview(page)).not.toContainText(/approximate|guess/i);
  // Where the line stops and starts again, and that the way between is not known. No closure is claimed either way.
  await expect(preview(page)).toContainText('The descent from there is not mapped and is not drawn. The line starts again about 3 km north in a straight line');
  await expect(preview(page)).toContainText('We do not know the way the trail takes there.');
  await expect(preview(page)).toContainText('Part of this hike is not mapped. No line is drawn there');
  await expect(preview(page)).toContainText('carries a closure notice or a current status: ask the park when booking');
  await expect(preview(page).getByRole('note')).toHaveCount(0);
  // Booking, in the guide's words.
  await expect(preview(page)).toContainText('Advanced booking is essential and hikers must provide all their own necessities.');
  const sources = preview(page).getByRole('heading', { name: 'Sources' }).locator('xpath=following-sibling::ul[1]');
  await expect(sources.getByRole('link', { name: /Your Hiking Trail Guide/ })).toHaveAttribute('href', /sanparks\.org\/wp-content\/uploads\/2024\/01\/golden-gate-hiking-trail-guide\.pdf$/);

  const drawn = () =>
    onMap(page, (map) =>
      map.getSource('hike-days') ? [...new Set(map.querySourceFeatures('hike-days').map((f) => String(f.properties?.day)))].sort() : []
    );
  await expect.poll(drawn, { timeout: 30_000 }).toEqual(['1', '2']);
  // No day line crosses the unmapped descent: nothing is drawn within 800 m of the middle of the gap,
  // and no day is dashed as a guess.
  const days = await onMap(page, (map) =>
    map.querySourceFeatures('hike-days').map((f) => ({
      basis: String(f.properties?.basis),
      near: ((f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : []) as number[][][])
        .flat().some(([lon, lat]) => Math.hypot((lon - 28.6233) * 97_800, (lat - -28.5351) * 111_000) < 800)
    }))
  );
  expect(days.length).toBeGreaterThan(0);
  expect(days.filter((d) => d.near)).toEqual([]);
  expect(new Set(days.map((d) => d.basis))).toEqual(new Set(['mapped']));
});

test("Explore lists the park's written-up places, and Brandwag Buttress opens with SANParks' chain warning", { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=explore');
  await expect(page.getByRole('heading', { name: /^Explore in / })).toHaveText(/^Explore in Golden Gate · \d+$/);
  for (const name of ['Ribbok Hut', 'Mushroom Rock', 'Echo Ravine', 'Cathedral Cave']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Brandwag Buttress', exact: true }).click();
  const c = card(page, 'Brandwag Buttress');
  await expect(c).toBeVisible({ timeout: 20_000 });
  await expect(c).toContainText('with a chain to help on a steep ascent');
  await expect(c).toContainText('sanparks.org');
});

test('the emergency sheet gives the Free State lines and the park reception, Lesotho below, and the compass note for 25° west', { tag: '@core' }, async ({ page, context }) => {
  // Standing at Glen Reenen: the compass note is said beside the bearing to the nearest shelter.
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -28.5056, longitude: 28.6185, accuracy: 10 });
  await ready(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Emergency' }).click();
  const sheet = page.getByRole('dialog', { name: 'Emergency' });
  await expect(sheet).toBeVisible();
  for (const n of ['074 125 1385', '051 407 6000', '058 255 1000', '+266 2232 2099']) await expect(sheet).toContainText(n);
  await expect(sheet.getByRole('heading', { level: 4 })).toHaveText(['South Africa', 'Lesotho']);
  // Never the Western Cape's number, and never the KZN line two MCSA lists disagree on.
  await expect(sheet).not.toContainText('021 937 0300');
  await expect(sheet).not.toContainText('0800 205 334');
  await expect(sheet).toContainText('On a compass, add about 25° (declination here is about 25° west).', { timeout: 20_000 });
});
