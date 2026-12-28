import { test, expect, type Page } from '@playwright/test';
import { signedIn } from './friends-fixtures';
import { account, cut, expectDrawn, HIKE, keep } from './map-picture';

/** A finished hike's map picture: drawn by its owner's app after the hike is saved, and sent to the server. */
test.describe.configure({ timeout: 120_000 });

const ROUTE = 'peninsula--simonstown--swartkops-traverse';

type MapBox = HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };

async function openAndSave(page: Page) {
  await page.goto(`hike?id=${HIKE}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Up the kloof' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Change who sees it' }).click();
  await page.getByRole('radio', { name: 'Everyone' }).check();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
}

test('saving a finished hike sends a picture of its map, drawn from the line friends get', { tag: '@core' }, async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const { handler, sent } = account(cut(ROUTE));
  const calls = await signedIn(page, handler);
  await openAndSave(page);
  await expect.poll(() => sent.length, { timeout: 75_000 }).toBe(1);
  await expectDrawn(page, sent[0]);
  keep('swartkops-ends-hidden', sent[0]);
  // It is gone from the page, and the hike's own map can still fetch its tiles.
  await expect(page.locator('.maplibregl-canvas')).toHaveCount(1);
  await page.evaluate(() => (document.querySelector('[data-testid="locator-map"]') as MapBox).__maplibreMap!.jumpTo({ center: [18.36, -34.03], zoom: 14 }));
  await expect.poll(() => page.evaluate(() => {
    const map = (document.querySelector('[data-testid="locator-map"]') as MapBox).__maplibreMap!;
    return map.areTilesLoaded() && map.queryRenderedFeatures().some((f) => f.source === 'trails');
  }), { timeout: 30_000 }).toBe(true);
  expect(calls.filter((c) => c.endsWith('/map-picture'))).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('with the map out of reach no picture is sent, and the hiker is told nothing', async ({ page }) => {
  await page.route('**/tiles/contours-*.pmtiles', (route) => route.abort());
  // Every map there has been on the page, the ones off its edge too.
  await page.addInitScript(() => {
    const seen = new Set<Node>();
    Object.assign(window, { mapsSeen: seen });
    new MutationObserver(() => document.querySelectorAll('.maplibregl-canvas').forEach((c) => seen.add(c)))
      .observe(document, { childList: true, subtree: true });
  });
  const { handler, sent } = account(cut(ROUTE));
  const calls = await signedIn(page, handler);
  await openAndSave(page);
  await expect.poll(() => calls.filter((c) => c.endsWith('/as-friends')).length, { timeout: 60_000 }).toBe(1);
  // Begun, and taken away again.
  await expect.poll(() => page.evaluate(() => (window as unknown as { mapsSeen: Set<Node> }).mapsSeen.size), { timeout: 30_000 }).toBe(2);
  await expect(page.locator('.maplibregl-canvas')).toHaveCount(1, { timeout: 40_000 });
  expect(sent).toHaveLength(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

/** Pictures to look at, of other maps: only when asked for (KS_PICTURES). */
for (const [name, id] of [
  ['kogelberg-long', 'cape-country--overberg--kogelberg-trail'],
  ['jonkershoek-loop', 'cape-country--winelands--jonkershoek--panorama-route'],
  ['nursery-short', 'table-mountain--newlands-east--nursery-buttress']
]) {
  test(`a sample: ${name}`, async ({ page }) => {
    test.skip(!process.env.KS_PICTURES, 'Only to look at');
    const { handler, sent } = account(cut(id));
    await signedIn(page, handler);
    await openAndSave(page);
    await expect.poll(() => sent.length, { timeout: 75_000 }).toBe(1);
    keep(name, sent[0]);
  });
}
