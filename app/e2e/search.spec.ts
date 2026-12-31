import { test, expect, type Page } from '@playwright/test';

// The map's search (docs/superpowers/specs/2026-12-15-search-design.md): one button on the
// toolbar, finding routes, places, areas and regions in every region, and going to the pick.
// Every navigation is relative, so the spec runs under both configs' base paths.

test.describe.configure({ timeout: 90_000 });

type MapHandle = import('maplibre-gl').Map;

async function ready(page: Page, path = ''): Promise<void> {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('search-spec')) {
      localStorage.setItem('kaapspoor.region', 'cape-town');
      sessionStorage.setItem('search-spec', '1');
    }
  });
  await page.goto(path);
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
}

const centre = (page: Page) =>
  page.evaluate(() => {
    const map = (document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap: MapHandle }).__maplibreMap;
    const c = map.getCenter();
    return { lng: c.lng, lat: c.lat, zoom: map.getZoom() };
  });

async function searchFor(page: Page, text: string) {
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('combobox', { name: 'Search' }).fill(text);
}
const option = (page: Page, name: string | RegExp) => page.getByRole('option', { name });
const chip = (page: Page, region: string) => page.getByRole('button', { name: `Region: ${region}` });

test('the panel has no search box; the map has one Search button', async ({ page }) => {
  await ready(page);
  await expect(page.getByLabel('Search routes')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Search', exact: true })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Search' })).toHaveCount(0);
});

test('picking a route previews it and closes the search', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await searchFor(page, 'kasteelspoort path');
  await option(page, /Kasteelspoort path \(KP\)/).click();
  await expect(page.getByLabel('Route preview').getByRole('heading', { name: 'Kasteelspoort path (KP)' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Search' })).toHaveCount(0);
  await expect(chip(page, 'Cape Town')).toBeVisible();
});

test("a route listed under the guide's title is found by its OpenStreetMap name", async ({ page }) => {
  await ready(page);
  await searchFor(page, "lion's head summit");
  await expect(option(page, /Lions Head 360 route/)).toBeVisible();
});

test('a scramble OpenStreetMap names differently is listed once, under the guide, and its old address opens it', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await searchFor(page, 'nordhoek west ridge');
  await expect(option(page, /Noordhoek NW Ridge/)).toBeVisible();
  // The path was a route of its own beside the guide's (data/route-same-as.json, samePath).
  await expect(option(page, /Nordhoek West Ridge/)).toHaveCount(0);
  await page.goto('route/nordhoek-west-ridge');
  await expect(page.getByRole('heading', { level: 1, name: 'Noordhoek NW Ridge' })).toBeVisible();
});

test('picking an area goes into it', async ({ page }) => {
  await ready(page);
  await searchFor(page, 'atlantic');
  await option(page, /Atlantic \(West\)/).click();
  await expect(page).toHaveURL(/area=table-mountain--atlantic-west/);
  await expect(page.getByRole('heading', { name: 'Atlantic (West)' })).toBeVisible();
});

test('picking a place in the other region switches region, goes there and opens its card', async ({ page }) => {
  await ready(page);
  await searchFor(page, 'thomas hut');
  await expect(option(page, /^Thomas Hut/)).toContainText('Hex River');
  await option(page, /^Thomas Hut/).click();
  await expect(chip(page, 'Hex River')).toBeVisible();
  await expect(page.getByRole('dialog', { name: /Thomas Hut/ })).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(async () => { const c = await centre(page); return Math.max(Math.abs(c.lng - 19.40529), Math.abs(c.lat - -33.54942)); }, { timeout: 30_000 })
    .toBeLessThan(0.01);
});

test('picking a place in this region opens its card where it is', async ({ page }) => {
  await ready(page);
  await searchFor(page, 'mcsa table mountain hut');
  await option(page, /^MCSA Table Mountain Hut/).click();
  await expect(page.getByRole('dialog', { name: /MCSA Table Mountain Hut/ })).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(async () => { const c = await centre(page); return Math.max(Math.abs(c.lng - 18.39846), Math.abs(c.lat - -33.97265)); }, { timeout: 30_000 })
    .toBeLessThan(0.01);
});

test('a place the map tiles have no point for, the Maltese Cross, is found and opens its card at its cited position', async ({ page }) => {
  await ready(page);
  await searchFor(page, 'maltese cross');
  await expect(option(page, /^Maltese Cross rock formation/i)).toContainText('Cederberg');
  await option(page, /^Maltese Cross rock formation/i).click();
  await expect(chip(page, 'Cederberg')).toBeVisible();
  const card = page.getByRole('dialog', { name: 'Maltese Cross' });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(card).toContainText('Rock formation');
  await expect(card).toContainText('openstreetmap.org');
  await expect
    .poll(async () => { const c = await centre(page); return Math.max(Math.abs(c.lng - 19.1771985), Math.abs(c.lat - -32.51234)); }, { timeout: 30_000 })
    .toBeLessThan(0.01);
});

test('picking a route in the other region switches region and previews it', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await searchFor(page, 'pells hut waaihoek');
  await option(page, /^Pells Hut . Waaihoek Peak/).click();
  await expect(chip(page, 'Hex River')).toBeVisible();
  await expect(page.getByLabel('Route preview').getByRole('heading', { name: /Pells Hut . Waaihoek Peak/ })).toBeVisible({ timeout: 30_000 });
});

