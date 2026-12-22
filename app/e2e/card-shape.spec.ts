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
  // An alert of the last 180 days opens Safety, and nothing else is ever open.
  const file = JSON.parse(readFileSync(new URL('../../data/places-cape-town.json', import.meta.url), 'utf-8')) as {
    places: { name: string; alerts?: { date: string }[] }[];
  };
  const name = 'Kirstenbosch National Botanical Garden';
  const alerts = file.places.find((p) => p.name === name)!.alerts ?? [];
  const now = new Date();
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const open = alerts.some((a) => (today - Date.parse(a.date)) / 86_400_000 <= 180) ? ['Safety'] : [];

  await openAt(page, 'cape-town', [18.41, -33.95], 11);
  await openFromSearch(page, 'kirsten', new RegExp(`^${name}.*botanical garden`, 'i'));
  const card = page.getByRole('dialog', { name });
  await expect(card).toBeVisible();

  const chips = card.locator('ul.chips');
  await expect(chips.locator('li .label')).toHaveText(['Fee', 'Gates', 'Hours', 'Dogs', 'Bikes']);
  expect(await wraps(chips)).toBe('wrap');

  await expect(card.locator('details').first()).toBeAttached();
  await expect(card.locator('details', { has: page.getByRole('heading', { name: 'Safety' }) })).toHaveCount(1);
  await expect(card.locator('details[open] h3')).toHaveText(open);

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
