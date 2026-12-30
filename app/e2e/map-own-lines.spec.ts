import { expect, test, type Page } from '@playwright/test';
import { drawn, keepLines, LINE_LAYERS } from './helpers';

/** The hiker's own lines on the map: quiet green for hikes, dots for routes to follow, and the one tapped stands out. */

type MapEl = HTMLElement & { __maplibreMap?: import('maplibre-gl').Map };

test.use({ viewport: { width: 390, height: 844 } });
// Each test moves the map and waits for its tiles, as tap.spec.ts allows for.
test.describe.configure({ timeout: 90_000 });

// Open ground on the Back Table with nothing tappable within 28 px at zoom 15 (tap.spec.ts): a line across it is alone under a tap there.
const GROUND = [18.405, -33.9725] as const;
const ELSEWHERE = [18.405, -33.971] as const;
const START = Date.parse('2026-12-05T05:00:00Z');

/** A line through each of these, a minute apart, with times when it is a recording. */
const line = (id: string, at: [number, number][], timed = true) => ({
  id, name: `Recording ${id}`, source: timed ? 'recorded' : 'imported', visible: true, distanceM: 5200, ascentM: 310, measuredOn: 3,
  startedAt: timed ? START : null, endedAt: timed ? START + 7_200_000 : null, movingS: timed ? 6000 : null,
  segments: [at.map(([lon, lat], i) => [lon, lat, 700 + i * 10, timed ? START + (i * 7_200_000) / (at.length - 1) : null])],
  bbox: [Math.min(...at.map((p) => p[0])), Math.min(...at.map((p) => p[1])), Math.max(...at.map((p) => p[0])), Math.max(...at.map((p) => p[1]))]
});
const across: [number, number][] = [[18.398, -33.9725], [...GROUND], [18.412, -33.9725]];
const LINES = [line('a', across), line('b', [[18.398, -33.978], [18.405, -33.979], [18.412, -33.977]])];
const PLAN = { ...line('plan', [[18.398, -33.967], [18.405, -33.966], [18.412, -33.968]], false), name: 'Over the back' };
const HIKES = [
  { id: 'walk', title: 'Up the front face', trackId: 'a', date: '2026-12-05' },
  { id: 'other', title: 'Along the dams', trackId: 'b', date: '2026-12-06' }
];

/** The map at zoom `z` round the open ground, on a device with these lines and hikes. */
async function open(page: Page, lines: Record<string, unknown>[], hikes: Record<string, unknown>[] = HIKES, z = 15): Promise<void> {
  await page.goto('hikes');
  // Said once the page has read the device, so what it reads from has been made.
  await expect(page.getByText(/^No hikes yet\./)).toBeVisible();
  await keepLines(page, lines, hikes);
  await page.goto('');
  await lookAt(page, z);
}
async function lookAt(page: Page, z = 15): Promise<void> {
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  await page.evaluate(([[lon, lat], zoom]) => {
    (document.querySelector('[data-testid="map"]') as MapEl).__maplibreMap!.jumpTo({ center: [lon, lat], zoom });
  }, [GROUND, z] as const);
  await still(page);
}
/** Until the map has nothing left to load or move. */
const still = (page: Page) => expect.poll(() => page.evaluate(() => {
  const map = (document.querySelector('[data-testid="map"]') as MapEl).__maplibreMap!;
  return !map.isMoving() && map.areTilesLoaded() && map.loaded();
}), { timeout: 30_000 }).toBe(true);

async function tap(page: Page, at: readonly [number, number]): Promise<void> {
  await still(page);
  const p = await page.evaluate(([lon, lat]) => {
    const el = document.querySelector('[data-testid="map"]') as MapEl;
    const { left, top } = el.getBoundingClientRect();
    const { x, y } = el.__maplibreMap!.project([lon, lat]);
    return { x: left + x, y: top + y };
  }, at);
  await page.mouse.click(p.x, p.y);
}

/** The ids of the lines each layer draws, and how it paints them. */
const seen = (page: Page) => page.evaluate((layers) => {
  const map = (document.querySelector('[data-testid="map"]') as MapEl).__maplibreMap!;
  return Object.fromEntries(layers.filter((id) => map.getLayer(id)).map((id) => [id, {
    lines: [...new Set(map.queryRenderedFeatures({ layers: [id] }).map((f) => String(f.properties.id)))].sort(),
    colour: map.getPaintProperty(id, 'line-color'), width: map.getPaintProperty(id, 'line-width'), dashes: map.getPaintProperty(id, 'line-dasharray')
  }]));
}, LINE_LAYERS);
const chosen = async (page: Page) => (await seen(page))['own-chosen-casing']?.lines;
const card = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });

