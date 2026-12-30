import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { drawn, keepLines } from './helpers';

/** One hike's page: its line shown on the map, followed again and exported, the hike edited, and both deleted. */

test.use({ viewport: { width: 390, height: 844 } });

const START = Date.parse('2026-12-05T05:00:00Z');
/** A recording up Table Mountain's front face, with times and heights. */
const LINE = {
  id: 'line', name: 'Saturday recording', source: 'recorded', startedAt: START, endedAt: START + 7_200_000, movingS: 6000, measuredOn: 3,
  segments: [[[18.41, -33.954, 380, START], [18.407, -33.956, 520, START + 2_400_000], [18.404, -33.958, 700, START + 4_800_000], [18.402, -33.96, 900, START + 7_200_000]]]
};
const HIKE = {
  id: 'walk', title: 'Up the front face', trackId: 'line', date: '2026-12-05', visibility: 'FRIENDS', shareConfirmed: true,
  startedAt: '2026-12-05T05:00:00.000Z', finishedAt: '2026-12-05T07:00:00.000Z'
};

/** The hike's page, on a device that has the hike and its line. */
async function open(page: Page, hike: Record<string, unknown> = {}, line: Record<string, unknown> = {}, more: Record<string, unknown>[] = []): Promise<void> {
  await page.goto('hikes');
  // Said once the page has read the device, so what it reads from has been made.
  await expect(page.getByText(/^No hikes yet\./)).toBeVisible();
  await keepLines(page, [{ ...LINE, ...line }], [{ ...HIKE, ...hike }, ...more]);
  await page.goto('hike?id=walk');
  await expect(page.getByRole('heading', { level: 1, name: 'Up the front face' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Follow again', exact: true })).toBeVisible();
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
/** The map up and drawn where the line is. */
async function lookAt(page: Page): Promise<void> {
  await mapReady(page);
  await page.evaluate(() => new Promise<void>((done) => {
    const map = (document.querySelector('[data-testid="map"]') as unknown as { __maplibreMap: import('maplibre-gl').Map }).__maplibreMap;
    map.once('idle', () => done());
    map.jumpTo({ center: [18.406, -33.957], zoom: 14 });
  }));
}
const mapReady = (page: Page) => expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });

test("a hike's page shows its line on the map, follows it again, and exports it as GPX", { tag: '@core' }, async ({ page }) => {
  await open(page, { hideEnds: true });
  await expect(page.locator('main').getByText('track', { exact: false })).toHaveCount(0);

  await expect(button(page, 'Export GPX')).toHaveAccessibleDescription(
    'The GPX file has the whole line, where it starts and ends included, and its times, even though your hike hides the ends.');
  const download = page.waitForEvent('download');
  await button(page, 'Export GPX').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('Up the front face.gpx');
  const gpx = readFileSync(await file.path(), 'utf-8');
  expect(gpx).toContain('<trkpt lat="-33.954" lon="18.41"><ele>380</ele><time>2026-12-05T05:00:00.000Z</time></trkpt>');
  expect(gpx).toContain('<trkpt lat="-33.96" lon="18.402"><ele>900</ele><time>2026-12-05T07:00:00.000Z</time></trkpt>');

  await button(page, 'Show on map').click();
  await mapReady(page);
  await expect.poll(() => drawn(page), { timeout: 15_000 }).toBeGreaterThan(0);
  await expect(page.getByRole('link', { name: 'Details' })).toHaveAttribute('href', /\/hike\?id=walk$/);

  await page.goBack();
  await button(page, 'Follow again').click();
  await mapReady(page);
  await expect(page.getByRole('status').filter({ hasText: 'Up the front face' })).toBeVisible();
  await page.getByRole('button', { name: 'Stop guiding' }).click();
  await page.goBack();
  await button(page, 'Follow again in reverse').click();
  await mapReady(page);
  await expect(page.getByRole('status').filter({ hasText: 'Up the front face' })).toBeVisible();
});

test('Edit changes the title and the words of a hike off a written route', { tag: '@core' }, async ({ page }) => {
  await open(page);
  await button(page, 'Edit').click();
  await expect(page.getByLabel('Title')).toBeFocused();
  await page.getByLabel('Title').fill('India Venster');
  await page.getByLabel('Description').fill('Hands needed twice.\nBack by the gorge.');
  await page.getByLabel('Day', { exact: true }).fill('2026-12-04');
  await button(page, 'Save hike').click();
  await expect(page.getByRole('heading', { level: 1, name: 'India Venster' })).toBeVisible();
  await expect(page.getByText('4 Dec 2026')).toBeVisible();
  await expect(button(page, 'Edit')).toBeFocused();
  // The words are read on the page, on their own lines.
  const words = page.getByText('Hands needed twice.');
  await expect(words).toBeVisible();
  expect(await words.innerText()).toBe('Hands needed twice.\nBack by the gorge.');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'India Venster' })).toBeVisible();
  expect(await words.innerText()).toBe('Hands needed twice.\nBack by the gorge.');
  await button(page, 'Edit').click();
  await expect(page.getByLabel('Description')).toHaveValue('Hands needed twice.\nBack by the gorge.');
});

