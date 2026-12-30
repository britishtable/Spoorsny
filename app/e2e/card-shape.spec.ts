import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';

/**
 * The one shape of a card, on a phone: a summary of at most three lines, the key facts as chips,
 * the rest folded under headings. The route page follows it too.
 */

type MapEl = HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };

test.use({ viewport: { width: 390, height: 844 } });

/** Opens a region's map at [lon, lat], zoom z, and waits until its tiles are drawn. */
async function openAt(page: Page, region: string, [lon, lat]: readonly [number, number], z: number) {
  await page.addInitScript((r) => localStorage.setItem('kaapspoor.region', r), region);
  await page.goto('', { waitUntil: 'networkidle' });
  await expect
    .poll(
      () =>
        page.evaluate(
          ({ lon, lat, z }) => {
            const map = (document.querySelector('[data-testid="map"]') as MapEl)?.__maplibreMap;
            if (!map || !map.isStyleLoaded()) return false;
            const c = map.getCenter();
            if (Math.abs(c.lng - lon) > 1e-6 || Math.abs(c.lat - lat) > 1e-6 || map.getZoom() !== z) {
              map.jumpTo({ center: [lon, lat], zoom: z });
              return false;
            }
            return !map.isMoving() && map.areTilesLoaded() && map.loaded();
          },
          { lon, lat, z }
        ),
      { timeout: 30_000 }
    )
    .toBe(true);
}

async function openFromSearch(page: Page, query: string, option: RegExp) {
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('combobox', { name: 'Search' }).fill(query);
  await page.getByRole('option', { name: option }).click();
}

/** How many lines of its own line height an element's text takes. */
const linesOf = (text: Locator) =>
  text.evaluate((el) => el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));

/** At most three lines: the measured height against the computed line height, a pixel's rounding aside. */
async function expectThreeLines(text: Locator, what: string) {
  await expect(text).toBeVisible();
  const lines = await linesOf(text);
  test.info().annotations.push({ type: 'lines', description: `${what}: ${lines.toFixed(2)}` });
  console.log(`${what}: ${lines.toFixed(2)} lines`);
  expect(lines, `${what}: lines of text`).toBeLessThanOrEqual(3.05);
}

const wraps = (chips: Locator) => chips.evaluate((el) => getComputedStyle(el).flexWrap);

test('Kirstenbosch from search: a short summary, its facts as chips, the rest folded', async ({ page }) => {
  const name = 'Kirstenbosch National Botanical Garden';
  await openAt(page, 'cape-town', [18.41, -33.95], 11);
  await openFromSearch(page, 'kirsten', new RegExp(`^${name}.*botanical garden`, 'i'));
  const card = page.getByRole('dialog', { name });
  await expect(card).toBeVisible();

  const chips = card.locator('ul.chips');
  await expect(chips.locator('li .label')).toHaveText(['Fee', 'Gates', 'Hours', 'Dogs', 'Bikes']);
  expect(await wraps(chips)).toBe('wrap');

  await expect(card.locator('details').first()).toBeAttached();
  await expect(card.locator('details', { has: page.getByRole('heading', { name: 'Safety' }) })).toHaveCount(1);
  // Every fold starts shut, Safety too: a current alert is said in its heading (ruling R11).
  await expect(card.locator('details[open]')).toHaveCount(0);

  await expectThreeLines(card.locator('p.summary'), 'Kirstenbosch card summary');
});

test('the Skeleton Gorge page: chips before Start hike, the write-up folded', async ({ page }) => {
  await page.goto('route/table-mountain--newlands-east--skeleton-gorge', { waitUntil: 'networkidle' });
  const chips = page.locator('.top ul.chips');
  await expect(chips).toBeVisible();
  await expect(chips.locator('li .label').first()).toHaveText('Distance');
  expect(await wraps(chips)).toBe('wrap');

  const start = page.getByRole('button', { name: /Start hike/ });
  await expect(start).toBeVisible();
  const [chipsBox, startBox] = [await chips.boundingBox(), await start.boundingBox()];
  expect(chipsBox!.y + chipsBox!.height).toBeLessThanOrEqual(startBox!.y);

  await expect(page.locator('.guide details').first()).toBeAttached();
  await expect(page.locator('.guide details[open]')).toHaveCount(0);

  // The grade's sentence, above the chips.
  await expectThreeLines(page.locator('.top p.summary'), 'Skeleton Gorge page summary');
  // Stars, where the grade has them, say they rate quality, not difficulty.
  const starred = page.locator('.top ul.chips li:has(.stars)');
  if (await starred.count()) await expect(starred).toContainText('quality');
});