test('two hikes switched on are thin green lines and a route to follow is dotted', { tag: '@core' }, async ({ page }) => {
  await open(page, [...LINES, PLAN, { ...line('off', across), visible: false }]);
  await expect.poll(async () => (await seen(page))['own-hikes-line']?.lines, { timeout: 15_000 }).toEqual(['a', 'b']);
  const now = await seen(page);
  expect(now['own-hikes-line']).toMatchObject({ colour: '#2f5d4e', width: 2.4 });
  expect(now['own-hikes-line'].dashes).toBeUndefined();
  expect(now['own-routes-line']).toMatchObject({ lines: ['plan'], colour: '#1b2420', dashes: [0.8, 2.4] });
  // None is picked out until it is tapped.
  expect(now['own-chosen-line'].lines).toEqual([]);
  expect(now['own-chosen-casing'].lines).toEqual([]);
});

test("tapping a hike's line thickens it and names it, and the card opens the hike", { tag: '@core' }, async ({ page }) => {
  await open(page, LINES);
  await expect.poll(() => drawn(page), { timeout: 15_000 }).toBeGreaterThan(0);
  await tap(page, GROUND);
  const its = card(page, 'Up the front face');
  await expect(its).toBeVisible();
  await expect(its).toContainText('5 Dec 2026 · 5.2 km');
  await expect(its.getByText('track', { exact: false })).toHaveCount(0);
  // It alone is thick, and the other is as quiet as it was.
  await expect.poll(async () => (await seen(page))['own-chosen-line'].lines).toEqual(['a']);
  expect((await seen(page))['own-chosen-line']).toMatchObject({ colour: '#2f5d4e', width: 4.2 });

  // The card closed, or a tap on open ground, and it is quiet again.
  await its.getByRole('button', { name: 'Back', exact: false }).click();
  await expect.poll(() => chosen(page)).toEqual([]);
  await lookAt(page);
  await tap(page, GROUND);
  await expect.poll(() => chosen(page)).toEqual(['a']);
  await tap(page, ELSEWHERE);
  await expect(its).toHaveCount(0);
  await expect.poll(() => chosen(page)).toEqual([]);

  await lookAt(page);
  await tap(page, GROUND);
  await its.getByRole('link', { name: 'Details' }).click();
  await expect(page).toHaveURL(/\/hike\?id=walk$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Up the front face' })).toBeVisible();
});

test('tapping a route to follow says what it is and leads to its page, and hiding it takes it off', { tag: '@core' }, async ({ page }) => {
  await open(page, [{ ...line('plan', across, false), name: 'Over the back' }], []);
  await expect.poll(() => drawn(page), { timeout: 15_000 }).toBeGreaterThan(0);
  await tap(page, GROUND);
  const its = card(page, 'Over the back');
  await expect(its).toContainText('Route to follow');
  await expect(its.getByRole('link', { name: 'Details' })).toHaveAttribute('href', /\/routes\?id=plan$/);
  await expect.poll(() => chosen(page)).toEqual(['plan']);
  // Still dotted: what is planned never looks walked.
  expect((await seen(page))['own-chosen-line'].lines).toEqual([]);
  await its.getByRole('button', { name: 'Hide' }).click();
  await expect(its).toHaveCount(0);
  await expect.poll(() => drawn(page)).toBe(0);
});

test('one switch in Layers takes them all off, and showing a hike from its page turns it back on', { tag: '@core' }, async ({ page }) => {
  await open(page, [...LINES, PLAN]);
  await expect.poll(() => drawn(page), { timeout: 15_000 }).toBeGreaterThan(0);
  await tap(page, GROUND);
  await expect(card(page, 'Up the front face')).toBeVisible();
  await page.getByRole('button', { name: 'Layers' }).click();
  await page.getByRole('switch', { name: 'Hikes and routes to follow' }).uncheck();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect.poll(() => drawn(page)).toBe(0);
  // What the card was about is no longer there to see.
  await expect(card(page, 'Up the front face')).toHaveCount(0);

  await page.goto('hike?id=other');
  await page.getByRole('button', { name: 'Show on map' }).click();
  await expect(card(page, 'Along the dams')).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => chosen(page), { timeout: 15_000 }).toEqual(['b']);
  await page.getByRole('button', { name: 'Layers' }).click();
  await expect(page.getByRole('switch', { name: 'Hikes and routes to follow' })).toBeChecked();
});
