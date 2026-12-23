import { test, expect, type BrowserContext, type Page } from '@playwright/test';

/**
 * Hiking mode from end to end: Skeleton Gorge walked up and back the same way, on a phone, with
 * the phone's position stepped along the route's own line.
 */

test.use({ viewport: { width: 390, height: 844 } });

const ROUTE = 'table-mountain--newlands-east--skeleton-gorge';

type LonLat = [number, number];
type MapEl = HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };
type Item = { name: string; alongM: number };
type Session = {
  progress: { phase: string; alongM: number | null; off: boolean } | null;
  items: Item[];
  notices: { shownIds: string[] };
};

const metres = (a: LonLat, b: LonLat) => Math.hypot((a[0] - b[0]) * 92_300, (a[1] - b[1]) * 111_320);

/** The route's main line, as the build serves it. */
async function routeLine(page: Page): Promise<LonLat[]> {
  await page.goto('');
  return page.evaluate(async (id) => {
    const lines = (await (await fetch('data/route-lines.geojson')).json()) as {
      features: { properties: { routeId: string; role: string }; geometry: { coordinates: number[][] } }[];
    };
    const main = lines.features.find((f) => f.properties.routeId === id && f.properties.role === 'main')!;
    return main.geometry.coordinates.map((c): [number, number] => [c[0], c[1]]);
  }, ROUTE);
}

const lengthOf = (line: LonLat[]) => line.slice(1).reduce((sum, p, i) => sum + metres(line[i], p), 0);

/** The point `m` metres along the line. */
function pointAt(line: LonLat[], m: number): LonLat {
  let left = Math.max(0, m);
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const d = metres(a, b);
    if (left <= d && d > 0) return [a[0] + ((b[0] - a[0]) * left) / d, a[1] + ((b[1] - a[1]) * left) / d];
    left -= d;
  }
  return line[line.length - 1];
}

/** A point beside the line near `m`, about `off` metres from every part of it. */
function beside(line: LonLat[], m: number, off: number): LonLat {
  const on = pointAt(line, m);
  const all: LonLat[] = [];
  for (let d = 0; d <= lengthOf(line); d += 5) all.push(pointAt(line, d));
  const clear = (p: LonLat) => Math.min(...all.map((q) => metres(p, q)));
  const round = Array.from({ length: 72 }, (_, k): LonLat => {
    const a = (k * Math.PI) / 36;
    return [on[0] + (Math.cos(a) * off) / 92_300, on[1] + (Math.sin(a) * off) / 111_320];
  });
  return round.reduce((best, p) => (clear(p) > clear(best) ? p : best));
}

const at = (p: LonLat) => ({ longitude: p[0], latitude: p[1], accuracy: 8 });

const session = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('ks-hike-session') ?? 'null') as Session | null);

/** Moves the phone to `m` metres along the line and waits until the hike has taken that fix. */
async function walkTo(context: BrowserContext, page: Page, line: LonLat[], m: number) {
  await context.setGeolocation(at(pointAt(line, m)));
  await expect
    .poll(async () => Math.abs(((await session(page))?.progress?.alongM ?? -1e9) - m), { timeout: 15_000 })
    .toBeLessThan(25);
}

/**
 * Moves the map to a view of Table Mountain with pins and other routes' lines in planning, waits until it is drawn and still, and counts
 * what each layer drew there: -1 for a layer the style lacks, which queryRenderedFeatures hides.
 */
async function drawnAt(page: Page, layers: string[]): Promise<Record<string, number>> {
  let counts: Record<string, number> = {};
  await expect
    .poll(
      async () => {
        const found = await page.evaluate((layers) => {
          const map = (document.querySelector('[data-testid="map"]') as MapEl | null)?.__maplibreMap;
          if (!map || !map.isStyleLoaded()) return null;
          const c = map.getCenter();
          if (Math.abs(c.lng - 18.42) > 1e-6 || Math.abs(c.lat + 33.98) > 1e-6 || map.getZoom() !== 13) {
            map.jumpTo({ center: [18.42, -33.98], zoom: 13 });
            return null;
          }
          if (map.isMoving() || !map.loaded()) return null;
          return Object.fromEntries(
            layers.map((id) => [id, map.getLayer(id) ? map.queryRenderedFeatures(undefined, { layers: [id] }).length : -1])
          );
        }, layers);
        if (found) counts = found;
        return found !== null;
      },
      { timeout: 30_000 }
    )
    .toBe(true);
  return counts;
}

/** Start hike on the route page, with Hiking mode ticked or left as it comes (unticked). */
async function startHike(page: Page, hikingMode: boolean) {
  await page.goto(`route/${ROUTE}`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Start hike' }).click();
  const sheet = page.getByRole('dialog', { name: 'Start hike' });
  const box = sheet.getByRole('checkbox', { name: /Hiking mode/ });
  await expect(box).not.toBeChecked();
  if (hikingMode) {
    await box.check();
    await sheet.getByRole('radio', { name: 'Back the same way' }).check();
  }
  await sheet.getByRole('button', { name: 'Start', exact: true }).click();
}

test.beforeEach(async ({ context, page }) => {
  await context.grantPermissions(['geolocation']);
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'cape-town'));
});

