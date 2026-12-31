import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { at, lengthOf, routeLine, walkTo as walk, type LonLat } from './walk';

/**
 * A finished hike's summary from end to end: Skeleton Gorge in hiking mode on a phone, the phone's
 * position stepped along the route's own line (e2e/walk.ts). The website records
 * no track, so the figures are the plan's and the time elapsed.
 */

test.use({ viewport: { width: 390, height: 844 } });

const ROUTE = 'table-mountain--newlands-east--skeleton-gorge';

type Session = { hikeId: string; progress: { alongM: number | null } | null };
type Shared = { isFile: boolean; name: string; type: string; size: number };

const session = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('ks-hike-session') ?? 'null') as Session | null);

/** walkTo with longer for each fix: 15 s has run out here on a loaded machine. */
const walkTo = (context: BrowserContext, page: Page, line: LonLat[], m: number) =>
  walk(context, page, line, m, 30_000);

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
  await page.getByRole('navigation', { name: 'Hike' }).getByRole('button', { name: 'End hike' }).click();
  await page.getByRole('dialog', { name: 'End this hike?' }).getByRole('button', { name: 'Save hike' }).click();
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
  const line = await routeLine(page, ROUTE);
  await startHike(context, page, line);
  // Up past the waterfall, 1.5 km in: the landmark this line passes.
  for (let m = 150; m <= 1650; m += 150) await walkTo(context, page, line, m);
  await finish(page);

  await expect(chip(page, 'Distance')).toHaveText(/^\s*Distance\s+[\d.]+ k?m planned\s*$/);
  await expect(chip(page, 'Time')).toHaveText(/^\s*Time\s+(\d+ min|\d+ h( \d\d)?)\s*$/);
  await expect(page.getByRole('heading', { name: 'Landmarks passed' })).toBeVisible();
  await expect(passed(page, 'Skeleton Waterfall')).toHaveText(/^\s*Skeleton Waterfall\s*\d\d:\d\d\s*$/);

  await page.getByRole('button', { name: 'Share' }).click();
  const shared = () => page.evaluate(() => (window as unknown as { shared?: Shared[] }).shared ?? null);
  // The picture is drawn first, which a busy machine takes its time over: until it is handed over, or the page says it could not be.
  await page.waitForFunction(() => 'shared' in window || document.querySelector('[role="alert"]') !== null, null, { timeout: 60_000 });
  await expect(page.getByRole('alert')).toHaveCount(0);
  const files = (await shared())!;
  expect(files).toHaveLength(1);
  expect(files[0]).toMatchObject({ isFile: true, type: 'image/png' });
  expect(files[0].name).toMatch(/\.png$/);
  expect(files[0].size).toBeGreaterThan(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('with the ends hidden, a place passed at the start has no time', async ({ context, page }) => {
  test.setTimeout(240_000);
  const line = await routeLine(page, ROUTE);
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
          const tx = open.result.transaction('walks', 'readwrite');
          const store = tx.objectStore('walks');
          const get = store.get(id);
          get.onsuccess = () => {
            if (!get.result) return reject(new Error(`No hike ${id} in the journal to set hideEnds on.`));
            store.put({ ...get.result, hideEnds: true });
          };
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