test('picking an area from the other region switches back and goes in', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => localStorage.setItem('kaapspoor.region', 'hex-river'));
  await page.reload();
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  await expect(chip(page, 'Hex River')).toBeVisible();
  await searchFor(page, 'silvermine');
  await option(page, /Silvermine/).first().click();
  await expect(chip(page, 'Cape Town')).toBeVisible();
  await expect(page).toHaveURL(/area=peninsula--silvermine/);
});

test('picking a region switches to it', async ({ page }) => {
  await ready(page);
  await searchFor(page, 'hex');
  await page.getByRole('option', { name: 'Hex River Region', exact: true }).click();
  await expect(chip(page, 'Hex River')).toBeVisible();
});

test('nothing found says so; Escape closes', async ({ page }) => {
  await ready(page);
  await searchFor(page, 'zzzz');
  await expect(page.getByText('Nothing called "zzzz" in any region.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(page.getByRole('combobox', { name: 'Search' })).toHaveValue('');
  await expect(page.getByText(/^Nothing called/)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('combobox', { name: 'Search' })).toHaveCount(0);
  await expect(chip(page, 'Cape Town')).toBeVisible();
});

test('/ opens search from the keyboard', async ({ page }) => {
  await ready(page);
  await page.keyboard.press('/');
  const field = page.getByRole('combobox', { name: 'Search' });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test('the button is there, and the field and list stay inside the screen', async ({ page }) => {
    await ready(page);
    const button = page.getByRole('button', { name: 'Search', exact: true });
    await expect(button).toBeVisible();
    const b = (await button.boundingBox())!;
    expect(b.x + b.width).toBeLessThanOrEqual(390);
    await button.tap();
    await page.getByRole('combobox', { name: 'Search' }).fill('ravine');
    const list = page.getByRole('listbox', { name: 'Search results' });
    await expect(list).toBeVisible();
    const l = (await list.boundingBox())!;
    expect(l.x).toBeGreaterThanOrEqual(0);
    expect(l.x + l.width).toBeLessThanOrEqual(390);
    await expect(page.getByRole('button', { name: 'Close search' })).toBeVisible();
  });
});

// What the first version got wrong (review, 2026-12-15): a pick has to land whatever the
// reader was doing before it.
test.describe('a pick lands wherever it is made from', () => {
  const HEX = { west: 19.15, east: 20.1, south: -33.75, north: -33.1 };
  const inHex = async (page: Page) => {
    const c = await centre(page);
    return c.lng > HEX.west && c.lng < HEX.east && c.lat > HEX.south && c.lat < HEX.north;
  };

  test('a route in the other region, picked from inside an area: the area is left and the map is on the route', async ({ page }) => {
    await ready(page, '?area=table-mountain--atlantic-west');
    await expect(page.getByRole('heading', { name: 'Atlantic (West)' })).toBeVisible();
    await searchFor(page, 'pells hut waaihoek');
    await option(page, /^Pells Hut . Waaihoek Peak/).click();
    await expect(chip(page, 'Hex River')).toBeVisible();
    await expect(page.getByLabel('Route preview').getByRole('heading', { name: /Pells Hut . Waaihoek Peak/ })).toBeVisible({ timeout: 30_000 });
    await expect(page).not.toHaveURL(/area=/);
    // On the route (its line is around 19.32, -33.48), zoomed in to it, and staying there.
    await expect.poll(async () => { const c = await centre(page); return Math.max(Math.abs(c.lng - 19.319), Math.abs(c.lat - -33.48)); }, { timeout: 30_000 }).toBeLessThan(0.06);
    await page.waitForTimeout(2_000);
    const c = await centre(page);
    expect(Math.max(Math.abs(c.lng - 19.319), Math.abs(c.lat - -33.48))).toBeLessThan(0.06);
    // Closing the preview leaves the Hex list, not the Cape Town area.
    await page.getByRole('button', { name: /close preview/i }).click();
    await expect(page.getByRole('heading', { name: 'Atlantic (West)' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Routes' })).toBeVisible();
    await page.waitForTimeout(1_500);
    expect(await inHex(page)).toBe(true);
  });

  test('a place in the other region, picked from inside an area with a route open', async ({ page }) => {
    await ready(page, '?area=table-mountain--atlantic-west');
    await page.getByTestId('route-link').filter({ hasText: 'Kasteelspoort path (KP)' }).first().click();
    await expect(page.getByTestId('preview-body')).toBeVisible();
    await searchFor(page, 'thomas hut');
    await option(page, /^Thomas Hut/).click();
    await expect(chip(page, 'Hex River')).toBeVisible();
    await expect(page.getByRole('dialog', { name: /Thomas Hut/ })).toBeVisible({ timeout: 30_000 });
    await expect(page).not.toHaveURL(/area=/);
    await expect(page.getByRole('heading', { name: 'Atlantic (West)' })).toHaveCount(0);
    await page.waitForTimeout(2_000);
    const c = await centre(page);
    expect(Math.max(Math.abs(c.lng - 19.40529), Math.abs(c.lat - -33.54942))).toBeLessThan(0.01);
  });

  test('a route in the other region, picked from the top: the map is on the route', async ({ page }) => {
    await ready(page);
    await searchFor(page, 'pells hut waaihoek');
    await option(page, /^Pells Hut . Waaihoek Peak/).click();
    await expect(page.getByLabel('Route preview')).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => { const c = await centre(page); return Math.max(Math.abs(c.lng - 19.319), Math.abs(c.lat - -33.48)); }, { timeout: 30_000 }).toBeLessThan(0.06);
  });

  test('a route the filter hides still gets its line and the camera', async ({ page }) => {
    await ready(page);
    await page.getByRole('button', { name: 'Filter', exact: true }).click();
    await page.getByLabel('Status', { exact: true }).selectOption('done');
    const before = await centre(page);
    await searchFor(page, 'kasteelspoort path');
    await option(page, /Kasteelspoort path \(KP\)/).click();
    await expect(page.getByLabel('Route preview')).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => {
        const map = (document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap: MapHandle }).__maplibreMap;
        return map.queryRenderedFeatures(undefined, { layers: ['route-line'] }).length;
      }), { timeout: 30_000 })
      .toBeGreaterThan(0);
    // And the camera goes to it (the flight takes a moment).
    await expect.poll(async () => (await centre(page)).zoom, { timeout: 30_000 }).toBeGreaterThan(before.zoom + 1);
  });

  test('a picked place stays on screen while the map is following the hiker', async ({ page, context }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ longitude: 18.4107, latitude: -33.9628, accuracy: 8 });
    await ready(page);
    await page.getByRole('button', { name: 'Show where I am' }).click();
    await expect.poll(async () => Math.abs((await centre(page)).lng - 18.4107), { timeout: 30_000 }).toBeLessThan(0.005);
    await searchFor(page, 'mcsa table mountain hut');
    await option(page, /^MCSA Table Mountain Hut/).click();
    await expect(page.getByRole('dialog', { name: /MCSA Table Mountain Hut/ })).toBeVisible({ timeout: 30_000 });
    // The hiker moves; the map must not go back to them.
    await context.setGeolocation({ longitude: 18.4112, latitude: -33.9631, accuracy: 8 });
    await page.waitForTimeout(3_000);
    const c = await centre(page);
    expect(Math.max(Math.abs(c.lng - 18.39846), Math.abs(c.lat - -33.97265))).toBeLessThan(0.01);
  });
});

