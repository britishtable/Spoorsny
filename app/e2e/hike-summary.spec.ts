import { test, expect, type BrowserContext, type Page } from '@playwright/test';

/**
 * A finished hike's summary from end to end: Skeleton Gorge in hiking mode on a phone, the phone's
 * position stepped along the route's own line (as e2e/hiking-mode.spec.ts does). The website records
 * no track, so the figures are the plan's and the time elapsed.
 */

test.use({ viewport: { width: 390, height: 844 } });

const ROUTE = 'table-mountain--newlands-east--skeleton-gorge';

type LonLat = [number, number];
type Session = { hikeId: string; progress: { alongM: number | null } | null };
type Shared = { isFile: boolean; name: string; type: string; size: number };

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

const at = (p: LonLat) => ({ longitude: p[0], latitude: p[1], accuracy: 8 });

const session = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('ks-hike-session') ?? 'null') as Session | null);

/** Moves the phone to `m` metres along the line and waits until the hike has taken that fix. */
async function walkTo(context: BrowserContext, page: Page, line: LonLat[], m: number) {
  await context.setGeolocation(at(pointAt(line, m)));
  await expect
    .poll(async () => Math.abs(((await session(page))?.progress?.alongM ?? -1e9) - m), { timeout: 30_000 })
    .toBeLessThan(25);
}

/** Starts a hiking-mode hike, out and back the same way, with the phone at the start of the line. */
async function startHike(context: BrowserContext, page: Page, line: LonLat[]) {
  await context.setGeolocation(at(line[0]));
  await page.goto(`route/${ROUTE}`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Start hike' }).click();
  const sheet = page.getByRole('dialog', { name: 'Start hike' });
  await sheet.getByRole('checkbox', { name: /Hiking mode/ }).check();
  await sheet.getByRole('radio', { name: 'Back the same way' }).check();
  await sheet.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page).toHaveURL(/\?hike=/, { timeout: 30_000 });
  await walkTo(context, page, line, 0);
}

/** Finish in the hike's bar, which opens the summary page. */
async function finish(page: Page) {
  await page.getByRole('navigation', { name: 'Hike' }).getByRole('button', { name: 'Finish' }).click();
  await expect(page).toHaveURL(/\/hike\?id=/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { level: 1, name: /Skeleton Gorge/ })).toBeVisible();
}

const chip = (page: Page, label: string) => page.locator('.chips li').filter({ hasText: label });
const passed = (page: Page, name: string) => page.locator('.passed li').filter({ hasText: name });

test.beforeEach(async ({ context, page }) => {
  await context.grantPermissions(['geolocation']);
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'cape-town'));
});

test('Finish opens the summary, and Share hands over a PNG of it', async ({ context, page }) => {
  test.setTimeout(180_000);
  // The share sheet stands in: headless Chromium has none. What it was given is kept on window.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async ({ files = [] }: ShareData) => {
        (window as unknown as { shared: Shared[] }).shared = files.map((f) => ({
          isFile: f instanceof File,
          name: f.name,
          type: f.type,
          size: f.size
        }));
      }
    });
  });
  const line = await routeLine(page);
  await startHike(context, page, line);
  // Up past the waterfall, 1.5 km in: the landmark this line passes.
  for (let m = 150; m <= 1650; m += 150) await walkTo(context, page, line, m);
  await finish(page);

  await expect(chip(page, 'Distance')).toHaveText(/^\s*Distance\s+[\d.]+ k?m planned\s*$/);
  await expect(chip(page, 'Time')).toHaveText(/^\s*Time\s+\S.*$/);
  await expect(page.getByRole('heading', { name: 'Landmarks passed' })).toBeVisible();
  await expect(passed(page, 'Skeleton Waterfall')).toHaveText(/^\s*Skeleton Waterfall\s*\d\d:\d\d\s*$/);

  await page.getByRole('button', { name: 'Share' }).click();
  const shared = () => page.evaluate(() => (window as unknown as { shared?: Shared[] }).shared ?? null);
  await expect.poll(shared).not.toBeNull();
  const files = (await shared())!;
  expect(files).toHaveLength(1);
  expect(files[0]).toMatchObject({ isFile: true, type: 'image/png' });
  expect(files[0].name).toMatch(/\.png$/);
  expect(files[0].size).toBeGreaterThan(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('with the ends hidden, a place passed at the start has no time', async ({ context, page }) => {
  test.setTimeout(240_000);
  const line = await routeLine(page);
  const total = lengthOf(line);
  await startHike(context, page, line);

  // The website offers no hide-the-ends choice for a hike without a recording, so it is set on the
  // journal's own record, as a synced hike would arrive with it. The reload reads it back.
  const { hikeId } = (await session(page))!;
  await page.evaluate(
    (id) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('kaapspoor');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('hikes', 'readwrite');
          const store = tx.objectStore('hikes');
          const get = store.get(id);
          get.onsuccess = () => store.put({ ...get.result, hideEnds: true });
          tx.onerror = () => reject(tx.error);
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
        };
      }),
    hikeId
  );
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.getByRole('navigation', { name: 'Hike' })).toBeVisible();

  // Up and back down to the start: the gate there is passed on the way home.
  for (let m = 150; m < total - 100; m += 150) await walkTo(context, page, line, m);
  await context.setGeolocation(at(line[line.length - 1]));
  await expect(page.getByTestId('hike-strip').locator('[role="status"]')).toHaveText(/^\s*Heading back\s*$/);
  for (let m = total - 300; m > 0; m -= 150) await walkTo(context, page, line, m);
  await walkTo(context, page, line, 0);
  await finish(page);

  // The name alone near the start; the time stays for a place far from both ends. Both are the
  // app's own landmarks, so neither depends on the trails archive being read.
  await expect(passed(page, 'Gate 3 (Rycroft Gate)')).toHaveText(/^\s*Gate 3 \(Rycroft Gate\)\s*$/);
  await expect(passed(page, 'Skeleton Waterfall')).toHaveText(/^\s*Skeleton Waterfall\s*\d\d:\d\d\s*$/);
});
