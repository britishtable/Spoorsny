import { test, expect, type BrowserContext, type Locator, type Page, type TestInfo } from '@playwright/test';
import { phoneFont } from './helpers';
import { at, pointAt, routeLine, walkTo } from './walk';

/**
 * What a hiker meets on the hike's own screen: how it starts, how high they are, and the whole map with
 * its Layers while the hike goes on.
 */

const ROUTE = 'table-mountain--newlands-east--skeleton-gorge';

test.beforeEach(async ({ context, page }) => {
  await context.grantPermissions(['geolocation']);
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'cape-town'));
});

const box = async (l: Locator) => (await l.boundingBox())!;
type Box = { x: number; y: number; width: number; height: number };
const apart = (a: Box, b: Box) =>
  a.x + a.width <= b.x + 0.5 || b.x + b.width <= a.x + 0.5 || a.y + a.height <= b.y + 0.5 || b.y + b.height <= a.y + 0.5;
/** A tap in the middle of it lands on it, or on the label or words that are its own. */
const reached = (l: Locator) => l.evaluate((el) => {
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return !!hit && (el.contains(hit) || hit.contains(el));
});
const shot = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });

async function openStart(page: Page) {
  await page.goto(`route/${ROUTE}`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Start hike' }).click();
  return page.getByRole('dialog', { name: 'Start hike' });
}

/** Skeleton Gorge under way, 200 m up. */
async function onTheHike(context: BrowserContext, page: Page) {
  const line = await routeLine(page, ROUTE);
  await context.setGeolocation(at(line[0]));
  const sheet = await openStart(page);
  await sheet.getByRole('checkbox', { name: /Hiking mode/ }).check();
  await sheet.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page).toHaveURL(/\?hike=/, { timeout: 30_000 });
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 45_000 });
  await walkTo(context, page, line, 0);
  await walkTo(context, page, line, 200);
  return line;
}

for (const { width, height, larger } of [
  { width: 320, height: 568, larger: true },
  { width: 412, height: 915, larger: false }
]) {
  test(`Start hike at ${width} px${larger ? ' with larger text' : ''} leaves Hiking mode off, and says what it adds`, { tag: '@core' }, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    if (larger) await page.addInitScript(() => localStorage.setItem('ks-larger-text', '1'));
    await phoneFont(page);
    const sheet = await openStart(page);
    await shot(page, info, `start-${width}`);
    const mode = sheet.getByRole('checkbox', { name: /Hiking mode/ });
    expect(await mode.isChecked()).toBe(false);
    await expect(sheet).toContainText("Shows only this hike on the map, what's ahead and when to turn back, and warns you if you leave the route.");
    expect(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await mode.check();
    await shot(page, info, `start-${width}-ticked`);
    // What does not fit scrolls: nothing it asks is squeezed over the next.
    expect(await sheet.locator('.asks').evaluate((el) => [...el.children].filter((c) => c.scrollHeight > c.clientHeight + 1).map((c) => c.textContent))).toEqual([]);
    // Start is on the screen without scrolling, however much the sheet asks.
    const start = sheet.getByRole('button', { name: 'Start', exact: true });
    const s = await box(start);
    expect(s.y + s.height).toBeLessThanOrEqual(height);
    expect(await reached(start)).toBe(true);
  });
}

test('a hike started without Hiking mode says how high the hiker is and how long it has been, on the website too', { tag: '@core' }, async ({ context, page }, info) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await phoneFont(page);
  const line = await routeLine(page, ROUTE);
  await context.setGeolocation(at(pointAt(line, 200)));
  const sheet = await openStart(page);
  await sheet.getByRole('button', { name: 'Start', exact: true }).click();
  const banner = page.getByTestId('banners');
  await expect(banner.getByRole('button', { name: 'End hike' })).toBeVisible();
  await shot(page, info, 'plain-360');
  await expect(banner.getByText(/^Elevation \d+ m$/)).toBeVisible();
  await expect(banner.getByText('0 min')).toBeVisible();
  // Nothing records a hike on the website, so it claims no distance.
  await expect(banner.getByText(/ of \d/)).toHaveCount(0);
});

