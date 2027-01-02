import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { test, expect, type BrowserContext, type Locator, type Page, type TestInfo } from '@playwright/test';
import { drawn, phoneFont, stored } from '../e2e/helpers';
import { at, routeLine } from '../e2e/walk';
import { fakePhone, pauseFromNotification, walk } from './fake-phone';

/**
 * The map's record button in the Android app: on a hike it pauses and resumes the hike's recording and
 * nothing else; a recording the hiker started themselves can be saved, exported or cleared once paused.
 */
test.describe.configure({ timeout: 90_000 });
test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });

/** The build under test (playwright.native.config.ts). */
const BUILT = 'build-native-test/_app';
const ROUTE = 'table-mountain--newlands-east--skeleton-gorge';
const CHOICES = ['Save', 'Export GPX', 'Clear'];

test.beforeEach(async ({ context, page }) => {
  await fakePhone(page);
  await phoneFont(page);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: -33.9735, longitude: 18.399, accuracy: 8 });
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'cape-town'));
});

async function openMap(page: Page): Promise<void> {
  await page.goto('');
  await mapReady(page);
}
async function mapReady(page: Page): Promise<void> {
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 45_000 });
}
/** Start hike on a route's page, recording as it does unless told not to, then back on the map. */
async function startHike(page: Page, record = true): Promise<void> {
  // The way back to the map is a step back.
  await openMap(page);
  await page.goto(`route/${ROUTE}`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Start hike' }).click();
  const sheet = page.getByRole('dialog', { name: 'Start hike' });
  if (!record) await sheet.getByRole('checkbox', { name: "Don't record" }).check();
  await sheet.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByRole('button', { name: 'End hike' }).first()).toBeVisible();
  await page.getByRole('link', { name: 'Map', exact: true }).click();
  await mapReady(page);
}
async function freeWalk(page: Page): Promise<void> {
  await openMap(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Free walk in hiking mode' }).click();
  await expect(page.getByTestId('hike-strip')).toBeVisible({ timeout: 30_000 });
}
/** A route to follow, imported and followed, on the map: 3 km north from where the phone is. */
async function follow(page: Page): Promise<void> {
  const gpx = '<gpx><trk><name>Contour path</name><trkseg><trkpt lat="-33.9735" lon="18.399"><ele>300</ele></trkpt><trkpt lat="-33.9600" lon="18.399"><ele>400</ele></trkpt><trkpt lat="-33.9465" lon="18.399"><ele>350</ele></trkpt></trkseg></trk></gpx>';
  await page.goto('routes', { waitUntil: 'networkidle' });
  await page.getByLabel('Import GPX file').setInputFiles({ name: 'contour.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(gpx) });
  await expect(page.getByLabel('Route name')).toHaveValue('Contour path');
  await page.getByRole('button', { name: 'Show on map' }).click();
  await mapReady(page);
  await page.getByRole('button', { name: 'Follow', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Hiking mode' })).toBeVisible();
}
/** On a hike the figures end with the time since it began, whatever times the fixes say. */
const pause = (page: Page, figures = '') => page.getByRole('button', { name: `Pause recording (${figures}` });
const resume = (page: Page, figures = '') => page.getByRole('button', { name: `Resume recording (${figures}` });
async function noChoices(page: Page): Promise<void> {
  for (const name of CHOICES) await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
}
/** A hike in the list of Hikes, by its figures. */
const hikeRow = (page: Page, says: RegExp) => page.getByTestId('hike-row').filter({ hasText: says });
/** The hikes as they are kept on the phone. */
const journal = (page: Page) => page.evaluate(() => new Promise<{ id: string; startedAt: string | null; finishedAt: string | null; line: { fileId: string } | null; visibility: string }[]>((done, fail) => {
  const open = indexedDB.open('kaapspoor');
  open.onerror = () => fail(open.error);
  open.onsuccess = () => {
    const all = open.result.transaction('walks').objectStore('walks').getAll();
    all.onsuccess = () => { open.result.close(); done(all.result); };
    all.onerror = () => fail(all.error);
  };
}));
/** Whether the middle of it, and its top edge, are its own to see and to tap. */
const uncovered = (what: Locator) => what.evaluate((el) => {
  const r = el.getBoundingClientRect();
  return [r.top + 3, r.top + r.height / 2].every((y) => el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
});
async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

test('on a hike the button pauses and resumes, and End hike saves the line without the pause', { tag: '@core' }, async ({ page }, testInfo) => {
  await startHike(page);
  await walk(page, 0, 0);
  await walk(page, 100, 2);
  await expect(pause(page, '100 m · ')).toBeVisible();
  await expect(page.getByText('Recording paused')).toHaveCount(0);
  await noChoices(page);
  await shot(page, testInfo, 'hike-recording');

  await pause(page).click();
  await expect(resume(page, '100 m · ')).toContainText('Paused');
  await expect(page.getByTestId('banners').getByText('Recording paused')).toBeVisible();
  await noChoices(page);
  await shot(page, testInfo, 'hike-paused');

  // Walked on for a kilometre with it paused, then recorded again.
  await walk(page, 500, 10);
  await resume(page).click();
  await expect(pause(page, '100 m · ')).toBeVisible();
  await walk(page, 1100, 20);
  await walk(page, 1200, 22);
  await expect(pause(page, '200 m · ')).toBeVisible();
  await expect(page.getByText('Recording paused')).toHaveCount(0);

  // Ended while paused, it is saved as it stands.
  await pause(page).click();
  await expect(resume(page)).toBeVisible();
  await page.getByTestId('banners').getByRole('button', { name: 'End hike' }).click();
  const sheet = page.getByRole('dialog', { name: 'End this hike?' });
  await shot(page, testInfo, 'end-hike-sheet');
  await sheet.getByRole('button', { name: 'Save hike' }).click();
  await expect(page).toHaveURL(/\/hike\?id=/);
  await page.goto('hikes', { waitUntil: 'networkidle' });
  // Its row says the hike's own time, 22 minutes from start to end, with the pause in it.
  const said = hikeRow(page, /200 m( · \d+ m)? · 22 min/);
  await expect(said).toBeVisible();
  await page.setViewportSize({ width: 320, height: 640 });
  await shot(page, testInfo, 'hikes-paused-320');
  await openMap(page);
  await expect(page.getByRole('button', { name: 'Record a hike' })).toBeVisible();
  await noChoices(page);
});

test('in hiking mode the button is over the bar, the strip says paused, and a pause from the notification is the same', { tag: '@core' }, async ({ page }) => {
  await freeWalk(page);
  const strip = page.getByTestId('hike-strip');
  await walk(page, 0, 0);
  await walk(page, 100, 2);
  await expect(pause(page, '100 m · ')).toBeVisible();
  await expect(strip.getByText('Recording paused')).toHaveCount(0);
  await pauseFromNotification(page);
  await expect(resume(page, '100 m · ')).toContainText('Paused');
  await expect(strip.getByText('Recording paused')).toBeVisible();
  await noChoices(page);

  // The app closed and opened again on the same walk: paused still.
  await page.reload();
  await mapReady(page);
  await expect(strip.getByText('Recording paused')).toBeVisible({ timeout: 30_000 });
  await noChoices(page);
  await resume(page, '100 m · ').click();
  await expect(pause(page)).toBeVisible();
  await expect(strip.getByText('Recording paused')).toHaveCount(0);

  await page.getByRole('navigation', { name: 'Hike' }).getByRole('button', { name: 'End hike' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard this hike' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard hike' }).click();
  await expect(page.getByRole('button', { name: 'Record a hike' })).toBeVisible();
});

test('with pocket alerts on, a pause says that they are paused too', { tag: '@core' }, async ({ page }, testInfo) => {
  await page.addInitScript(() => localStorage.setItem('ks-pocket-alerts', '1'));
  await openMap(page);
  await page.goto(`route/${ROUTE}`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Start hike' }).click();
  const sheet = page.getByRole('dialog', { name: 'Start hike' });
  await sheet.getByRole('checkbox', { name: /Hiking mode/ }).check();
  await sheet.getByRole('button', { name: 'Start', exact: true }).click();
  const strip = page.getByTestId('hike-strip');
  await expect(strip).toBeVisible({ timeout: 30_000 });
  await mapReady(page);
  await walk(page, 0, 0);
  await walk(page, 12_300, 190);
  await pause(page, '12.3 km · ').click();
  await expect(strip.getByText('Recording and pocket alerts paused')).toBeVisible();
  for (const size of ['usual', 'larger']) {
    await page.evaluate((on) => localStorage.setItem('ks-larger-text', on), size === 'larger' ? '1' : '0');
    await page.reload();
    await mapReady(page);
    for (const width of [360, 320]) {
      await page.setViewportSize({ width, height: width === 320 ? 640 : 740 });
      await expect(strip.getByText('Recording and pocket alerts paused')).toBeVisible();
      await fits(strip, width);
      await fits(resume(page), width);
      await shot(page, testInfo, `strip-paused-${width}-${size}`);
    }
  }
  await page.goto('settings', { waitUntil: 'networkidle' });
  await expect(page.getByRole('link', { name: 'Back to your hike Recording and pocket alerts paused' })).toBeVisible();
  await shot(page, testInfo, 'banner-paused-alerts-320');
});

test("the hiker's own recording is paused in a tap, then resumed, saved, exported or cleared", { tag: '@core' }, async ({ page }, testInfo) => {
  await openMap(page);
  await page.getByRole('button', { name: 'Record a hike' }).click();
  await expect(pause(page)).toBeVisible();
  await walk(page, 0, 0);
  await walk(page, 100, 2);
  await pause(page, '100 m · 2 min').click();
  await expect(resume(page, '100 m · 2 min')).toContainText(/Paused\s*100 m · 2 min/);
  for (const name of CHOICES) await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  await shot(page, testInfo, 'own-paused');
  await resume(page).click();
  await noChoices(page);
  await pause(page).click();
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await page.getByRole('button', { name: 'Tap again to clear' }).click();
  await expect(page.getByRole('button', { name: 'Record a hike' })).toBeVisible();
});

test('a recording saved without the hike form is one hike in Hikes, seen only by you, and is not in Routes to follow', { tag: '@core' }, async ({ page }) => {
  await openMap(page);
  await page.getByRole('button', { name: 'Record a hike' }).click();
  await expect(pause(page)).toBeVisible();
  await walk(page, 0, -60);
  await walk(page, 1000, -45);
  await pause(page, '1.0 km · 15 min').click();
  await expect(resume(page)).toBeVisible();
  // Another hike is about to start: this one is saved with a tap, and nothing is asked about it.
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Free walk in hiking mode' }).click();
  await page.getByRole('dialog', { name: 'You have an unsaved recording' }).getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('hike-strip')).toBeVisible({ timeout: 30_000 });
  await page.getByRole('navigation', { name: 'Hike' }).getByRole('button', { name: 'End hike' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard this hike' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard hike' }).click();
  await expect(page.getByRole('button', { name: 'Record a hike' })).toBeVisible();

  await page.goto('hikes', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('hike-row')).toHaveCount(1);
  await expect(hikeRow(page, /1\.0 km/)).toContainText('Only you');
  await expect(hikeRow(page, /1\.0 km/)).toContainText(/Hike \d+ \w+ \d{4}/);
  await page.goto('routes', { waitUntil: 'networkidle' });
  await expect(page.getByText(/^No routes to follow yet\./)).toBeVisible();
});

test("the hiker's own recording, saved from the map, opens as the hike it now is", { tag: '@core' }, async ({ page }) => {
  await openMap(page);
  await page.getByRole('button', { name: 'Record a hike' }).click();
  await expect(pause(page)).toBeVisible();
  await walk(page, 0, -60);
  await walk(page, 1000, -45);
  await pause(page, '1.0 km · 15 min').click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByLabel('Hike name').fill('Morning loop');
  await page.getByRole('button', { name: 'Save hike' }).click();
  await expect(page).toHaveURL(/\/hike\?id=/);
  await expect(page.getByRole('heading', { name: 'Morning loop', level: 1 })).toBeVisible();
  await expect(page.locator('main').getByText('track', { exact: false })).toHaveCount(0);
});

test('a recording saved is one hike, with its line, and nothing in Routes to follow', { tag: '@core' }, async ({ page }) => {
  await openMap(page);
  await page.getByRole('button', { name: 'Record a hike' }).click();
  await expect(pause(page)).toBeVisible();
  await walk(page, 0, -60);
  await walk(page, 1000, -45);
  await pause(page, '1.0 km · 15 min').click();
  const recorded = await page.evaluate(() => new Promise<number>((done, fail) => {
    const open = indexedDB.open('kaapspoor-track');
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const all = open.result.transaction('points').objectStore('points').count();
      all.onsuccess = () => { open.result.close(); done(all.result); };
    };
  }));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByLabel('Hike name').fill('Morning loop');
  await page.getByRole('button', { name: 'Save hike' }).click();
  await expect(page.getByRole('heading', { name: 'Morning loop', level: 1 })).toBeVisible();
  // Its line is on the map as a walk done.
  await page.getByRole('button', { name: 'Show on map' }).click();
  await mapReady(page);
  await expect.poll(() => drawn(page, ['own-hikes-line', 'own-chosen-line']), { timeout: 30_000 }).toBeGreaterThan(0);
  expect(await drawn(page, ['own-routes-line'])).toBe(0);

  await page.goto('routes', { waitUntil: 'networkidle' });
  await expect(page.getByText(/^No routes to follow yet\./)).toBeVisible();
  await page.goto('hikes', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('hike-row')).toHaveText([/Morning loop.*1\.0 km/s]);
  await expect(page.getByTestId('hike-row').locator('svg.shape:not(.none) path')).toHaveAttribute('d', /^M/);
  // One record on the phone, and every point of the recording under the line it has.
  const hikes = await stored<{ line: { fileId: string; source: string } }>(page, 'walks');
  expect(hikes.map((h) => h.line.source)).toEqual(['recorded']);
  expect(recorded).toBeGreaterThan(1);
  const points = await stored<{ id: string; segments: unknown[][] }>(page, 'points');
  expect(points.map((p) => [p.id, p.segments.flat().length])).toEqual([[hikes[0].line.fileId, recorded]]);
  expect(await stored(page, 'ownRoutes')).toEqual([]);
});

const NOT_STARTED = "Recording couldn't start. Try again.";
/** Until `full` is turned off again, the phone cannot write down whether it is recording. */
const fullPhone = (page: Page, full = true) => page.evaluate((on) => {
  const w = window as Window & { full?: boolean };
  if (w.full === undefined) {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
      if (w.full && args[1] === 'recording') throw new DOMException('full', 'QuotaExceededError');
      return put.apply(this, args);
    };
  }
  w.full = on;
}, full);

test('a recording that cannot start says so, also from the check before it', { tag: '@core' }, async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // The phone is saving power, which is asked about first.
  await page.addInitScript(() => {
    const cap = (window as unknown as { Capacitor: { nativePromise: (p: string, m: string, o: object) => Promise<unknown> } }).Capacitor;
    const call = cap.nativePromise;
    cap.nativePromise = async (p, m, o) => (m === 'health' ? { notifications: true, batteryUnrestricted: true, powerSave: true, location: 'granted' } : call(p, m, o));
  });
  await openMap(page);
  await fullPhone(page);
  await page.getByRole('button', { name: 'Record a hike' }).click();
  await page.getByRole('dialog', { name: 'Before you record' }).getByRole('button', { name: 'Record anyway' }).click();
  await expect(page.getByText("Recording couldn't start. Try again.")).toBeVisible();
  await shot(page, testInfo, 'could-not-start');
  await expect(page.getByRole('button', { name: 'Record a hike' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('an old failure to record is not said again once a hike has recorded', { tag: '@core' }, async ({ page }) => {
  await openMap(page);
  await fullPhone(page);
  await page.getByRole('button', { name: 'Record a hike' }).click();
  await expect(page.getByText(NOT_STARTED)).toBeVisible();
  await fullPhone(page, false);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Free walk in hiking mode' }).click();
  await expect(page.getByTestId('hike-strip')).toBeVisible({ timeout: 30_000 });
  await walk(page, 0, 0);
  await walk(page, 100, 2);
  await pause(page, '100 m · ').click();
  await expect(resume(page)).toBeVisible();
  await expect(page.getByText(NOT_STARTED)).toHaveCount(0);
});

test('a recording that cannot be paused says that it is still recording', { tag: '@core' }, async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await freeWalk(page);
  await fullPhone(page);
  await pause(page).click();
  const why = page.getByText("Recording couldn't pause, so it is still on. Try again.");
  await expect(why).toBeVisible();
  await expect(pause(page)).toBeVisible();
  await shot(page, testInfo, 'not-paused');
  await fullPhone(page, false);
  await pause(page).click();
  await expect(resume(page)).toBeVisible();
  await expect(why).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a hike whose recording cannot start says so, in hiking mode and on the route, and Resume records it', { tag: '@core' }, async ({ page }, testInfo) => {
  await openMap(page);
  await fullPhone(page);
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('menuitem', { name: 'Free walk in hiking mode' }).click();
  const strip = page.getByTestId('hike-strip');
  await expect(strip).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(NOT_STARTED)).toBeVisible();
  await expect(strip.getByText('Recording paused')).toBeVisible();
  await shot(page, testInfo, 'walk-not-recording');
  await fullPhone(page, false);
  await resume(page).click();
  await expect(pause(page)).toBeVisible();
  await expect(page.getByText(NOT_STARTED)).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Hike' }).getByRole('button', { name: 'End hike' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard this hike' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard hike' }).click();
  await expect(page.getByRole('button', { name: 'Record a hike' })).toBeVisible();

  await page.goto(`route/${ROUTE}`, { waitUntil: 'networkidle' });
  await fullPhone(page);
  await page.getByRole('button', { name: 'Start hike' }).click();
  await page.getByRole('dialog', { name: 'Start hike' }).getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByRole('main').getByText(NOT_STARTED)).toBeVisible();
  await expect(page.getByTestId('banners').getByText('Recording paused')).toBeVisible();
  await page.getByRole('main').getByText(NOT_STARTED).scrollIntoViewIfNeeded();
  await shot(page, testInfo, 'route-not-recording');
  // The app closed and opened again: why is forgotten, that it is not recorded is not.
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.getByTestId('banners').getByText('Recording paused')).toBeVisible();
  await expect(page.getByRole('main').getByText("This hike isn't being recorded.")).toBeVisible();
  await page.getByRole('button', { name: 'Try recording again' }).click();
  await expect(page.getByRole('button', { name: 'Try recording again' })).toHaveCount(0);
  await expect(page.getByTestId('banners').getByText('Recording paused')).toHaveCount(0);
});

test('a hike ended while paused ends then, not when it was paused', { tag: '@core' }, async ({ page }) => {
  await page.clock.install();
  await startHike(page);
  await walk(page, 0, 0);
  await walk(page, 100, 2);
  await pause(page, '100 m · ').click();
  await expect(resume(page)).toBeVisible();
  // Two hours of walking with it paused.
  await page.clock.fastForward('02:00:00');
  await page.getByTestId('banners').getByRole('button', { name: 'End hike' }).click();
  await page.getByRole('dialog', { name: 'End this hike?' }).getByRole('button', { name: 'Save hike' }).click();
  await expect(page).toHaveURL(/\/hike\?id=/);
  const [hike] = await journal(page);
  const walkedMin = (Date.parse(hike.finishedAt!) - Date.parse(hike.startedAt!)) / 60_000;
  expect(walkedMin).toBeGreaterThanOrEqual(120);
  expect(walkedMin).toBeLessThan(125);
});

test("a track of the hiker's own is saved before a hike starts, so the hike's line is only its own", { tag: '@core' }, async ({ page }, testInfo) => {
  await openMap(page);
  await page.getByRole('button', { name: 'Record a hike' }).click();
  await expect(pause(page)).toBeVisible();
  await walk(page, 0, 0);
  await walk(page, 3000, 40);
  await pause(page, '3.0 km · 40 min').click();
  // Paused, before the page goes: left sooner, the phone would be recording still, and be asked about as that.
  await expect(resume(page)).toBeVisible();
  await page.goto(`route/${ROUTE}`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Start hike' }).click();
  const start = page.getByRole('dialog', { name: 'Start hike' }).getByRole('button', { name: 'Start', exact: true });
  await start.click();
  const ask = page.getByRole('dialog', { name: 'You have an unsaved recording' });
  await expect(ask.getByText('3.0 km · 40 min. Save it as a hike, or clear it?')).toBeVisible();
  await shot(page, testInfo, 'unsaved-track');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('main').getByRole('button', { name: 'End hike' })).toHaveCount(0);
  await start.click();
  await ask.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('main').getByRole('button', { name: 'End hike' })).toBeVisible();
  // The hike is under way a moment before its recording is.
  await expect.poll(() => page.evaluate(() => localStorage.getItem('ks-hike-recording'))).not.toBeNull();
  await walk(page, 100, 60);
  await walk(page, 300, 65);
  await page.getByRole('main').getByRole('button', { name: 'End hike' }).click();
  await page.getByRole('dialog', { name: 'End this hike?' }).getByRole('button', { name: 'Save hike' }).click();
  await expect(page.getByText('Hike ended. Nice one.')).toBeVisible();
  await page.goto('hikes', { waitUntil: 'networkidle' });
  await expect(hikeRow(page, /3\.0 km/)).toBeVisible();
  await expect(hikeRow(page, /200 m/)).toBeVisible();
});

test("Record tapped during a hike that isn't recording records that hike, and End hike saves its line", { tag: '@core' }, async ({ page }, testInfo) => {
  // Asked about the phone first, as Record does.
  await page.addInitScript(() => {
    const cap = (window as unknown as { Capacitor: { nativePromise: (p: string, m: string, o: object) => Promise<unknown> } }).Capacitor;
    const call = cap.nativePromise;
    cap.nativePromise = async (p, m, o) => (m === 'health' ? { notifications: true, batteryUnrestricted: true, powerSave: true, location: 'granted' } : call(p, m, o));
  });
  await startHike(page, false);
  await page.getByRole('button', { name: 'Record a hike' }).click();
  await page.getByRole('dialog', { name: 'Before you record' }).getByRole('button', { name: 'Record anyway' }).click();
  await expect(pause(page)).toBeVisible();
  await walk(page, 0, 0);
  await walk(page, 300, 5);
  // Paused as a hike's recording is: nothing here to clear it with.
  await pause(page, '300 m · ').click();
  await expect(resume(page)).toBeVisible();
  await expect(page.getByTestId('banners').getByText('Recording paused')).toBeVisible();
  await noChoices(page);
  await shot(page, testInfo, 'record-tapped-paused');
  await resume(page).click();
  await expect(pause(page)).toBeVisible();
  await page.getByTestId('banners').getByRole('button', { name: 'End hike' }).click();
  await page.getByRole('dialog', { name: 'End this hike?' }).getByRole('button', { name: 'Save hike' }).click();
  await expect(page).toHaveURL(/\/hike\?id=/);
  const [hike, ...others] = await journal(page);
  expect(others).toEqual([]);
  expect(hike.line).not.toBeNull();
  await openMap(page);
  await expect(page.getByRole('button', { name: 'Record a hike' })).toBeVisible();
  await noChoices(page);
});

test('End hike says when the hike has no line, and what becomes of a recording that is not its own', { tag: '@core' }, async ({ page }, testInfo) => {
  await startHike(page, false);
  const end = page.getByTestId('banners').getByRole('button', { name: 'End hike' });
  const sheet = page.getByRole('dialog', { name: 'End this hike?' });
  await end.click();
  await expect(sheet.getByText('This hike will be saved without a line.')).toBeVisible();
  await shot(page, testInfo, 'end-hike-no-line');
  await sheet.getByRole('button', { name: 'Discard this hike' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard hike' }).click();
  await expect(end).toHaveCount(0);

  // The hiker's own, running since before the hike.
  await page.getByRole('button', { name: 'Record a hike' }).click();
  await expect(pause(page)).toBeVisible();
  await walk(page, 0, -60);
  await walk(page, 1000, -45);
  await expect(pause(page, '1.0 km · 15 min')).toBeVisible();
  await startHike(page, false);
  await end.click();
  await expect(sheet.getByText('This hike will be saved without a line, and the recording on the map stays there for you to save as a hike or clear.')).toBeVisible();
  await page.setViewportSize({ width: 320, height: 568 });
  await shot(page, testInfo, 'end-hike-other-recording');
  await sheet.getByRole('button', { name: 'Save hike' }).click();
  await expect(page).toHaveURL(/\/hike\?id=/);
  await openMap(page);
  await expect(pause(page, '1.0 km · 15 min')).toBeVisible();
});

for (const from of ['the app, not recording', 'the website']) {
  test(`yesterday's track stays out of a hike started on ${from}`, { tag: '@core' }, async ({ page }, testInfo) => {
    await openMap(page);
    await page.getByRole('button', { name: 'Record a hike' }).click();
    await expect(pause(page)).toBeVisible();
    await walk(page, 0, -1500);
    await walk(page, 3000, -1460);
    await pause(page, '3.0 km · 40 min').click();
    await expect(resume(page)).toBeVisible();
    if (from === 'the website') {
      // As the account hands it over: under way, and nothing on this phone started it.
      await page.evaluate((routeId) => new Promise<void>((done, fail) => {
        const now = new Date().toISOString();
        const open = indexedDB.open('kaapspoor');
        open.onsuccess = () => {
          const tx = open.result.transaction('walks', 'readwrite');
          tx.objectStore('walks').put({
            id: 'from-the-website', routeId, title: '', description: '', hideEnds: true, line: null, distanceM: null, ascentM: null, movingS: null, visible: false, date: now.slice(0, 10), notes: '',
            visibility: 'FRIENDS', notesVisibility: 'PRIVATE', startedAt: now, finishedAt: null, updatedAt: now, deleted: false, owner: null, pending: false
          });
          tx.oncomplete = () => { open.result.close(); done(); };
          tx.onerror = () => fail(tx.error);
        };
      }), ROUTE);
      await page.reload();
    } else {
      await page.goto(`route/${ROUTE}`, { waitUntil: 'networkidle' });
      await page.getByRole('button', { name: 'Start hike' }).click();
      const sheet = page.getByRole('dialog', { name: 'Start hike' });
      await sheet.getByRole('checkbox', { name: "Don't record" }).check();
      await sheet.getByRole('button', { name: 'Start', exact: true }).click();
      await expect(page.getByRole('main').getByRole('button', { name: 'End hike' })).toBeVisible();
      await page.getByRole('link', { name: 'Map', exact: true }).click();
    }
    await mapReady(page);
    await expect(page.getByTestId('banners').getByRole('button', { name: 'End hike' })).toBeVisible();

    // The form says whose it is.
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    const why = page.getByText('This recording started before your hike, so it is saved as a hike of its own.');
    // In sight, not under the toolbar, and the form scrolled to its end has its buttons in reach.
    await expect.poll(() => uncovered(why)).toBe(true);
    await shot(page, testInfo, 'older-track');
    const save = page.getByRole('button', { name: 'Save hike' });
    await save.scrollIntoViewIfNeeded();
    expect(await uncovered(save)).toBe(true);
    await page.getByRole('button', { name: 'Cancel' }).click();

    // Recording is asked about first, and then starts clean.
    await resume(page).click();
    const ask = page.getByRole('dialog', { name: 'You have an unsaved recording' });
    await fullPhone(page);
    await ask.getByRole('button', { name: 'Save' }).click();
    // Saved, but the recording that was to follow could not start.
    await expect(page.getByText(NOT_STARTED)).toBeVisible();
    await fullPhone(page, false);
    await page.getByRole('button', { name: 'Record a hike' }).click();
    await expect(pause(page, '0 m · ')).toBeVisible();
    await expect(page.getByText(NOT_STARTED)).toHaveCount(0);
    await walk(page, 100, 1);
    await walk(page, 300, 5);
    await pause(page, '200 m · ').click();
    // It is the hike's: saved by ending the hike.
    await expect(resume(page)).toBeVisible();
    await noChoices(page);
    await page.getByTestId('banners').getByRole('button', { name: 'End hike' }).click();
    await page.getByRole('dialog', { name: 'End this hike?' }).getByRole('button', { name: 'Save hike' }).click();
    await expect(page).toHaveURL(/\/hike\?id=/);
    // The older one is a hike of its own by now, that only the hiker sees, with its own line.
    const [older, hike, ...others] = (await journal(page)).sort((a, b) => Date.parse(a.startedAt!) - Date.parse(b.startedAt!));
    expect(others).toEqual([]);
    expect(older.visibility).toBe('PRIVATE');
    expect(older.line).not.toBeNull();
    expect(hike.line?.fileId).not.toBe(older.line!.fileId);
    expect(hike.finishedAt).not.toBeNull();
    expect(hike.line).not.toBeNull();
    await page.goto('hikes', { waitUntil: 'networkidle' });
    await expect(hikeRow(page, /3\.0 km( · \d+ m)? · 40 min/)).toBeVisible();
    // From the hike's start, a minute before the first place recorded: 5 min, and the time this test takes to get
    // from the one to the other, which is by the real clock: however many minutes that makes it.
    await expect(hikeRow(page, /200 m( · \d+ m)? · \d+ min/)).toBeVisible();
  });
}

/** A slow phone: from the next page on, the part of the app that reads the recorder comes only once it is let go. */
async function slowRecorder(page: Page): Promise<{ held: () => number; letGo: () => void }> {
  let letGo = () => {};
  const tapped = new Promise<void>((done) => (letGo = done));
  let held = 0;
  const late = readdirSync(BUILT, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.js') && readFileSync(join(BUILT, f), 'utf8').includes("Recording couldn't start: "))
    .map((f) => basename(f));
  expect(late).toHaveLength(1);
  await page.route(`**/${late[0]}`, async (route) => {
    held++;
    await tapped;
    await route.continue();
  });
  return { held: () => held, letGo };
}

test('a hike ended the moment the app opens again keeps its line', { tag: '@core' }, async ({ page }) => {
  await startHike(page);
  await walk(page, 0, 0);
  await walk(page, 300, 5);
  await expect(pause(page, '300 m · ')).toBeVisible();
  const { held, letGo } = await slowRecorder(page);
  await page.goto('settings');
  await expect.poll(held).toBeGreaterThan(0);
  await page.getByTestId('banners').getByRole('button', { name: 'End hike' }).click();
  const sheet = page.getByRole('dialog', { name: 'End this hike?' });
  await sheet.getByRole('button', { name: 'Save hike' }).click();
  await expect(sheet.getByRole('button', { name: 'Saving…' })).toBeVisible();
  await expect(sheet.getByText(/without a line/)).toHaveCount(0);
  expect((await journal(page))[0].finishedAt).toBeNull();
  letGo();
  // Its line is known only now: how others see it is asked before it is saved.
  await expect(sheet.getByText('This hike has a line. Check how others see it, then save.')).toBeVisible();
  await expect(sheet.getByRole('switch', { name: 'Hide where it starts and ends' })).toBeVisible();
  expect((await journal(page))[0].finishedAt).toBeNull();
  await sheet.getByRole('button', { name: 'Save hike' }).click();
  await expect(page).toHaveURL(/\/hike\?id=/);
  const [hike] = await journal(page);
  expect(hike.finishedAt).not.toBeNull();
  expect(hike.line).not.toBeNull();
});

test('a hike started the moment the app opens still asks about a track not saved', { tag: '@core' }, async ({ page }) => {
  await openMap(page);
  await page.getByRole('button', { name: 'Record a hike' }).click();
  await expect(pause(page)).toBeVisible();
  await walk(page, 0, 0);
  await walk(page, 3000, 40);
  await pause(page, '3.0 km · 40 min').click();
  await expect(resume(page)).toBeVisible();
  const { held, letGo } = await slowRecorder(page);
  await page.goto(`route/${ROUTE}`);
  await expect.poll(held).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Start hike' }).click();
  await page.getByRole('dialog', { name: 'Start hike' }).getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByRole('button', { name: 'End hike' })).toHaveCount(0);
  letGo();
  await expect(page.getByRole('dialog', { name: 'You have an unsaved recording' }).getByText('3.0 km · 40 min.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'End hike' })).toHaveCount(0);
});

test("a track of the hiker's own still running is asked about before a free walk, and runs on until it is answered", async ({ page }) => {
  await openMap(page);
  await page.getByRole('button', { name: 'Record a hike' }).click();
  await expect(pause(page)).toBeVisible();
  await walk(page, 0, 0);
  await walk(page, 1000, 15);
  const begin = page.getByRole('menuitem', { name: 'Free walk in hiking mode' });
  await page.getByRole('button', { name: 'Menu' }).click();
  await begin.click();
  const ask = page.getByRole('dialog', { name: "You're already recording" });
  await expect(ask.getByText('1.0 km · 15 min so far. Stop it and save it as a hike, or clear it?')).toBeVisible();
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await walk(page, 1100, 17);
  await expect(pause(page, '1.1 km · 17 min')).toBeVisible();
  // Back in the menu it was asked from.
  await begin.click();
  await ask.getByRole('button', { name: 'Clear' }).click();
  await ask.getByRole('button', { name: 'Tap again to clear' }).click();
  await expect(page.getByTestId('hike-strip')).toBeVisible({ timeout: 30_000 });
  await expect(pause(page, '0 m · 0 min')).toBeVisible();
});

test('a hike started from a followed track records, and End hike saves its line', { tag: '@core' }, async ({ page }, testInfo) => {
  await follow(page);
  await page.getByRole('button', { name: 'Hiking mode' }).click();
  await expect(page.getByTestId('hike-strip')).toBeVisible({ timeout: 30_000 });
  await expect(pause(page)).toBeVisible();
  await noChoices(page);
  await walk(page, 0, 0);
  await walk(page, 300, 5);
  await expect(pause(page, '300 m · ')).toBeVisible();
  await shot(page, testInfo, 'followed-track-recording');
  await page.getByRole('navigation', { name: 'Hike' }).getByRole('button', { name: 'End hike' }).click();
  await page.getByRole('dialog', { name: 'End this hike?' }).getByRole('button', { name: 'Save hike' }).click();
  await expect(page).toHaveURL(/\/hike\?id=/);
  const [hike] = await journal(page);
  expect(hike.line).not.toBeNull();
  await page.goto('hikes', { waitUntil: 'networkidle' });
  await expect(hikeRow(page, /300 m( · \d+ m)? · 5 min/)).toBeVisible();
});

test('a hike from a followed track whose recorder fails at first is recorded once resumed, and keeps its line', { tag: '@core' }, async ({ page }) => {
  await follow(page);
  await fullPhone(page);
  await page.getByRole('button', { name: 'Hiking mode' }).click();
  await expect(page.getByTestId('hike-strip')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(NOT_STARTED)).toBeVisible();
  await fullPhone(page, false);
  await resume(page).click();
  await expect(pause(page)).toBeVisible();
  await walk(page, 0, 0);
  await walk(page, 300, 5);
  await expect(pause(page, '300 m · ')).toBeVisible();
  await page.getByRole('navigation', { name: 'Hike' }).getByRole('button', { name: 'End hike' }).click();
  const sheet = page.getByRole('dialog', { name: 'End this hike?' });
  await expect(sheet.getByText(/without a line/)).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Save hike' }).click();
  await expect(page).toHaveURL(/\/hike\?id=/);
  expect((await journal(page))[0].line).not.toBeNull();
});

test("a track of the hiker's own is asked about before a followed track becomes a hike", { tag: '@core' }, async ({ page }, testInfo) => {
  await follow(page);
  await page.getByRole('button', { name: 'Record a hike' }).click();
  await expect(pause(page)).toBeVisible();
  await walk(page, 0, 0);
  await walk(page, 1000, 15);
  const begin = page.getByRole('button', { name: 'Hiking mode' });
  await begin.click();
  const ask = page.getByRole('dialog', { name: "You're already recording" });
  await expect(ask.getByText('1.0 km · 15 min so far. Stop it and save it as a hike, or clear it?')).toBeVisible();
  await shot(page, testInfo, 'followed-track-unsaved');
  await ask.getByRole('button', { name: 'Cancel' }).click();
  await expect(begin).toBeVisible();
  await expect(pause(page, '1.0 km · 15 min')).toBeVisible();
  await begin.click();
  await ask.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('hike-strip')).toBeVisible({ timeout: 30_000 });
  await expect(pause(page, '0 m · 0 min')).toBeVisible();
});

for (const width of [320, 360]) {
  for (const larger of [false, true]) {
    test(`the button at ${width} px with ${larger ? 'Larger' : 'usual'} text moves nothing as it pauses`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 320 ? 640 : 740 });
      await page.addInitScript((on) => localStorage.setItem('ks-larger-text', on ? '1' : '0'), larger);
      await page.clock.install();
      await startHike(page);
      await walk(page, 0, 0);
      await walk(page, 12_300, 190);
      await page.clock.fastForward('03:10:00');
      const others = [page.getByRole('button', { name: 'Layers' }), page.getByRole('button', { name: 'Mark this spot' }), page.locator('.locate-slot > :last-child')];
      const name = (what: string, font: string) => `${what}-${width}-${larger ? 'larger' : 'usual'}-${font}`;
      for (const font of ['100%', '130%']) {
        await page.addStyleTag({ content: `html { font-size: ${font}; }` });
        await expect(pause(page, '12.3 km · 3 h 10')).toBeVisible();
        // The map laid out again for the new size: Mark clear of Layers.
        await expect(async () => expect(apart(await box(others[0]), await box(others[1]))).toBe(true)).toPass({ timeout: 10_000 });
        const before = await Promise.all(others.map(box));
        const high = (await fits(pause(page), width)).height;
        for (const name of ['End hike', 'Emergency']) await fits(page.getByTestId('banners').getByRole('button', { name }), width);
        await shot(page, testInfo, name('recording', font));
        await pause(page).click();
        await expect(resume(page)).toBeVisible();
        await expect(page.getByText('Recording paused')).toBeVisible();
        await shot(page, testInfo, name('paused', font));
        const b = await fits(resume(page), width);
        expect(b.height, 'the button is as high either way').toBe(high);
        const after = await Promise.all(others.map(box));
        expect(after).toEqual(before);
        await fits(page.getByTestId('banners').getByRole('button', { name: 'Emergency' }), width);
        [b, ...after].forEach((o, i, all) => all.slice(i + 1).forEach((p) => expect(apart(o, p)).toBe(true)));
        await page.getByTestId('banners').getByRole('button', { name: 'End hike' }).click();
        await shot(page, testInfo, name('sheet', font));
        await page.getByRole('dialog').getByRole('button', { name: 'Keep hiking' }).click();
        await resume(page).click();
      }
    });

    test(`the hiker's own paused track at ${width} px with ${larger ? 'Larger' : 'usual'} text keeps its choices on the screen`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 320 ? 640 : 740 });
      await page.addInitScript((on) => localStorage.setItem('ks-larger-text', on ? '1' : '0'), larger);
      await openMap(page);
      await page.getByRole('button', { name: 'Record a hike' }).click();
      await expect(pause(page)).toBeVisible();
      await walk(page, 0, 0);
      await walk(page, 12_300, 190);
      await pause(page, '12.3 km · 3 h 10').click();
      for (const font of ['100%', '130%']) {
        await page.addStyleTag({ content: `html { font-size: ${font}; }` });
        await fits(resume(page), width);
        // Clear of the toolbar and of one another, whatever the map has room for.
        await expect(async () => {
          const boxes = [await box(resume(page)), await box(page.locator('.locate-slot > :last-child')), await box(page.getByRole('button', { name: 'Menu' }))];
          for (const c of ['Mark this spot', ...CHOICES]) boxes.push(await fits(page.getByRole('button', { name: c, exact: true }), width));
          const layers = page.getByRole('button', { name: 'Layers' });
          if ((await layers.count()) > 0) boxes.push(await box(layers));
          boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(apart(a, b)).toBe(true)));
        }).toPass({ timeout: 10_000 });
        await shot(page, testInfo, `own-${width}-${larger ? 'larger' : 'usual'}-${font}`);
      }
    });
  }
}

