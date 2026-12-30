import { test, expect, type Page } from '@playwright/test';
import { signedIn } from './friends-fixtures';
import { account, cut, expectDrawn, HIKE, keep, look } from './map-picture';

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

test('where who sees a hike is chosen, Show the route first is off, and turned on it goes to the account', { tag: '@core' }, async ({ page }) => {
  const { handler } = account(cut(ROUTE));
  const saved: Record<string, unknown>[] = [];
  await signedIn(page, (at) => {
    if (at.method === 'PUT' && at.path === `/api/v1/hikes/${HIKE}`) saved.push(at.body as Record<string, unknown>);
    return handler(at);
  });
  await page.goto(`hike?id=${HIKE}`);
  await page.getByRole('button', { name: 'Change who sees it' }).click();
  const lead = page.getByRole('switch', { name: 'Show the route first' });
  expect(await lead.evaluate((i: HTMLInputElement) => i.checked)).toBe(false);
  await expect(page.getByText('Friends see the map before your photos.')).toBeVisible();
  await lead.click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => saved.at(-1)?.routeFirst, { timeout: 20_000 }).toBe(true);
  expect(saved.at(-1)?.visibility).toBe('FRIENDS');
});

test('a hike that hides its ends says so where who sees it is chosen, and one switch shows them', { tag: '@core' }, async ({ page }) => {
  const { handler } = account(cut(ROUTE));
  const saved: Record<string, unknown>[] = [];
  await signedIn(page, (at) => {
    if (at.method === 'PUT' && at.path === `/api/v1/hikes/${HIKE}`) saved.push(at.body as Record<string, unknown>);
    return handler(at);
  });
  await page.goto(`hike?id=${HIKE}`);
  await page.getByRole('button', { name: 'Change who sees it' }).click();
  await expect(page.getByText("Others don't see the first and last part of your line, at least 300 m at each end.")).toBeVisible();
  await page.getByRole('switch', { name: 'Hide where it starts and ends' }).click();
  await expect(page.getByText(/^Others see exactly where your line starts and ends\./)).toBeVisible();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect.poll(() => saved.at(-1)?.hideEnds, { timeout: 20_000 }).toBe(false);
  // Without this the account keeps them hidden.
  expect(saved.some((b) => b.hideEnds === false && b.showEndsChosen === true)).toBe(true);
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

test('what says a picture is drawn is not taken in by a bare map with a line and the credit on it', async ({ page }) => {
  const b64 = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 960, height: 720 });
    const ctx = canvas.getContext('2d')!;
    const fill = (colour: string, x: number, y: number, w: number, h: number) => { ctx.fillStyle = colour; ctx.fillRect(x, y, w, h); };
    fill('#e9e6df', 0, 0, 960, 720);
    fill('#a9cbe0', 0, 400, 960, 320);
    for (const [colour, width] of [['#ffffff', 14], ['#7c3aed', 8]] as const) {
      ctx.strokeStyle = colour;
      ctx.lineWidth = width;
      ctx.beginPath();
      for (let x = 72; x <= 888; x += 12) ctx.lineTo(x, 360 + 280 * Math.sin(x / 90));
      ctx.stroke();
    }
    fill('rgba(255, 255, 255, 0.82)', 540, 672, 408, 36);
    ctx.fillStyle = '#22302a';
    ctx.font = '600 22px sans-serif';
    ctx.fillText('\u00a9 OpenStreetMap, Copernicus DEM', 552, 698);
    return canvas.toDataURL('image/jpeg', 0.88).split(',')[1];
  });
  const { colours } = await look(page, { image: Buffer.from(b64, 'base64'), stamp: '', type: 'image/jpeg' });
  expect(colours).toBeLessThan(10);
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
