import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { phoneFont } from '../e2e/helpers';
import { lengthOf, pointAt, routeLine, type LonLat } from '../e2e/walk';
import { signedIn } from '../e2e/friends-fixtures';
import { fakePhone } from './fake-phone';

/** What a hike says while it is walked, started with Hiking mode ticked or not, in the app, which records it. */
test.describe.configure({ timeout: 90_000 });
test.use({ hasTouch: true });

const ROUTE = 'table-mountain--newlands-east--skeleton-gorge';

test.beforeEach(async ({ context, page }) => {
  await fakePhone(page);
  await phoneFont(page);
  await context.grantPermissions(['geolocation']);
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'cape-town'));
});

const box = async (l: Locator) => (await l.boundingBox())!;
const shot = (page: Page, info: TestInfo, name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });
const mapReady = (page: Page) => expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 45_000 });

/** The recorder hears a fix there, `min` minutes from now. */
const recorded = (page: Page, p: LonLat, min: number, alt?: number) =>
  page.evaluate(([lon, lat, m, a]) => window.fakeRecorder.fix(lat!, lon!, Date.now() + m! * 60_000, a ?? undefined), [p[0], p[1], min, alt ?? null]);

async function start(page: Page, hikingMode: boolean, record = true): Promise<LonLat[]> {
  const line = await routeLine(page, ROUTE);
  await mapReady(page);
  await page.context().setGeolocation({ longitude: line[0][0], latitude: line[0][1], accuracy: 8 });
  await page.goto(`route/${ROUTE}`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Start hike' }).click();
  const sheet = page.getByRole('dialog', { name: 'Start hike' });
  if (hikingMode) await sheet.getByRole('checkbox', { name: /Hiking mode/ }).check();
  if (!record) await sheet.getByRole('checkbox', { name: "Don't record" }).check();
  await sheet.getByRole('button', { name: 'Start', exact: true }).click();
  if (!record) return line;
  // Starting the hike starts the recorder: what it has walked is read from there.
  await expect.poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem('fake-recorder') ?? '{}') as { recording?: boolean }).recording), { timeout: 20_000 }).toBe(true);
  return line;
}

for (const { width, height, larger } of [
  { width: 360, height: 740, larger: false },
  { width: 320, height: 568, larger: true }
]) {
  test(`without Hiking mode, at ${width} px${larger ? ' with larger text' : ''}, a hike says how far, how high and how long`, { tag: '@core' }, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    if (larger) await page.addInitScript(() => localStorage.setItem('ks-larger-text', '1'));
    const line = await start(page, false);
    const banner = page.getByTestId('banners');
    await expect(banner.getByRole('button', { name: 'End hike' })).toBeVisible();
    // From the first step to the last recorded: nothing is taken off the ends.
    let min = 0;
    for (let m = 0; m <= 1200; m += 40) await recorded(page, pointAt(line, m), (min += 1));
    const km = (m: number) => `${(m / 1000).toFixed(1)} km`;
    const distance = banner.getByText(/^\d\.\d km of \d+\.\d km$/);
    await expect(distance).toBeVisible();
    const [walked, whole] = (await distance.innerText()).split(' of ').map(parseFloat);
    expect(walked).toBeGreaterThanOrEqual(1.1);
    expect(walked).toBeLessThanOrEqual(1.2);
    // Up and back the same way.
    expect(Math.abs(whole - parseFloat(km(2 * lengthOf(line))))).toBeLessThanOrEqual(0.11);
    await expect(banner.getByText(/^Elevation \d+ m$/)).toBeVisible();
    await expect(banner.getByText(/^\d+ min$/)).toBeVisible();
    for (const name of ['End hike', 'Emergency']) {
      const b = await box(banner.getByRole('button', { name }));
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(width);
      expect(b.height).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

    await shot(page, info, `plain-${width}`);

    await page.getByRole('link', { name: 'Map', exact: true }).click();
    await mapReady(page);
    await expect(banner.getByText(/^Elevation \d+ m$/)).toBeVisible({ timeout: 15_000 });
    // On the map how far and how long are said once at least: by the banner, or by the record button alone where there is no room for both.
    const button = page.getByRole('button', { name: /^Pause recording/ });
    if (larger) await expect(distance).toBeHidden();
    else await expect(distance).toBeVisible();
    await expect(button).toContainText('1.2 km');
    if (!larger) expect((await button.innerText()).split(' · ')[1].trim()).toBe((await banner.getByText(/^\d+ min$/).innerText()).trim());
    expect(await button.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [r.top + 3, r.top + r.height / 2].every((y) => el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
    })).toBe(true);
    await shot(page, info, `plain-map-${width}`);

    // Well off the line the phone's own height is said, one wild reading of it left out.
    const off = (m: number): LonLat => [line[0][0] + 0.02, line[0][1] + m / 111_320];
    for (const [i, alt] of [628, 630, 2900, 631, 629].entries()) await recorded(page, off(i * 40), (min += 1), alt);
    await expect(banner.getByText(/^Elevation 600 m$/)).toBeVisible();
  });
}

test("with Don't record, a hike says how long everywhere, and how high only where the phone is asked where it is", { tag: '@core' }, async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await start(page, false, false);
  const figures = page.getByRole('group', { name: 'This hike so far' });
  await expect(figures.getByText(/^Elevation \d+ m$/)).toBeVisible();
  await page.getByRole('link', { name: 'Map', exact: true }).click();
  await mapReady(page);
  await expect(figures.getByText(/^\d+ min$/)).toBeVisible();
  await expect(figures.getByText(/^Elevation/)).toHaveCount(0);
  await expect(figures.getByText(/km| m /)).toHaveCount(0);
  await page.reload();
  await mapReady(page);
  await expect(figures.getByText(/^\d+ min$/)).toBeVisible();
  await expect(figures.getByText(/^Elevation/)).toHaveCount(0);
});