// A write-up whose first sentence runs long: cut at three lines, and Read all shows the whole of it.
test("a long landmark summary: three lines, then Read all", async ({ page }) => {
  const long =
    'A massive stone blockhouse on a prominent point of Devil\'s Peak, one of three built up the slopes after the first British ' +
    'occupation of the Cape in 1795 to guard the land approach to Cape Town and Table Bay, and later used as a signal station, ' +
    'a prison and a store, its walls still standing above the city and the harbour below it.';
  await page.route('**/data/landmarks-cape-town.json', async (route) => {
    const res = await route.fetch();
    const file = (await res.json()) as { landmarks: { name: string; text?: string }[] };
    for (const l of file.landmarks) if (l.name === "King's Blockhouse") l.text = `${long} It is a short walk from the contour path.`;
    await route.fulfill({ response: res, json: file });
  });
  await openAt(page, 'cape-town', [18.45029, -33.95072], 15);
  let at: { x: number; y: number } | null = null;
  await expect
    .poll(
      async () =>
        (at = await page.evaluate(() => {
          const el = document.querySelector('[data-testid="map"]') as MapEl;
          const map = el.__maplibreMap!;
          const f = map.queryRenderedFeatures({ layers: ['pois-history'] }).find((x) => x.properties.name === "King's Blockhouse");
          if (!f) return null;
          const p = map.project((f.geometry as GeoJSON.Point).coordinates as [number, number]);
          const r = el.getBoundingClientRect();
          return { x: r.left + p.x, y: r.top + p.y };
        })),
      { timeout: 30_000 }
    )
    .not.toBeNull();
  await page.mouse.click(at!.x, at!.y);
  const card = page.getByRole('dialog', { name: "King's Blockhouse" });
  const summary = card.locator('p.summary');
  await expectThreeLines(summary, "King's Blockhouse summary, cut");

  const read = card.getByRole('button', { name: 'Read all' });
  await expect(read).toHaveAttribute('aria-expanded', 'false');
  await read.click();
  await expect(read).toHaveAttribute('aria-expanded', 'true');
  expect(await linesOf(summary)).toBeGreaterThan(3.05);
  // The whole sentence is on screen: its last words sit inside the card's box.
  const [box, end] = [await summary.boundingBox(), await summary.evaluate((el) => el.scrollHeight)];
  expect(box!.height).toBeGreaterThanOrEqual(end - 1);
  await expect(summary).toHaveText(long);
});

// No region but Cape Town has place write-ups yet, so one with prose only is served in place of
// the Overberg's empty file.
test('an Overberg place with prose only: a summary and no chip row', async ({ page }) => {
  const name = 'Harold Porter National Botanical Garden';
  await page.route('**/data/places-overberg.json', (route) =>
    route.fulfill({
      json: {
        region: 'overberg',
        places: [{
          osmId: 'w1', name, kind: 'garden', centre: [18.93, -34.35], lz: 12,
          about: 'A test write-up of a garden below the mountain. Walkers come for its two kloofs.',
          rules: 'No dogs.', sources: [{ title: 'SANBI', url: 'https://www.sanbi.org/' }], checked: '2026-12-22'
        }]
      }
    })
  );
  await openAt(page, 'overberg', [18.95, -34.33], 11);
  await openFromSearch(page, 'harold porter', new RegExp(`^${name}.*botanical garden`, 'i'));
  const card = page.getByRole('dialog', { name });
  await expect(card).toBeVisible();
  await expect(card.locator('p.summary')).toContainText('A test write-up');
  await expect(card.locator('ul.chips')).toHaveCount(0);
  await expect(card.locator('details').first()).toBeAttached();
  await expect(card.locator('details[open]')).toHaveCount(0);
});