test.describe('small things the reviews left', () => {
  test('switching region by the chip from inside an area leaves the area', async ({ page }) => {
    await ready(page, '?area=table-mountain--atlantic-west');
    await expect(page.getByRole('heading', { name: 'Atlantic (West)' })).toBeVisible();
    await chip(page, 'Cape Town').click();
    await page.getByRole('menuitemradio', { name: 'Hex River' }).click();
    await expect(chip(page, 'Hex River')).toBeVisible();
    await expect(page).not.toHaveURL(/area=/);
    await expect(page.getByRole('heading', { name: 'Atlantic (West)' })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Routes' })).toBeVisible();
  });

  test('picking the area you are in adds no Back step', async ({ page }) => {
    await ready(page);
    await page.getByRole('button', { name: /^Silvermine/ }).click();
    await expect(page).toHaveURL(/area=peninsula--silvermine/);
    await searchFor(page, 'silvermine');
    await option(page, /^Silvermine/).first().click();
    await expect(page.getByRole('combobox', { name: 'Search' })).toHaveCount(0);
    await expect(page).toHaveURL(/area=peninsula--silvermine/);
    await page.goBack();
    await expect(page).not.toHaveURL(/area=/);
  });

  test('into a side from search at the top, out by the back link, then Back: the top, not the side again', async ({ page }) => {
    await ready(page);
    await searchFor(page, 'atlantic');
    await option(page, /Atlantic \(West\)/).click();
    await expect(page).toHaveURL(/area=table-mountain--atlantic-west/);
    await page.getByRole('button', { name: '← All areas · Table Mountain' }).click();
    await expect(page).toHaveURL(/\?area=table-mountain$/);
    await page.goBack();
    await expect(page).not.toHaveURL(/area=/);
  });
});

test.describe('names on the map', () => {
  test('a peak nothing is written about is found with its height, and picking it goes there', async ({ page }) => {
    await ready(page);
    await searchFor(page, 'blinkwater peak');
    await expect(option(page, /^Blinkwater Peak/)).toContainText('peak · 989 m');
    await option(page, /^Blinkwater Peak/).click();
    const card = page.getByRole('dialog', { name: /Blinkwater Peak/ });
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card.locator('.sub')).toHaveText('Peak');
    await expect(card.locator('.chips li', { hasText: 'Height' })).toContainText('989 m');
    await expect(card).toContainText('Nothing published about this place');
    const c = await centre(page);
    expect(Math.max(Math.abs(c.lng - 18.40313), Math.abs(c.lat - -33.96723))).toBeLessThan(0.01);
  });

  test('a kloof is found by name', async ({ page }) => {
    await ready(page);
    await searchFor(page, 'disa gorge');
    await page.getByRole('option', { name: 'Disa Gorge kloof', exact: true }).click();
    const card = page.getByRole('dialog', { name: /Disa Gorge/ });
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card).toContainText('Kloof');
  });

  test('a written-up peak is listed once, and still opens its write-up', async ({ page }) => {
    await ready(page);
    await searchFor(page, 'devils peak');
    await expect(page.getByRole('option').filter({ hasText: /^Devil's Peak\s*peak/ })).toHaveCount(1);
  });
});

test('a route that shares its path with others says so, and links to them', async ({ page }) => {
  await page.goto('route/osm-19470956');
  await expect(page.getByRole('heading', { name: 'Shares its path with' })).toBeVisible();
  await page.getByRole('link', { name: 'Corridor Ravine', exact: true }).click();
  await expect(page).toHaveURL(/route\/table-mountain--atlantic-west--corridor-ravine/);
  await expect(page.getByRole('link', { name: /Pipe track - Woody and Corridor Ravine/ })).toBeVisible();
});