test('deleting a hike says its line goes too, and both are gone from Hikes and from the map', { tag: '@core' }, async ({ page }) => {
  // The line came from a file, and would be a route to follow if it were left; and the same walk is there twice, one hidden.
  await open(page, {}, { source: 'imported', visible: true }, [{ ...HIKE, id: 'line', title: 'Made for it' }]);
  // It is on the map to begin with.
  await page.goto('./');
  await lookAt(page);
  await expect.poll(() => drawn(page), { timeout: 15_000 }).toBeGreaterThan(0);
  await page.goto('hike?id=walk');

  await button(page, 'Delete').click();
  const question = page.getByRole('alertdialog', { name: 'Delete this hike? Its line is deleted too.', exact: true });
  await expect(question.getByRole('button', { name: 'Keep' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(button(page, 'Delete')).toBeFocused();
  await button(page, 'Delete').click();
  await question.getByRole('button', { name: 'Delete', exact: true }).click();

  await expect(page).toHaveURL(/\/hikes$/);
  await expect(page.getByText(/^No hikes yet\./)).toBeVisible();
  await page.reload();
  await expect(page.getByText(/^No hikes yet\./)).toBeVisible();
  await page.goto('routes');
  await expect(page.getByText(/^No routes to follow yet\./)).toBeVisible();
  await page.goto('./');
  await lookAt(page);
  expect(await drawn(page)).toBe(0);
});

test('a hike whose line is still downloading says so and cannot be followed yet', { tag: '@core' }, async ({ page }) => {
  await open(page, {}, { segments: [], needsFile: true });
  await expect(page.getByText('Downloading…')).toBeVisible();
  for (const name of ['Show on map', 'Follow again', 'Follow again in reverse', 'Export GPX']) await expect(button(page, name)).toBeDisabled();
  await expect(button(page, 'Edit')).toBeEnabled();
});

test("a hike's buttons keep a gap between them and are tall enough to tap, on small phones and at larger text", { tag: '@core' }, async ({ page }) => {
  await open(page);
  for (const [width, scale] of [[320, '1'], [320, '1.25'], [412, '1'], [412, '1.25']] as const) {
    await page.setViewportSize({ width, height: 640 });
    await page.evaluate((s) => document.documentElement.style.setProperty('--ks-text-scale', s), scale);
    const at = `${width} px, text at ${scale}`;
    const boxes = await Promise.all(['Show on map', 'Follow again', 'Follow again in reverse', 'Edit', 'Change who sees it', 'Export GPX', 'Delete']
      .map(async (name) => ({ name, ...(await button(page, name).boundingBox())! })));
    for (const [i, a] of boxes.entries()) {
      expect(a.height, `${a.name}, ${at}`).toBeGreaterThanOrEqual(44);
      expect(a.x + a.width, `${a.name}, ${at}`).toBeLessThanOrEqual(width);
      for (const b of boxes.slice(i + 1)) {
        const apart = Math.max(b.x - a.x - a.width, a.x - b.x - b.width, b.y - a.y - a.height, a.y - b.y - b.height);
        expect(apart, `${a.name} and ${b.name}, ${at}`).toBeGreaterThanOrEqual(6);
      }
    }
  }
});