for (const { width, height, larger } of [
  { width: 360, height: 640, larger: false },
  { width: 360, height: 640, larger: true },
  { width: 320, height: 568, larger: true }
]) {
  test(`the strip at ${width} px${larger ? ' with larger text' : ''} says how high the hiker is`, { tag: larger ? [] : '@core' }, async ({ context, page }, info) => {
    await page.setViewportSize({ width, height });
    if (larger) await page.addInitScript(() => localStorage.setItem('ks-larger-text', '1'));
    await phoneFont(page);
    const line = await onTheHike(context, page);
    const strip = page.getByTestId('hike-strip');
    await shot(page, info, `strip-${width}${larger ? '-larger' : ''}`);
    // The line's own heights on either side of 200 m along it.
    const near = await page.evaluate(async (id) => {
      const lines = await (await fetch('data/route-lines.geojson')).json();
      const c = lines.features.find((f: { properties: { routeId: string; role: string } }) => f.properties.routeId === id && f.properties.role === 'main').geometry.coordinates as number[][];
      let m = 0;
      const out: number[] = [];
      for (let i = 1; i < c.length; i++) {
        m += Math.hypot((c[i][0] - c[i - 1][0]) * 92_300, (c[i][1] - c[i - 1][1]) * 111_320);
        if (m > 120 && m < 280) out.push(c[i][2]);
      }
      return [Math.min(...out), Math.max(...out)];
    }, ROUTE);
    const said = strip.getByText(/^Elevation \d+ m$/);
    await expect(said).toBeVisible();
    const height_ = Number(/\d+/.exec(await said.innerText())![0]);
    expect(height_).toBeGreaterThanOrEqual(near[0] - 6);
    expect(height_).toBeLessThanOrEqual(near[1] + 6);
    // Whole, and clear of the map's button and the bar.
    const [s, e] = [await box(strip), await box(said)];
    expect(e.y + e.height).toBeLessThanOrEqual(s.y + s.height);
    for (const other of [page.getByRole('navigation', { name: 'Hike' }), page.locator('.locate-slot > :last-child')]) {
      expect(apart(s, await box(other))).toBe(true);
    }
    // Off the line, on a phone that gives no height of its own: nothing, not the line's height.
    const on = pointAt(line, 200);
    await context.setGeolocation(at([on[0] + 400 / 92_300, on[1] + 400 / 111_320]));
    await expect(strip.getByRole('status')).toContainText('Off route by');
    await expect(said).toHaveCount(0);
  });
}

for (const { width, height, larger } of [
  { width: 412, height: 915, larger: false },
  { width: 360, height: 640, larger: false },
  { width: 320, height: 568, larger: true }
]) {
  test(`the whole map during a hike at ${width} x ${height}${larger ? ' with larger text' : ''}: every one of Layers' controls can be read and tapped`, { tag: '@core' }, async ({ context, page }, info) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height });
    if (larger) await page.addInitScript(() => localStorage.setItem('ks-larger-text', '1'));
    await phoneFont(page);
    // Late enough in the day to be told to turn back.
    await page.clock.setFixedTime(new Date('2026-12-22T18:20:00+02:00'));
    await onTheHike(context, page);
    const bar = page.getByRole('navigation', { name: 'Hike' });
    const strip = page.getByTestId('hike-strip');
    await bar.getByRole('button', { name: 'Whole map' }).click();
    const layers = page.getByRole('button', { name: 'Layers' });
    expect(await reached(layers)).toBe(true);
    await shot(page, info, `whole-map-${width}`);
    const rest = strip.getByText(/^Elevation/);
    const turn = strip.getByText(/^Turn back (before the end, )?by/);
    await expect(turn).toHaveAttribute('data-tone', 'warn');
    if (width === 320) {
      // The map's own controls have room above the bar, clear of the strip.
      const s = await box(strip);
      for (const c of await page.locator('.maplibregl-ctrl-bottom-left button').all()) if (await c.isVisible()) expect(apart(s, await box(c))).toBe(true);
    }
    await expect(rest.first()).toBeVisible();
    // The menu is over the strip. Before 3D: a slow machine draws that for longer than the whole map stays without a touch.
    await page.getByRole('button', { name: 'Menu' }).click();
    for (const row of await page.getByRole('menu').getByRole('menuitem').all()) {
      await row.scrollIntoViewIfNeeded();
      expect(await reached(row), await row.innerText()).toBe(true);
    }
    await page.getByRole('button', { name: 'Menu' }).click();
    await expect(page.getByRole('menu')).toHaveCount(0);

    await layers.click();
    const list = page.locator('.layers .sheet');
    await expect(list).toBeVisible();
    await shot(page, info, `layers-${width}`);

    await expect(async () => {
      const l = await box(list);
      expect(apart(l, await box(strip)), 'the strip').toBe(true);
      expect(apart(l, await box(bar)), 'the bar').toBe(true);
      expect(l.y).toBeGreaterThanOrEqual(0);
      expect(l.height, 'room to use it').toBeGreaterThan(150);
    }).toPass({ timeout: 5_000 });
    // How far there is to go stays in sight.
    await expect(strip.getByRole('status')).toBeVisible();
    await expect(rest.first()).toBeHidden();
    // So does a warning to turn back.
    await expect(turn).toBeVisible();
    const controls = list.locator('input, button');
    const count = await controls.count();
    expect(count).toBeGreaterThan(5);
    const missed = await controls.evaluateAll((all) => all.filter((el) => {
      el.scrollIntoView({ block: 'nearest' });
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return !hit || !(el.contains(hit) || hit.contains(el));
    }).map((el) => el.outerHTML));
    expect(missed).toEqual([]);
    const relief = list.getByRole('switch', { name: '3D terrain' });
    await relief.click();
    expect(await relief.isChecked()).toBe(true);
    await list.getByRole('button', { name: 'Done' }).click();
    await expect(list).toHaveCount(0);
    await expect(rest.first()).toBeVisible();
    // The compass, which 3D brings, is not under the bar.
    const compass = page.locator('.maplibregl-ctrl-compass');
    await expect(compass).toBeVisible();
    await shot(page, info, `whole-map-3d-${width}`);
    expect(await reached(compass)).toBe(true);
  });
}
