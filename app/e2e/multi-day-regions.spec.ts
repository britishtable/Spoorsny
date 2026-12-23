import { test, expect, type Page } from '@playwright/test';

// A multi-day hike outside the Hex River: the Boland Hiking Trail's Sphinx Route in the Cape Winelands,
// listed under the purpose there, opened day by day with CapeNature's published distances, drawn by
// day on the map, with its sources and who to book with. Real data; selected by role and copy.

test.describe.configure({ timeout: 90_000 });

type MapHandle = import('maplibre-gl').Map;
const SPHINX = 'Boland Hiking Trail: Sphinx Route';

async function ready(page: Page, path: string, region = 'cape-winelands'): Promise<void> {
  await page.addInitScript((r) => {
    if (!sessionStorage.getItem('multi-day-regions-spec')) {
      localStorage.setItem('kaapspoor.region', r);
      sessionStorage.setItem('multi-day-regions-spec', '1');
    }
  }, region);
  await page.goto(path);
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
}

/** The days the map draws for the open hike, once the map has settled. */
const drawnDays = (page: Page) =>
  page.evaluate(async () => {
    const map = (document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap: MapHandle }).__maplibreMap;
    if (!map.loaded() || map.isMoving()) await new Promise<void>((resolve) => map.once('idle', () => resolve()));
    return map.getSource('hike-days')
      ? [...new Set(map.querySourceFeatures('hike-days').map((f) => String(f.properties?.day)))].sort()
      : [];
  });

const rows = (page: Page) => page.getByTestId('route-link');
const preview = (page: Page) => page.getByLabel('Route preview');
const day = (page: Page, n: number) => preview(page).getByRole('button', { name: new RegExp(`^Day ${n} `) });

test('the Sphinx Route is a Cape Winelands multi-day hike: listed, opened by day, sourced and bookable', async ({ page }) => {
  await ready(page, '?for=multi-day');
  await expect(page.getByRole('heading', { name: /^Multi-day hikes in / })).toHaveText('Multi-day hikes in Cape Winelands · 1');
  await expect(rows(page).filter({ hasText: SPHINX })).toContainText('2 days · 12.0 + 8.0 km published · 1 hut');

  await rows(page).filter({ hasText: SPHINX }).click();
  await expect(day(page, 1)).toBeVisible({ timeout: 20_000 });
  await expect(day(page, 1)).toContainText('Nuweberg to Landroskop Hut');
  await expect(day(page, 1)).toContainText('12.0 km published');
  await expect(day(page, 2)).toContainText('Landroskop Hut to Nuweberg');
  await expect(day(page, 2)).toContainText('8.0 km published');
  // The measured lengths are not shown in place of the published ones.
  await expect(preview(page)).not.toContainText(/\b(10\.5|7\.7|18\.2) km/);

  const sources = preview(page).getByRole('heading', { name: 'Sources' }).locator('xpath=following-sibling::ul[1]');
  await expect(sources.getByRole('link')).toHaveCount(4);
  await expect(sources.getByRole('link', { name: 'Hottentots Holland Nature Reserve - CapeNature' })).toBeVisible();
  await expect(preview(page).getByRole('link', { name: 'CapeNature reservations' })).toBeVisible();
  // What the info sheet asks of a walker staying the night, in its own words.
  await expect(preview(page)).toContainText('the water is not safe for drinking: guests must bring their own drinking water');
  await expect(preview(page)).toContainText('Children under the age of 12 are not permitted to hike on overnight trails');

  await expect.poll(() => drawnDays(page), { timeout: 30_000 }).toEqual(['1', '2']);
});

const CIRCUIT = 'Central Cederberg Circuit';
const NOTICE = 'Partially open · Notice of December 2026';

test("the Central Cederberg Circuit says CapeNature's notice first, on its row and in its panel, and its days in the article's words", { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=multi-day', 'cederberg');
  await expect(page.getByRole('heading', { name: /^Multi-day hikes in / })).toHaveText('Multi-day hikes in Cederberg · 1');
  const row = rows(page).filter({ hasText: CIRCUIT });
  await expect(row).toContainText('5 days · 71.1 km · 4 nights');
  // CapeNature's December 2026 update, which replaced the flood notice of 27 May 2026: the trails
  // 'PARTIALLY OPEN', in its word.
  await expect(row).toContainText(NOTICE);

  await row.click();
  await expect(day(page, 1)).toBeVisible({ timeout: 20_000 });
  const closure = preview(page).getByRole('note', { name: NOTICE });
  await expect(closure).toBeVisible();
  await expect(closure).toContainText("Hiking trails: 'PARTIALLY OPEN', 'Hiking trails in Areas A, B and C are open, except for the following closed trails: Van der Merwe, Skeurkrans, Die Gat'");
  await expect(closure.getByRole('link')).toHaveAttribute('href', /capenature\.co\.za\/uploads\/files\/Cederberg-Visitor-Information-Dec-2026\.pdf$/);
  // The notice comes before the days.
  const first = await preview(page).evaluate((el) => {
    const note = el.querySelector('[role="note"]');
    const days = [...el.querySelectorAll('h3')].find((h) => h.textContent === 'Days');
    return !!note && !!days && !!(note.compareDocumentPosition(days) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
  expect(first).toBe(true);

  await expect(day(page, 1)).toContainText('Algeria to Crystal Pools');
  await expect(day(page, 1)).toContainText('12.8 km published');
  await expect(day(page, 2)).toContainText('11.0 km published');
  // A range is the article's words under the day, never a published figure.
  await expect(day(page, 3)).toContainText('Welbedacht Cave to Sanddrif');
  await expect(day(page, 3)).not.toContainText('published');
  await expect(preview(page)).toContainText('(14–17.5km; 7 hours)');
  await expect(day(page, 5)).toContainText('Sneeuberg Hut to Uitkyk Pass road');
  await expect(preview(page)).toContainText('No Camping at Wolfberg Arch or Maltese Cross');
  await expect(preview(page)).not.toContainText(/optional camping/i);

  await expect.poll(() => drawnDays(page), { timeout: 30_000 }).toEqual(['1', '2', '3', '4', '5']);
});

test("with no purpose on, the circuit's notice is on its row in the Cederberg's routes, in search and on its page", async ({ page }) => {
  await ready(page, '', 'cederberg');
  const row = rows(page).filter({ hasText: CIRCUIT });
  await expect(row).toHaveCount(1);
  await expect(row.locator('.caveat')).toHaveText(NOTICE);

  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('combobox', { name: 'Search' }).fill('Central Cederberg');
  await expect(page.getByRole('option', { name: /^Central Cederberg Circuit/ })).toContainText(NOTICE);

  await page.goto('route/cederberg--central-cederberg-circuit');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(CIRCUIT);
  await expect(page.getByTestId('route-closure')).toHaveText(NOTICE);
});
