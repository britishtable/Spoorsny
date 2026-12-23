import { test, expect, type Page } from '@playwright/test';

/** South African time is UTC+2 all year. */
const SAST_MS = 2 * 3600_000;

/** What /api/v1/forecast answers: a south-easter all day, today and tomorrow, fetched 2 hours ago. */
function forecast() {
  const now = Date.now();
  const days = [0, 1].map((d) => new Date(now + SAST_MS + d * 86_400_000).toISOString().slice(0, 10));
  return {
    fetchedAt: new Date(now - 2 * 3600_000).toISOString(),
    expires: new Date(now + 3600_000).toISOString(),
    lat: -33.99,
    lon: 18.4,
    altitudeM: 750,
    hours: days.flatMap((date) =>
      Array.from({ length: 13 }, (_, i) => ({
        time: new Date(Date.parse(`${date}T06:00:00+02:00`) + i * 3600_000).toISOString(),
        stepH: 1,
        tempC: 18,
        windKmh: 45,
        windFromDeg: 135
      }))
    ),
    days: days.map((date) => ({ date, minC: 14, maxC: 22, rainMm: 0, maxWindKmh: 45 })),
    credit: 'Weather data: MET Norway',
    licence: 'https://creativecommons.org/licenses/by/4.0/'
  };
}

const LINE = 'Today: Strong south-easter, 45 km/h at the top.';

async function expectSavedLine(page: Page) {
  const conditions = page.locator('.before .conditions');
  await expect(conditions.locator('p.line')).toContainText(LINE);
  await expect(conditions.locator('p.line .age')).toHaveText(/^from .+ ago$/);
  await expect(conditions.getByRole('link', { name: /MET Norway/ })).toBeVisible();
  await expect(conditions.locator('p.credit')).toContainText('Weather data: MET Norway');
}

test('Before you go, online and offline', async ({ page, context }) => {
  await page.route('**/api/v1/forecast**', (route) =>
    route.fulfill({ json: forecast(), headers: { 'access-control-allow-origin': '*' } })
  );
  await page.goto('route/table-mountain--newlands-east--skeleton-gorge');

  const before = page.getByRole('region', { name: 'Before you go' });
  await expectSavedLine(page);

  const gate = before.locator('details', { has: page.locator('summary', { hasText: 'Kirstenbosch Gate 1' }) });
  await gate.locator('summary').first().click();
  const labels = gate.locator('ul.chips li .label');
  await expect(labels.filter({ hasText: 'Fee' })).toBeVisible();
  await expect(labels.filter({ hasText: 'Hours' })).toBeVisible();

  // Start hike's ready lines, at the top of the start sheet. On the web: the map and, where the
  // browser can say, the location.
  const ready = page.getByRole('dialog', { name: 'Start hike' }).getByRole('list', { name: 'Ready for no signal' });
  await expect(ready).toHaveCount(0);
  await page.getByRole('button', { name: 'Start hike' }).click();
  await expect(ready.locator('li .text').first()).toHaveText('Map needs a connection on the website');
  await page.getByRole('button', { name: 'Cancel' }).click();

  // No signal. The website has no service worker, so its own files are handed to the page from
  // here, as the app has them on the phone; everything else is cut off, the forecast with it.
  await page.unroute('**/api/v1/forecast**');
  let asked = 0;
  await page.route('**/api/v1/forecast**', (route) => {
    asked++;
    return route.abort('internetdisconnected');
  });
  const origin = new URL(page.url()).origin;
  await context.route(`${origin}/**`, async (route) => route.fulfill({ response: await route.fetch() }));
  await context.setOffline(true);
  await page.reload();

  await expectSavedLine(page);
  // It did try for a newer one, and kept what it had.
  await expect.poll(() => asked).toBeGreaterThan(0);
  await expectSavedLine(page);
  await page.getByRole('button', { name: 'Start hike' }).click();
  await expect(ready.locator('li .text').first()).toHaveText('Map needs a connection on the website');
});
