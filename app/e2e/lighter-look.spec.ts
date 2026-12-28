import { test, expect, type Locator } from '@playwright/test';

/** Lists are part of the page: rows with a line between them and no box. A question keeps its outline. */

test.use({ viewport: { width: 320, height: 640 } });

const GPX = `<gpx version="1.1"><trk><name>Test walk</name><trkseg>
  <trkpt lat="-33.9540" lon="18.4100"><ele>380</ele></trkpt><trkpt lat="-33.9600" lon="18.4020"><ele>900</ele></trkpt>
</trkseg></trk></gpx>`;

const drawn = (at: Locator) => at.evaluate((el) => {
  const s = getComputedStyle(el);
  return { background: s.backgroundColor, radius: s.borderRadius, top: s.borderTopStyle === 'none' ? '0px' : s.borderTopWidth };
});

test('a list in Settings sits on the page, its rows parted by a line', { tag: '@core' }, async ({ page }) => {
  await page.goto('settings');
  const list = page.locator('.ks-group').first();
  await expect(list).toBeVisible();
  expect(await drawn(list)).toMatchObject({ background: 'rgba(0, 0, 0, 0)', radius: '0px' });
  expect((await drawn(list.locator('> *').nth(0))).top).toBe('0px');
  expect((await drawn(list.locator('> *').nth(1))).top).toBe('1px');
  // Nothing runs off the side of a small phone, at the larger text either.
  await page.getByRole('switch', { name: 'Larger text' }).check();
  await expect.poll(() => page.evaluate(() => document.documentElement.style.getPropertyValue('--ks-text-scale'))).toBe('1.25');
  expect(await page.locator('main').evaluate((m) => m.scrollWidth - m.clientWidth)).toBeLessThanOrEqual(0);
});

test('the question before a track is deleted keeps an outline', { tag: '@core' }, async ({ page }) => {
  await page.goto('tracks');
  await expect(page.getByText('No tracks yet. Record a hike or import a GPX file.')).toBeVisible();
  await page.getByLabel('Import GPX file').setInputFiles({ name: 'walk.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(GPX) });
  await page.getByRole('button', { name: 'Add as a hike' }).click();
  await page.getByRole('button', { name: 'Save hike' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  const question = page.getByRole('alertdialog', { name: /Delete the track\?/ });
  await expect(question).toBeVisible();
  expect(await drawn(question)).toMatchObject({ top: '1px', radius: '16px' });
});