test('a Skeleton Gorge out-and-back in hiking mode', async ({ context, page }) => {
  test.setTimeout(240_000);
  const line = await routeLine(page);
  const total = lengthOf(line);
  await context.setGeolocation(at(line[0]));

  await startHike(page, true);
  await expect(page).toHaveURL(/\?hike=/, { timeout: 30_000 });
  const strip = page.getByTestId('hike-strip').locator('[role="status"]');
  const notice = page.getByTestId('hike-notice');
  await walkTo(context, page, line, 0);
  await walkTo(context, page, line, 200);
  await expect(strip).toHaveText(/^\s*\S+ k?m done · \S+ k?m to the turnaround\s*$/);

  await test.step('pins and other routes are hidden; the hiked line is drawn', async () => {
    const drawn = await drawnAt(page, ['pins', 'pins-cluster', 'area-trails', 'hike-line-togo']);
    expect(drawn['pins']).toBe(0);
    expect(drawn['pins-cluster']).toBe(0);
    expect(drawn['area-trails']).toBe(0);
    expect(drawn['hike-line-togo']).toBeGreaterThan(0);
  });

  // The landmarks data has no Breakfast Rock: the landmark the line does pass is the waterfall.
  const falls = (await session(page))!.items.find((i) => i.name === 'Skeleton Waterfall');
  expect(falls).toBeDefined();
  await test.step('a notice on the way up to the waterfall', async () => {
    for (let m = 350; m < falls!.alongM - 200; m += 150) await walkTo(context, page, line, m);
    await walkTo(context, page, line, falls!.alongM - 100);
    await expect(notice).toContainText(/Skeleton Waterfall, \d+ m ahead, on your (left|right)/);
  });

  await test.step('the top turns the walk round', async () => {
    for (let m = falls!.alongM + 100; m < total - 100; m += 150) await walkTo(context, page, line, m);
    await context.setGeolocation(at(line[line.length - 1]));
    await expect(strip).toHaveText(/^\s*Heading back\s*$/);
    // Past the tight zigzags just under the top, where one point is near two parts of the line.
    await walkTo(context, page, line, total - 300);
    // "Heading back" stays 30 s.
    await expect(strip).toHaveText(/^\s*\S+ k?m done · \S+ k?m to the start\s*$/, { timeout: 45_000 });
  });

  await test.step('80 m off the line', async () => {
    const off = beside(line, total - 450, 80);
    await walkTo(context, page, line, total - 450);
    await context.setGeolocation(at(off));
    await expect(strip).toHaveText(/^\s*Off route by \d+ m( · the route is to your (left|right))?\s*$/);
    await walkTo(context, page, line, total - 470);
    await expect(strip).toHaveText(/to the start\s*$/);
  });

  await test.step('a reload comes back to the same walk', async () => {
    const before = (await session(page))!;
    const said = (await strip.innerText()).trim();
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page).toHaveURL(/\?hike=/);
    await expect(strip).toHaveText(said);
    await expect(page.getByRole('navigation', { name: 'Hike' })).toBeVisible();
    const after = (await session(page))!;
    expect(after.progress!.phase).toBe('back');
    expect(after.notices.shownIds).toEqual(before.notices.shownIds);
  });

  await test.step('Whole map shows the pins, and back to the hike hides them', async () => {
    const bar = page.getByRole('navigation', { name: 'Hike' });
    await bar.getByRole('button', { name: 'Whole map' }).click();
    for (const layer of ['pins', 'area-trails']) {
      await expect.poll(async () => (await drawnAt(page, [layer]))[layer], { timeout: 20_000 }).toBeGreaterThan(0);
    }
    await bar.getByRole('button', { name: 'Back to hike' }).click();
    await expect(bar.getByRole('button', { name: 'Whole map' })).toBeVisible();
    // The layers are hidden on the next map update, not at the click.
    await expect.poll(() => drawnAt(page, ['pins', 'pins-cluster'])).toEqual({ pins: 0, 'pins-cluster': 0 });
  });

  await page.getByRole('navigation', { name: 'Hike' }).getByRole('button', { name: 'Finish' }).click();
  await expect(page).toHaveURL(new RegExp(`route/${ROUTE}`));
  await expect(page.getByTestId('hike-strip')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Start hike' })).toBeVisible();
  expect(await session(page)).toBeNull();
});

test('Start with Hiking mode unticked stays on the route page', async ({ context, page }) => {
  const line = await routeLine(page);
  await context.setGeolocation(at(line[0]));
  await startHike(page, false);
  await expect(page.getByRole('button', { name: 'Finish hike' })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`route/${ROUTE}$`));
  await expect(page.getByTestId('hike-strip')).toHaveCount(0);
  expect(await session(page)).toBeNull();
});
