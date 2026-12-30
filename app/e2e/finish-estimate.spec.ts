import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { lengthOf, pointAt, routeLine, type LonLat } from './walk';

/**
 * When the hiker will finish: not said at the start, and once the walk has shown their pace, from that pace.
 * The phone's GPS is stood in for, as each fix has to come with a time of its own.
 */

test.use({ viewport: { width: 390, height: 844 }, timezoneId: 'Africa/Johannesburg' });

const ROUTE = 'table-mountain--newlands-east--skeleton-gorge';

type Gps = { listeners: Map<number, PositionCallback>; last: GeolocationPosition | null };

/** Moves the page's clock to `at` and gives it the fix taken then. */
async function fix(page: Page, p: LonLat, at: number) {
  await page.clock.setFixedTime(at);
  await page.evaluate(([longitude, latitude, timestamp]) => {
    const gps = (window as unknown as { __gps: Gps }).__gps;
    gps.last = { coords: { longitude, latitude, accuracy: 8 }, timestamp } as GeolocationPosition;
    gps.listeners.forEach((fn) => fn(gps.last!));
  }, [p[0], p[1], at] as const);
}

/** Starts Skeleton Gorge there and back in hiking mode at `start`, and walks its first 1.2 km at `speed` m a second. */
async function walkOn(context: BrowserContext, page: Page, start: string, speed: number, atTheFoot?: (strip: Locator) => Promise<void>) {
  await context.grantPermissions(['geolocation']);
  await page.addInitScript(() => {
    localStorage.setItem('kaapspoor.region', 'cape-town');
    const gps: Gps = { listeners: new Map(), last: null };
    (window as unknown as { __gps: Gps }).__gps = gps;
    let n = 0;
    navigator.geolocation.watchPosition = (fn) => {
      gps.listeners.set(++n, fn);
      if (gps.last) fn(gps.last);
      return n;
    };
    navigator.geolocation.clearWatch = (id) => void gps.listeners.delete(id);
  });
  let at = Date.parse(start);
  await page.clock.setFixedTime(at);
  const line = await routeLine(page, ROUTE);

  await page.goto(`route/${ROUTE}`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Start hike' }).click();
  const sheet = page.getByRole('dialog', { name: 'Start hike' });
  await sheet.getByRole('checkbox', { name: /Hiking mode/ }).check();
  await sheet.getByRole('radio', { name: 'Back the same way' }).check();
  await sheet.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page).toHaveURL(/\?hike=/, { timeout: 30_000 });

  const strip = page.getByTestId('hike-strip');
  await fix(page, line[0], (at += 10_000));
  await expect(strip).toContainText('to the turnaround');
  await atTheFoot?.(strip);
  for (let m = 24; m <= 1200; m += 24) await fix(page, pointAt(line, m), (at += (24 / speed) * 1000));
  return { strip, line };
}

/** Both are read whole on the smallest phone with large text. */
async function readWhole(page: Page, texts: Locator[]) {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addStyleTag({ content: 'html { font-size: 130%; }' });
  for (const text of texts) {
    await expect.poll(() => text.evaluate((el) => {
      const box = el.closest('[data-testid="hike-strip"]')!.getBoundingClientRect();
      return Math.round(el.getBoundingClientRect().bottom - box.bottom) <= 0 && el.scrollWidth <= el.clientWidth;
    })).toBe(true);
  }
}

test("says when the hiker will finish only once it knows the walk's pace", { tag: '@core' }, async ({ context, page }, testInfo) => {
  test.setTimeout(120_000);
  const { strip, line } = await walkOn(context, page, '2026-12-22T07:00:00+02:00', 0.6, async (strip) => {
    await expect(strip).toContainText(/Turn back by \d\d:\d\d/);
    await expect(strip).not.toContainText(/Finish about|End of the route|Back at the start/);
  });
  const finish = strip.getByText(/^Finish about \d\d:\d\d$/);
  await expect(finish).toBeVisible();
  const [, h, min] = /(\d\d):(\d\d)/.exec(await finish.innerText())!;
  // The gorge is steeper from here on: longer than all of it at that speed, but nowhere near dark.
  const hours = Number(h) + Number(min) / 60 - 7;
  const atThatSpeed = (2 * lengthOf(line)) / 0.6 / 3600;
  expect(hours).toBeGreaterThan(atThatSpeed);
  expect(hours).toBeLessThan(atThatSpeed * 1.8);
  await expect(strip).not.toContainText('sunset');

  await readWhole(page, [finish, strip.locator('.turn', { hasText: 'Turn back' })]);
  await page.screenshot({ path: testInfo.outputPath('finish-320.png') });
});

test('a slow walk begun at midday in June is warned of the dark', async ({ context, page }, testInfo) => {
  test.setTimeout(120_000);
  const { strip } = await walkOn(context, page, '2026-06-21T12:40:00+02:00', 0.3);
  const warning = strip.locator('.turn', { hasText: /Turn back by \d\d:\d\d\. Going on to the end, you'd finish after dark · sunset 17:4\d/ });
  await expect(warning).toBeVisible();
  await expect(warning).toHaveAttribute('data-tone', 'warn');
  const finish = strip.getByText(/^Finish about (18|19|2\d):\d\d$/);
  await expect(finish).toBeVisible();
  await readWhole(page, [finish, warning]);
  await page.screenshot({ path: testInfo.outputPath('dark-320.png') });
});
