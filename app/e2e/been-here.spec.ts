import { expect, test, type Page } from '@playwright/test';

/**
 * "Been here": ticking a landmark by hand, signed out. The tick is kept on the device, shows on the
 * landmark's card and is counted under "Places you've been".
 */

const BLOCKHOUSE = { name: "King's Blockhouse", card: "King's Blockhouse", lon: 18.45029, lat: -33.95072, layer: 'pois-history' };
// The map names the car park by its forest; its card is the trailhead's own entry.
const CAR_PARK = { name: 'Cecilia Forest', card: 'Cecilia Forest parking', lon: 18.42664, lat: -33.99856, layer: 'pois-trailhead' };
type Spot = typeof BLOCKHOUSE;

// The map is found, tapped and (in the first test) found again after a reload: each search may take
// most of the usual half minute on a slow renderer.
test.describe.configure({ timeout: 120_000 });

const open = async (page: Page) => {
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'cape-town'));
  await page.goto('', { waitUntil: 'networkidle' });
};

/** Where on the page the named feature is drawn, once the map has it; null until then. */
function spotOf(page: Page, s: Spot) {
  return page.evaluate(({ name, lon, lat, layer }) => {
    const el = document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };
    const map = el?.__maplibreMap;
    if (!map || !map.isStyleLoaded()) return null;
    const c = map.getCenter();
    if (Math.abs(c.lng - lon) > 1e-5 || Math.abs(c.lat - lat) > 1e-5 || map.getZoom() !== 15) {
      map.jumpTo({ center: [lon, lat], zoom: 15 });
      return null;
    }
    if (map.isMoving() || !map.areTilesLoaded() || !map.getLayer(layer)) return null;
    const f = map.queryRenderedFeatures({ layers: [layer] }).find((x) => x.properties.name === name);
    if (!f) return null;
    const p = map.project((f.geometry as GeoJSON.Point).coordinates as [number, number]);
    const r = el.getBoundingClientRect();
    return { x: r.left + p.x, y: r.top + p.y };
  }, { name: s.name, lon: s.lon, lat: s.lat, layer: s.layer });
}

/** Taps the feature on the map and gives its card. */
async function tap(page: Page, s: Spot) {
  let at: { x: number; y: number } | null = null;
  await expect.poll(async () => (at = await spotOf(page, s)) !== null, { timeout: 30_000 }).toBe(true);
  // One more look once settled: a symbol can be placed a frame after the tiles report loaded.
  await page.waitForTimeout(300);
  at = (await spotOf(page, s)) ?? at;
  await page.mouse.click(at!.x, at!.y);
  const card = page.getByRole('dialog', { name: s.card });
  // Where a path or another name lies under the same tap, the map asks which was meant.
  const choice = page.getByRole('region', { name: "What's here?" }).getByRole('button', { name: `· ${s.card}`, exact: false });
  await expect(card.or(choice).first()).toBeVisible({ timeout: 10_000 });
  if (!(await card.isVisible())) await choice.first().click();
  await expect(card).toBeVisible({ timeout: 10_000 });
  return card;
}

async function tickIn2019(page: Page) {
  const card = await tap(page, BLOCKHOUSE);
  await card.getByRole('button', { name: "I've been here" }).click();
  await card.getByRole('radio', { name: 'Just a year' }).check();
  await card.getByRole('textbox', { name: 'Year' }).fill('2019');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card.getByText('Been here', { exact: true })).toBeVisible();
  await expect(card.getByText('In 2019', { exact: true })).toBeVisible();
  return card;
}

test('"I\'ve been here" ticks a place, survives a reload, and shows under Places you\'ve been', { tag: '@core' }, async ({ page }) => {
  await open(page);
  await tickIn2019(page);

  // Kept on the device: there after a reload, on the card opened again.
  await page.reload({ waitUntil: 'networkidle' });
  const again = await tap(page, BLOCKHOUSE);
  await expect(again.getByText('Been here', { exact: true })).toBeVisible();
  await expect(again.getByText('In 2019', { exact: true })).toBeVisible();
  await expect(again.getByRole('button', { name: "I've been here" })).toHaveCount(0);

  // And counted by area.
  await page.goto('been');
  await expect(page.getByRole('heading', { level: 1, name: "Places you've been" })).toBeVisible();
  await expect(page.getByText('1 place in all, none this year.')).toBeVisible();
  const area = page.locator('details', { hasText: /Cape Town: 1 of \d+/ });
  await area.locator('summary').click();
  const first = area.getByRole('listitem').first();
  await expect(first).toContainText("King's Blockhouse");
  await expect(first.getByRole('img', { name: 'Been here' })).toBeVisible();
});

test('Remove asks first, and the card goes back to the button', async ({ page }) => {
  await open(page);
  const card = await tickIn2019(page);
  await card.getByRole('button', { name: 'Done' }).click();
  await card.getByRole('button', { name: 'Remove', exact: true }).click();
  const ask = card.getByRole('alertdialog');
  await expect(ask).toContainText('Remove this tick? Its photos are removed too.');
  // Keep leaves it ticked.
  await ask.getByRole('button', { name: 'Keep' }).click();
  await expect(card.getByText('In 2019', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: 'Remove', exact: true }).click();
  await card.getByRole('alertdialog').getByRole('button', { name: 'Remove tick' }).click();
  await expect(card.getByRole('button', { name: "I've been here" })).toBeVisible();
  await expect(card.getByText('Been here', { exact: true })).toHaveCount(0);
});

test("a trailhead's card has no \"I've been here\"", async ({ page }) => {
  await open(page);
  const card = await tap(page, CAR_PARK);
  await expect(card.getByRole('button', { name: 'Navigate here' })).toBeVisible();
  await expect(card.getByRole('button', { name: "I've been here" })).toHaveCount(0);
});

test('the menu opens Places you\'ve been, which says what to do when nothing is ticked', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: "Places you've been" }).click();
  await expect(page.getByRole('heading', { level: 1, name: "Places you've been" })).toBeVisible();
  await expect(page.getByText(/Nothing ticked yet\. Finish a hike with a track/)).toBeVisible();
  await expect(page.getByText(/Cape Town: 0 of \d+/)).toBeVisible();
});
