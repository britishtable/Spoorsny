import { test, expect, type Page } from '@playwright/test';
import { lengthOf, pointAt, routeLine, type LonLat } from './walk';

/**
 * When the hiker will finish: not said at the start, and once the walk has shown their pace, from that pace.
 * The phone's GPS is stood in for, as each fix has to come with a time of its own.
 */

test.use({ viewport: { width: 390, height: 844 }, timezoneId: 'Africa/Johannesburg' });

const ROUTE = 'table-mountain--newlands-east--skeleton-gorge';
const START = Date.parse('2026-12-22T07:00:00+02:00');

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

test("says when the hiker will finish only once it knows the walk's pace", { tag: '@core' }, async ({ context, page }, testInfo) => {
  test.setTimeout(120_000);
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
  await page.clock.setFixedTime(START);
  const line = await routeLine(page, ROUTE);

  await page.goto(`route/${ROUTE}`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Start hike' }).click();
  const sheet = page.getByRole('dialog', { name: 'Start hike' });
  await sheet.getByRole('checkbox', { name: /Hiking mode/ }).check();
  await sheet.getByRole('radio', { name: 'Back the same way' }).check();
  await sheet.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page).toHaveURL(/\?hike=/, { timeout: 30_000 });

  const strip = page.getByTestId('hike-strip');
  await fix(page, line[0], START + 10_000);
  await expect(strip).toContainText('to the turnaround');
  await expect(strip).toContainText(/Turn back by \d\d:\d\d/);
  await expect(strip).not.toContainText(/Finish about|End of the route|Back at the start/);

  // 1.2 km at 0.6 m a second: a third of an hour and more.
  let at = START + 10_000;
  for (let m = 24; m <= 1200; m += 24) await fix(page, pointAt(line, m), (at += 40_000));
  const finish = strip.getByText(/^Finish about \d\d:\d\d$/);
  await expect(finish).toBeVisible();
  const [, h, min] = /(\d\d):(\d\d)/.exec(await finish.innerText())!;
  // The gorge is steeper from here on: longer than all of it at that speed, but nowhere near dark.
  const hours = Number(h) + Number(min) / 60 - 7;
  const atThatSpeed = (2 * lengthOf(line)) / 0.6 / 3600;
  expect(hours).toBeGreaterThan(atThatSpeed);
  expect(hours).toBeLessThan(atThatSpeed * 1.8);

  // Both times are read whole on the smallest phone with large text.
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addStyleTag({ content: 'html { font-size: 130%; }' });
  for (const text of [finish, strip.getByText(/^Turn back by/)]) {
    await expect.poll(() => text.evaluate((el) => {
      const box = el.closest('[data-testid="hike-strip"]')!.getBoundingClientRect();
      return Math.round(el.getBoundingClientRect().bottom - box.bottom) <= 0 && el.scrollWidth <= el.clientWidth;
    })).toBe(true);
  }
  await page.screenshot({ path: testInfo.outputPath('finish-320.png') });
});
