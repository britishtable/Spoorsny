import { expect, test, type Page } from '@playwright/test';

/**
 * Cape Town's named OpenStreetMap routes (data/network-cape-town.geojson), drawn as every route
 * is: a tap selects the route, and the leg's card says how far and how high, how hard OSM grades
 * it, and where it is from.
 */

/** Opens Cape Town at [lon, lat] and taps the map there once the route's line is drawn under it. */
// In the mid zoom band (bands.ts: 11 to 14), where a route's line under the finger is what was aimed
// at: the route is selected and its leg's card opens. Close in, from z14, a route line on a path is
// two lines under the finger and the tap asks "What's here?" instead (tap.spec.ts).
const TAP_ZOOM = 13;
// On the Diagonal Route where the longer Kasteelspoort - Diagonal Route loop shares it.
const DIAGONAL = [18.395284, -33.966265] as const;
const PIPE = [18.393875, -33.945629] as const;

async function tapLine(page: Page, lon: number, lat: number, zoom = TAP_ZOOM) {
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'cape-town'));
  await page.goto('', { waitUntil: 'networkidle' });
  let at: { x: number; y: number } | null = null;
  await expect
    .poll(
      async () =>
        (at = await page.evaluate(
          ({ lon, lat, zoom }) => {
            const el = document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };
            const map = el?.__maplibreMap;
            if (!map || !map.isStyleLoaded()) return null;
            const c = map.getCenter();
            if (Math.abs(c.lng - lon) > 1e-6 || Math.abs(c.lat - lat) > 1e-6 || map.getZoom() !== zoom) {
              map.jumpTo({ center: [lon, lat], zoom });
              return null;
            }
            if (map.isMoving() || !map.areTilesLoaded()) return null;
            const p = map.project([lon, lat]);
            if (!map.queryRenderedFeatures([[p.x - 3, p.y - 3], [p.x + 3, p.y + 3]], { layers: ['area-trails'] }).length) return null;
            const r = el.getBoundingClientRect();
            return { x: r.left + p.x, y: r.top + p.y };
          },
          { lon, lat, zoom }
        )),
      { timeout: 30_000 }
    )
    .not.toBeNull();
  await page.mouse.click(at!.x, at!.y);
}

test('tapping the Pipe Track says how far, how high and how hard, and links OpenStreetMap', async ({ page }) => {
  await tapLine(page, 18.393875, -33.945629);
  const card = page.getByRole('dialog', { name: 'Pipe Track' });
  await expect(card).toBeVisible();
  await expect(card.locator('.chips li', { hasText: 'Distance' })).toContainText(/\d+(\.\d)? k?m/);
  await expect(card.locator('.chips li', { hasText: 'Climb' })).toContainText(/↑\d+ m ↓\d+ m/);
  await expect(card.locator('.chips li', { hasText: 'Difficulty' })).toContainText('Mountain hiking (SAC T2)');
  await expect(card.getByRole('link', { name: 'OpenStreetMap' })).toHaveAttribute('href', 'https://www.openstreetmap.org/relation/6305522');
  await expect(card.getByRole('img').first()).toBeVisible();
});

test('tapping a line selects its route, as a guide route is selected', { tag: '@core' }, async ({ page }) => {
  await tapLine(page, PIPE[0], PIPE[1]);
  const preview = page.getByLabel('Route preview');
  await expect(preview.getByRole('heading', { name: 'Pipe Track' })).toBeVisible();
  await expect(preview.getByText('From a named route in OpenStreetMap.')).toBeVisible();
});

test('a stretch two routes share says so on the card', async ({ page }) => {
  // Still mid band, but zoomed in past the route pins' cluster (z13) and the Barrier Cave's icon
  // (z13.5), which would be point targets under the finger and make it a list.
  await tapLine(page, DIAGONAL[0], DIAGONAL[1], 13.9);
  await expect(page.getByRole('dialog')).toContainText(/Also part of\s*Diagonal Route/);
});

test('a route the guide also has opens the guide route, the same route', async ({ page }) => {
  await tapLine(page, 18.435683, -33.96284);
  await expect(page.getByRole('dialog', { name: 'Newlands Ravine' })).toBeVisible();
  await expect(page.getByLabel('Route preview').getByRole('link', { name: 'Open full route' })).toHaveAttribute('href', /\/route\/table-mountain--newlands-east--newlands-ravine$/);
});

test('an OSM-only route opens its own route page, notes and all', async ({ page }) => {
  await tapLine(page, PIPE[0], PIPE[1]);
  await page.getByLabel('Route preview').getByRole('link', { name: 'Open full route' }).click();
  // By its readable address: the route's id is osm-6305522, and another Pipe Track is in the Overberg.
  await expect(page).toHaveURL(/\/route\/pipe-track-twelve-apostles$/);
  await expect(page.getByRole('heading', { name: 'Pipe Track', level: 1 })).toBeVisible();
  await expect(page.getByText('From a named route in OpenStreetMap.')).toBeVisible();
  await expect(page.getByRole('link', { name: /Secret Cape Town/i })).toBeVisible();
});

test('search finds an OSM route and previews it', async ({ page }) => {
  await page.goto('./');
  // The button is in the page before the app is: pressed that early, it does nothing.
  await page.locator('[data-map-ready="true"]').waitFor({ state: 'attached' });
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('combobox', { name: 'Search' }).fill('Pipe Track');
  await page.getByRole('option', { name: /^Pipe Track/ }).first().click();
  const preview = page.getByLabel('Route preview');
  await expect(preview.getByText('From a named route in OpenStreetMap.')).toBeVisible();
  await expect(preview.getByText(/Kloof Nek/).first()).toBeVisible();
});

test("a route with sourced notes shows them, with where they're from", async ({ page }) => {
  await tapLine(page, 18.393875, -33.945629);
  const preview = page.getByLabel('Route preview');
  await expect(preview).toContainText('named after the water pipeline beside it, built in 1887');
  await expect(preview.getByRole('link', { name: /Secret Cape Town/i })).toBeVisible();
  // Said once: the stretch on top of it keeps to its own facts.
  await expect(page.getByRole('dialog', { name: 'Pipe Track' })).not.toContainText('1887');
});