test.describe('the strip on the smallest phone with Larger text', () => {
  test.use({ viewport: { width: 320, height: 568 }, timezoneId: 'Africa/Johannesburg' });

  /** Up and back the same way late in the day, three places ahead, recording: the most the strip has to say. */
  async function skeletonGorge(context: BrowserContext, page: Page, font: string, slow = false) {
    // With the pocket alerts on, a pause takes the most words.
    await page.addInitScript(() => { localStorage.setItem('ks-larger-text', '1'); localStorage.setItem('ks-pocket-alerts', '1'); });
    await page.clock.setFixedTime(new Date('2026-12-22T17:30:00+02:00'));
    await openMap(page);
    const line = await routeLine(page, ROUTE);
    await context.setGeolocation(at(line[0]));
    await page.goto(`route/${ROUTE}`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Start hike' }).click();
    const sheet = page.getByRole('dialog', { name: 'Start hike' });
    await sheet.getByRole('checkbox', { name: /Hiking mode/ }).check();
    await sheet.getByRole('radio', { name: 'Back the same way' }).check();
    await sheet.getByRole('button', { name: 'Start', exact: true }).click();
    const strip = page.getByTestId('hike-strip');
    const turn = strip.locator('.turn[data-tone="warn"]');
    await expect(turn).toBeVisible({ timeout: 30_000 });
    // The paths beside the route are not in this build: two of them, by name, and all three places are ahead.
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('ks-hike-session')!) as { items: { id: string; name: string; alongM: number }[] };
      const [first] = s.items;
      s.items.unshift({ ...first, id: 'a', name: 'Boekenhout Trail', alongM: 400 }, { ...first, id: 'b', name: 'Smuts Track', alongM: 800 });
      localStorage.setItem('ks-hike-session', JSON.stringify(s));
    });
    // A slow walk so far: when they will finish, and that it is after dark, as well.
    if (slow) await page.evaluate((line) => {
      const s = JSON.parse(localStorage.getItem('ks-hike-session')!);
      const now = Date.now();
      let alongM = 0;
      s.crumbs = [];
      for (let i = 0; i < line.length && alongM < 1500; i++) {
        if (i) alongM += Math.hypot((line[i][0] - line[i - 1][0]) * 92_300, (line[i][1] - line[i - 1][1]) * 111_195);
        s.crumbs.push({ lon: line[i][0], lat: line[i][1], accuracy: 5, alongM, at: now - 9_000_000 + alongM * 4_000 });
      }
      localStorage.setItem('ks-hike-session', JSON.stringify(s));
    }, line as number[][]);
    await page.reload();
    if (slow) await expect(turn).toContainText("Going on to the end, you'd finish after dark", { timeout: 30_000 });
    // The places may have given way to all that.
    await expect(strip.getByRole('button', { includeHidden: slow })).toHaveCount(3, { timeout: 30_000 });
    await mapReady(page);
    await page.addStyleTag({ content: `html { font-size: ${font}; }` });
    return { strip, turn };
  }

  for (const [font, slow] of [['100%', false], ['130%', false], ['100%', true], ['130%', true]] as const) {
    test(`leaves the buttons and what they say clear, and when to turn back whole, font ${font}${slow ? ', slow so far' : ''}`, { tag: '@core' }, async ({ context, page }, testInfo) => {
      const { strip, turn } = await skeletonGorge(context, page, font, slow);
      const bar = page.getByRole('navigation', { name: 'Hike' });
      const locate = page.locator('.locate-slot > :last-child');

      const clear = async (name: string, over: Locator[]) => {
        // The strip is laid out again for what the buttons take.
        await expect(async () => {
          const s = await box(strip);
          for (const l of over) expect(apart(s, await box(l)), `${name}: ${l}`).toBe(true);
          const t = await box(turn);
          expect(t.y + t.height, `${name}: when to turn back`).toBeLessThanOrEqual(s.y + s.height + 0.5);
          // However little room there is, that the end is too far, in red. The sunset can go.
          expect(await turn.innerText(), name).toMatch(/^(Turn back before the end, by \d\d:\d\d( · sunset \d\d:\d\d)?|Turn back by \d\d:\d\d\. Going on to the end, you'd finish after dark · sunset \d\d:\d\d)$/);
          const words = await strip.evaluate((el) => [...el.children].filter((c) => !c.classList.contains('ahead')).some((c) => c.getBoundingClientRect().bottom > el.getBoundingClientRect().bottom + 0.5));
          expect(words, `${name}: a line of the strip is cut`).toBe(false);
        }).toPass({ timeout: 5_000 }).finally(() => shot(page, testInfo, `strip-${name}-${font}${slow ? '-slow' : ''}`));
        for (const l of over) expect(await uncovered(l), `${name}: ${l}`).toBe(true);
      };
      const emergency = bar.getByRole('button', { name: 'Emergency' });
      await clear('hiking', [pause(page), locate, emergency]);
      // What fades is a place that is cut or has others whole above it, never the only one there is to read.
      expect(await strip.locator('.ahead').evaluate((el) => {
        const view = el.getBoundingClientRect();
        const whole = [...el.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().bottom <= view.bottom + 1).length;
        return whole > 0 || getComputedStyle(el).maskImage === 'none';
      })).toBe(true);
      await bar.getByRole('button', { name: 'Whole map' }).click();
      await clear('whole-map', [pause(page), locate, emergency]);
      // Paused, and then it could not start again: a line more in the strip, and the reason over the button.
      await pause(page).click();
      await expect(resume(page)).toBeVisible();
      await fullPhone(page);
      await resume(page).click();
      const why = page.getByText(NOT_STARTED);
      await expect(strip.getByText('Recording and pocket alerts paused')).toBeVisible();
      await clear('whole-map-failed', [resume(page), locate, emergency, why]);
      await bar.getByRole('button', { name: 'Back to hike' }).click();
      await clear('hiking-failed', [resume(page), locate, emergency, why]);
      // Recording again, and the map stops drawing.
      await fullPhone(page, false);
      await resume(page).click();
      await expect(pause(page)).toBeVisible();
      await page.evaluate(() => {
        const canvas = document.querySelector<HTMLCanvasElement>('[data-testid="map"] canvas.maplibregl-canvas')!;
        (canvas.getContext('webgl2') ?? canvas.getContext('webgl'))!.getExtension('WEBGL_lose_context')!.loseContext();
      });
      const stopped = page.getByText('The map stopped drawing.');
      await expect(stopped).toBeVisible();
      await clear('hiking-stopped', [pause(page), locate, emergency, stopped]);
      await bar.getByRole('button', { name: 'Whole map' }).click();
      await clear('whole-map-stopped', [pause(page), locate, emergency, stopped]);
      expect(apart(await box(stopped), await box(pause(page)))).toBe(true);
      expect(apart(await box(stopped), await box(bar))).toBe(true);
    });
  }

  for (const font of ['100%', '130%']) {
    test(`settles with the buttons at every height of the window, font ${font}`, async ({ context, page }) => {
      test.setTimeout(240_000);
      await skeletonGorge(context, page, font);
      await pause(page).click();
      await fullPhone(page);
      await resume(page).click();
      await expect(page.getByText(NOT_STARTED)).toBeVisible();
      const bar = page.getByRole('navigation', { name: 'Hike' });
      const wrong: string[] = [];
      for (const [view, next] of [['hiking', 'Whole map'], ['whole map', 'Back to hike']]) {
        for (let height = 560; height <= 700; height += 2) {
          await page.setViewportSize({ width: 320, height });
          const found = await page.evaluate(async () => {
            const parts = ['[data-testid="hike-strip"]', '.track > .problem', '.track > .rec', '.locate-slot > .locate', 'nav[aria-label="Hike"]'];
            const now = () => parts.map((p) => {
              const r = document.querySelector(p)!.getBoundingClientRect();
              return { p, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
            });
            const frame = () => new Promise(requestAnimationFrame);
            await new Promise((r) => setTimeout(r, 150));
            const first = now();
            const bad: string[] = [];
            for (let i = 0; i < 4; i++) {
              await frame();
              if (JSON.stringify(now()) !== JSON.stringify(first)) bad.push('moves');
            }
            first.forEach((a, i) => first.slice(i + 1).forEach((b) => {
              if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) bad.push(`${a.p} over ${b.p}`);
            }));
            return [...new Set(bad)];
          });
          if (found.length) wrong.push(`${view}, ${height} px: ${found.join(', ')}`);
        }
        await bar.getByRole('button', { name: next }).click();
      }
      expect(wrong).toEqual([]);
    });
  }
});

type Box = { x: number; y: number; width: number; height: number };
const box = async (l: Locator): Promise<Box> => (await l.boundingBox())!;
const apart = (a: Box, b: Box) => a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
/** On the screen, a finger's size, and no word of it cut or outside. */
async function fits(button: Locator, width: number): Promise<Box> {
  const b = await box(button);
  expect(b.x).toBeGreaterThanOrEqual(0);
  expect(b.y).toBeGreaterThanOrEqual(0);
  expect(b.x + b.width).toBeLessThanOrEqual(width);
  expect(b.height).toBeGreaterThanOrEqual(44);
  expect(b.width).toBeGreaterThanOrEqual(44);
  // The lines of a two-line button, by their own height: a font's box is taller than its line.
  const cut = await button.evaluate((el) => {
    const o = el.getBoundingClientRect();
    const high = [...el.children].map((c) => c.getBoundingClientRect()).some((r) => r.top < o.top || r.bottom > o.bottom);
    return { wide: el.scrollWidth > el.clientWidth, high };
  });
  expect(cut).toEqual({ wide: false, high: false });
  return b;
}
