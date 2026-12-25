import { test, expect, type Page } from '@playwright/test';

// Soutpansberg (Limpopo): the range from Lajuma past Louis Trichardt to Lake Fundudzi. Two trails, both on
// one private farm, so each says first that it is for guests; peaks, lodges and a sacred lake whose cards say
// what no walk is offered to and why; and SAFCOL's silence on the old hut trail said as silence.
// Real data; selected by role and copy. Every navigation is relative, so it runs under both configs.

test.describe.configure({ timeout: 90_000 });

type MapHandle = import('maplibre-gl').Map;

async function ready(page: Page, path = ''): Promise<void> {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('soutpansberg-spec')) {
      localStorage.setItem('kaapspoor.region', 'soutpansberg');
      sessionStorage.setItem('soutpansberg-spec', '1');
    }
  });
  await page.goto(path);
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
}

const rows = (page: Page) => page.getByTestId('route-link');
const preview = (page: Page) => page.getByLabel('Route preview');
const card = (page: Page, name: string) => page.getByRole('dialog', { name });
const purpose = (page: Page, name: RegExp) => page.getByRole('group', { name: 'What are you here for?' }).getByRole('button', { name });

test('the Soutpansberg opens on its own map and lists only the two trails somebody publishes', { tag: '@core' }, async ({ page }) => {
  await ready(page);
  await expect(page.getByRole('button', { name: 'Region: Soutpansberg' })).toBeVisible();
  for (const name of ['Zvakanaka Hiking Trail', 'Zvakanaka Loop Road']) await expect(rows(page).filter({ hasText: name })).toHaveCount(1);
  // Morning Sun's two trails are on the map, but no page says who may walk them: drawn, never listed.
  await expect(rows(page).filter({ hasText: /Small Falls|Baobab/ })).toHaveCount(0);
  await expect(purpose(page, /^Day hikes, 2 routes$/)).toBeVisible();
  await expect(purpose(page, /^Explore/)).toBeVisible();
  // No hut trail here is listed as open, and nothing is graded as a scramble.
  await expect(purpose(page, /^Multi-day/)).toHaveCount(0);
  await expect(purpose(page, /^Scrambles/)).toHaveCount(0);

  const centre = await page.evaluate(() => {
    const map = (document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap: MapHandle }).__maplibreMap;
    const c = map.getCenter();
    return { lon: c.lng, lat: c.lat };
  });
  // The focus box, not the whole tile box.
  expect(centre.lon).toBeGreaterThan(29.5);
  expect(centre.lon).toBeLessThan(29.9);
  expect(centre.lat).toBeGreaterThan(-23.1);
  expect(centre.lat).toBeLessThan(-22.85);
});

test('a trail on a private farm says so first, gives the number to book on, and both its lengths', { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=day-hikes');
  await expect(page.getByRole('heading', { name: /^Day hikes in / })).toHaveText('Day hikes in Soutpansberg · 2');
  await rows(page).filter({ hasText: 'Zvakanaka Hiking Trail' }).click();
  const p = preview(page);
  await expect(p).toBeVisible({ timeout: 20_000 });
  await expect(p).toContainText('On a private farm, and for its guests: book first, on 084 400 4595.', { timeout: 20_000 });
  await expect(p).toContainText('do not say whether you may come for the day');
  await expect(p).toContainText('It gives 4.9 km');
  await expect(p).toContainText('about 3.0 km as OpenStreetMap has it');
  await expect(p).toContainText('FAR SIDE - PRIVATE');
});

test("the overview says SAFCOL's pages do not tell whether the old hut trail is open, and to phone first", { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=day-hikes');
  await expect(page.getByRole('heading', { name: /^Day hikes in / })).toBeVisible();
  await page.getByText('The old hut trail', { exact: true }).click();
  await expect(page.getByText('It does not say whether the old hut trail from Hanglip and Entabeni is open or closed')).toBeVisible();
  await expect(page.getByText('013 754 2724')).toBeVisible();
});

test('Explore: Lake Fundudzi has a card and no walk, and a lodge drawn as a hut says it takes no day visitors', { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=explore');
  await expect(page.getByRole('heading', { name: /^Explore in / })).toHaveText('Explore in Soutpansberg · 14');
  await page.getByRole('button', { name: /^Lake Fundudzi/ }).first().click();
  await expect(card(page, 'Lake Fundudzi')).toContainText('The first sacred site to be declared a National Heritage Site', { timeout: 20_000 });
  await expect(card(page, 'Lake Fundudzi')).toContainText('no walk to it offered here: we cannot say who may visit');

  await ready(page, '?for=explore');
  await page.getByRole('button', { name: /^Venda Art Lodge/ }).first().click();
  await expect(card(page, 'Venda Art Lodge (Leshiba)')).toContainText('Leshiba does not permit day visitors.', { timeout: 20_000 });
  await expect(card(page, 'Venda Art Lodge (Leshiba)')).toContainText('not a shelter to count on');
});

test('the emergency sheet gives the Gauteng rescue lines, which cover Limpopo, the farm as the way out, and no shelter', { tag: '@core' }, async ({ page, context }) => {
  // On the top path of the Zvakanaka trail.
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -22.9703, longitude: 29.95486, accuracy: 10 });
  await ready(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Emergency' }).click();
  const sheet = page.getByRole('dialog', { name: 'Emergency' });
  await expect(sheet).toBeVisible();
  for (const n of ['074 125 1385', '074 163 3952', '10111', '10177', '112']) await expect(sheet).toContainText(n);
  await expect(sheet).toContainText('The Gauteng mountain rescue team also assists in Limpopo');
  await expect(sheet).not.toContainText('021 937 0300');
  await expect(sheet).toContainText('On a compass, add about 16° (declination here is about 16° west).', { timeout: 20_000 });
  await expect(sheet).toContainText('Way out: Zvakanaka Farm campsite');
  await expect(sheet).toContainText('No shelter known within 10 km on foot along the mapped paths.');
});