test('paused, and then after a restart, a hike in Hiking mode keeps to what is known', { tag: '@core' }, async ({ page }) => {
  await page.clock.install();
  await page.setViewportSize({ width: 360, height: 740 });
  const line = await routeLine(page, ROUTE);
  await mapReady(page);
  await page.context().setGeolocation({ longitude: line[0][0], latitude: line[0][1], accuracy: 8 });
  await page.goto(`route/${ROUTE}`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Start hike' }).click();
  const sheet = page.getByRole('dialog', { name: 'Start hike' });
  await sheet.getByRole('checkbox', { name: /Hiking mode/ }).check();
  await sheet.getByRole('radio', { name: 'End somewhere else' }).check();
  await sheet.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByTestId('hike-strip')).toBeVisible({ timeout: 30_000 });
  for (let i = 0; i <= 5; i++) await recorded(page, pointAt(line, i * 40), i);
  await page.getByRole('button', { name: /^Pause recording/ }).click();
  await expect(page.getByTestId('hike-strip').getByText('Recording paused')).toBeVisible();
  // Opened again on another page: the way chosen at Start, once along the line, not there and back.
  await page.goto('settings');
  const figures = page.getByRole('group', { name: 'This hike so far' });
  await expect(figures.getByText(new RegExp(`of ${(lengthOf(line) / 1000).toFixed(1)} km$`))).toBeVisible();
  // Walked on, paused: the last height recorded is not theirs any more, and the time goes on.
  await page.clock.fastForward('00:10:00');
  await expect(figures.getByText(/^Elevation/)).toHaveCount(0);
  await expect(figures.getByText(/^1\d min$/)).toBeVisible();
});

test('in Hiking mode the strip says how high and how long too', { tag: '@core' }, async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const line = await start(page, true);
  await page.context().setGeolocation({ longitude: line[0][0], latitude: line[0][1] + 0.0001, accuracy: 8 });
  const strip = page.getByTestId('hike-strip');
  await expect(strip.getByText(/^Elevation \d+ m$/)).toBeVisible({ timeout: 30_000 });
  await expect(strip.getByText(/^\d+ min$/)).toBeVisible();
  await mapReady(page);
  await shot(page, info, 'hiking-360');
});

for (const [width, height] of [[320, 568], [320, 640], [360, 740]]) {
  test(`on a hike at ${width} x ${height} with larger text, Friends, Layers, the live figures and the record button are all clear of each other`, async ({ page }, info) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => localStorage.setItem('ks-larger-text', '1'));
    const ask = (n: number) => ({ id: `req-${n}`, person: { id: `00000000-0000-4000-8000-0000000001${n}`, displayName: `Friend ${n}`, initials: 'F', mutualFriends: 0, relation: 'REQUEST_RECEIVED' }, sentAt: '2026-12-24T10:00:00Z' });
    await signedIn(page, ({ path }) => path === '/api/v1/friends' ? { json: { friends: [], incoming: Array.from({ length: 12 }, (_, i) => ask(i + 10)), outgoing: [] } } : undefined);
    const line = await start(page, false);
    for (let m = 0, min = 0; m <= 1200; m += 40) await recorded(page, pointAt(line, m), (min += 1));
    await page.getByRole('link', { name: 'Map', exact: true }).click();
    await mapReady(page);
    const banner = page.getByTestId('banners');
    await expect(banner.getByText(/^Elevation \d+ m$/)).toBeVisible();
    const friends = page.getByRole('link', { name: /^Friends, \d+ new$/ });
    await expect(friends).toBeVisible();
    const layers = page.getByRole('button', { name: 'Layers' });
    const all = [friends, layers, banner.locator('.banner'), page.getByRole('button', { name: /^Region:/ }), page.getByRole('button', { name: 'Search' }),
      page.getByRole('button', { name: /^Pause recording/ }), page.getByRole('button', { name: 'Mark this spot' })];
    const clear = async () => {
      const there: { is: string; b: { x: number; y: number; width: number; height: number } }[] = [];
      for (const l of all) if (await l.count()) there.push({ is: String(l), b: await box(l) });
      for (const [i, { is, b }] of there.entries()) {
        expect(b.x, is).toBeGreaterThanOrEqual(0);
        expect(b.x + b.width, is).toBeLessThanOrEqual(width);
        for (const { is: other, b: o } of there.slice(i + 1)) {
          expect(b.x + b.width <= o.x || o.x + o.width <= b.x || b.y + b.height <= o.y || o.y + o.height <= b.y, `${is} and ${other}`).toBe(true);
        }
      }
    };
    await expect(layers).toBeVisible();
    await expect(clear).toPass({ timeout: 10_000 });
    await shot(page, info, `friends-on-hike-${width}x${height}-larger`);
    // Layers is in reach wherever it had to go, and its list is whole on the screen.
    await layers.click();
    const list = page.locator('.layers .sheet');
    await expect(list).toBeVisible();
    const l = await box(list);
    expect(l.x).toBeGreaterThanOrEqual(0);
    expect(l.x + l.width).toBeLessThanOrEqual(width);
    expect(l.y + l.height).toBeLessThanOrEqual(height);
    await shot(page, info, `friends-on-hike-${width}x${height}-larger-layers-open`);
  });
}