// The height check is Cape Town's: its write-ups are the ones written to fit.
test('every Cape Town place card: a summary of at most three lines', async ({ page }) => {
  const { places } = JSON.parse(readFileSync(new URL('../../data/places-cape-town.json', import.meta.url), 'utf-8')) as {
    places: { name: string; kind: string }[];
  };
  // What an option in the search says after the place's name.
  const kinds: Record<string, string> = {
    garden: 'botanical garden', forest: 'forest', reserve: 'nature reserve', national_park: 'national park', park: 'park'
  };
  expect(places.length).toBeGreaterThan(0);
  test.setTimeout(90_000);
  await openAt(page, 'cape-town', [18.41, -33.95], 11);
  for (const { name, kind } of places) {
    // Anchored at the start: a route or a gate can carry a place's name.
    const option = new RegExp(`^${name.replace(/[()]/g, '\\$&')}.*${kinds[kind]}$`, 'i');
    await openFromSearch(page, name, option);
    const card = page.getByRole('dialog', { name });
    await expectThreeLines(card.locator('p.summary'), name);
    await card.getByRole('button', { name: /^Back/ }).click();
    await expect(card).toHaveCount(0);
  }
});

test('a route no source gives a time for says a time as an estimate, and one with a time of its own, or a line in pieces, does not @core', async ({ page }) => {
  await page.goto('route/osm-14150751', { waitUntil: 'networkidle' });
  const estimate = page.getByText(/^About (\d+ min|\d+ h( \d\d)?) \(estimate\)$/);
  await expect(estimate).toHaveCount(1);
  await expect(estimate).toHaveAttribute('title', /^Estimated for the line as drawn.*No source gives a time/);
  await page.goto('route/table-mountain--newlands-east--skeleton-gorge', { waitUntil: 'networkidle' });
  await expect(page.getByText('2-3 hrs up').first()).toBeVisible();
  await expect(page.getByText(/\(estimate\)/)).toHaveCount(0);
  // The Karbonkelberg Traverse is drawn in two pieces with a gap: what is mapped is said, and no time.
  await page.goto('route/osm-way-450743145', { waitUntil: 'networkidle' });
  await expect(page.locator('.chips li').filter({ hasText: 'Distance' })).toContainText('3.4 km mapped');
  await expect(page.getByText(/longest piece only/)).toBeVisible();
  await expect(page.getByText(/\(estimate\)/)).toHaveCount(0);
});

const TYPICAL = 'A typical time with stops. Slow or large groups take longer.';

test('what kind of time the estimate is is on the screen, whole on a small phone with large text, and says more on a tap @core', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('route/osm-14150751', { waitUntil: 'networkidle' });
  await page.evaluate(() => document.documentElement.style.setProperty('--ks-text-scale', '1.3'));
  const line = page.getByText(TYPICAL);
  await expect(line).toHaveCount(1);
  await expect(line).toBeVisible();
  const box = (await line.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const more = page.getByText(/A quick hiker can take less/);
  await expect(more).toBeHidden();
  await line.click();
  await expect(more).toBeVisible();
  if (process.env.SHOT) await page.locator('.plan').evaluate((el) => el.scrollIntoView({ block: 'center' })).then(() => page.screenshot({ path: process.env.SHOT }));
});

test('where the line cannot be read, the estimate among the figures says what kind of time it is too', async ({ page }) => {
  await page.route('**/route-lines.geojson*', (r) => r.abort());
  await page.goto('route/osm-14150751');
  await expect(page.locator('.chips li').filter({ hasText: '(estimate)' })).toBeVisible();
  await expect(page.getByText(TYPICAL)).toBeVisible();
});

test('a route of side paths, one too long for a day and one with gaps each say what their distance is, and no estimated time @core', async ({ page }) => {
  // Twelve Apostles is two paths side by side that meet near one end: the card's distance is the plan's, and the other path is apart from it.
  await page.goto('route/osm-way-817485759', { waitUntil: 'networkidle' });
  await expect(page.locator('.chips li').filter({ hasText: 'Distance' })).toContainText('7.6 km main line');
  await expect(page.locator('.chips li').filter({ hasText: 'Side paths' })).toContainText('5.4 km');
  await expect(page.locator('.plan .total').first()).toHaveText('7.6 km');
  // Sentinel to Cathedral is 60 km: a walk of days is given no hours.
  await page.goto('route/osm-8897082', { waitUntil: 'networkidle' });
  await expect(page.locator('.plan .total').first()).toHaveText('60.2 km');
  await expect(page.getByText(/\(estimate\)/)).toHaveCount(0);
  // The Panorama Trail has gaps of kilometres: CapeNature's length is given, with how much is drawn.
  await page.goto('route/osm-7144288', { waitUntil: 'networkidle' });
  await expect(page.locator('.chips li').filter({ hasText: 'Distance' })).toContainText('17 km (CapeNature)');
  await expect(page.locator('.chips li').filter({ hasText: /^Mapped/ })).toContainText('12.7 km');
});
