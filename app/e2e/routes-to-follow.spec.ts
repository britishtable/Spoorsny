import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { keepingAccount } from './account';
import { drawn, fromBefore, stored } from './helpers';

// A short walk on Table Mountain's front face, with heights, and a waypoint.
const GPX = `<?xml version="1.0"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
  <wpt lat="-33.9570" lon="18.4040"><name>Rest spot</name></wpt>
  <trk><name>Platteklip test walk</name><trkseg>
    <trkpt lat="-33.9540" lon="18.4100"><ele>380</ele></trkpt>
    <trkpt lat="-33.9560" lon="18.4070"><ele>520</ele></trkpt>
    <trkpt lat="-33.9580" lon="18.4040"><ele>700</ele></trkpt>
    <trkpt lat="-33.9600" lon="18.4020"><ele>900</ele></trkpt>
  </trkseg></trk>
</gpx>`;

/** Opens Routes to follow, empty, once it has read the device: a file given to the prerendered page before then is dropped without a word. */
async function openEmpty(page: Page): Promise<void> {
  await page.goto('routes');
  await expect(page.getByText(/^No routes to follow yet\./)).toBeVisible();
}

async function importGpx(page: Page, gpx: string): Promise<void> {
  await page.getByLabel('Import GPX file').setInputFiles({ name: 'walk.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(gpx) });
}

const rows = (page: Page) => page.getByTestId('route-row');
const name = (page: Page) => page.getByLabel('Route name');

test.describe('Routes to follow', () => {
  test('an imported GPX is a route to follow, drawn dotted, and is not in Hikes', { tag: '@core' }, async ({ page }) => {
    await openEmpty(page);
    // The empty screen's one action opens the file picker.
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Import GPX', exact: true }).click();
    await (await chooser).setFiles({ name: 'walk.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(GPX) });

    // It opens the new route: its name, its figures, its marked spots.
    await expect(name(page)).toHaveValue('Platteklip test walk');
    await expect(page.getByText(/^\d+ m · 520 m$/)).toBeVisible();
    await expect(page.getByText('1 marked spot')).toBeVisible();
    await expect(page.locator('main').getByText('track', { exact: false })).toHaveCount(0);

    // On the map: framed, drawn, and its card open, which leads back to it.
    await page.getByRole('button', { name: 'Show on map' }).click();
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
    await expect(page.getByRole('heading', { name: 'Platteklip test walk' })).toBeVisible();
    await expect.poll(() => drawn(page, ['own-routes-line']), { timeout: 15_000 }).toBeGreaterThan(0);
    expect(await drawn(page, ['own-hikes-line', 'own-chosen-line'])).toBe(0);
    await expect(page.getByRole('dialog', { name: 'Platteklip test walk' })).toContainText('Route to follow');
    await expect(page.getByRole('link', { name: 'Details' })).toHaveAttribute('href', /\/routes\?id=/);

    // Followed: the strip at the top names it.
    await page.getByRole('button', { name: 'Follow', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Platteklip test walk' })).toBeVisible();
    await page.getByRole('button', { name: 'Stop guiding' }).click();

    // A walk still to do is not a walk done.
    await page.goto('hikes');
    await expect(page.getByText(/^No hikes yet\./)).toBeVisible();

    // Still there after a reload, on the map; the eye takes it off.
    await page.goto('routes');
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page).locator('svg.shape path')).toHaveAttribute('d', /^M/);
    const eye = page.getByRole('button', { name: 'Show Platteklip test walk on the map' });
    await expect(eye).toHaveAttribute('aria-pressed', 'true');
    await eye.click();
    await expect(eye).toHaveAttribute('aria-pressed', 'false');

    // Opened from the list, Back returns to it.
    await rows(page).getByRole('link').click();
    await expect(name(page)).toHaveValue('Platteklip test walk');
    await page.goBack();
    await expect(rows(page)).toHaveCount(1);
  });

  test('deleting a route asks first, and says it goes from every device', { tag: '@core' }, async ({ page }) => {
    await openEmpty(page);
    await importGpx(page, GPX);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    const question = page.getByRole('alertdialog', { name: 'Delete this route? It is removed from every device you use.' });
    // By the keyboard: the question has the focus, and Escape gives it back.
    await expect(question.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(question).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeFocused();
    await expect(name(page)).toHaveValue('Platteklip test walk');
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await question.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByText(/^No routes to follow yet\./)).toBeVisible();
    // The page shows it gone before the device has written so: a reload before then would bring it back.
    await expect.poll(async () => (await stored(page, 'ownRoutes')).filter((r) => !r.deleted).length).toBe(0);
    await page.reload();
    await expect(page.getByText(/^No routes to follow yet\./)).toBeVisible();
  });

  test('I walked this asks the day and who sees it, makes a hike with the line, and takes it out of Routes to follow', { tag: '@core' }, async ({ page }) => {
    await openEmpty(page);
    await importGpx(page, GPX);
    await page.getByRole('button', { name: 'I walked this' }).click();
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Johannesburg', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const day = page.getByLabel('Day', { exact: true });
    await expect(day).toHaveValue(today);
    await expect(day).toHaveAttribute('max', today);
    await expect(page.getByRole('radio', { name: 'Friends' })).toBeChecked();
    await day.fill('2026-12-06');
    await page.getByRole('radio', { name: 'Just me' }).check();
    await page.getByRole('button', { name: 'Save hike' }).click();

    await expect(page).toHaveURL(/\/hike\?id=/);
    await expect(page.getByRole('heading', { level: 1, name: 'Platteklip test walk' })).toBeVisible();
    await expect(page.getByText('6 Dec 2026')).toBeVisible();
    // Back is to the list, which no longer has it.
    await page.goBack();
    await expect(page.getByText(/^No routes to follow yet\./)).toBeVisible();

    await page.goto('hikes');
    const hike = page.getByTestId('hike-row');
    await expect(hike).toHaveCount(1);
    await expect(hike).toContainText('6 Dec 2026');
    await expect(hike).toContainText('Only you');
    await expect(hike.locator('svg.shape:not(.none) path')).toHaveAttribute('d', /^M/);
  });

  test('I walked this moves a route to Hikes', { tag: '@core' }, async ({ page }) => {
    const { log, hikes, routes, hikePuts } = await keepingAccount(page);
    await openEmpty(page);
    await importGpx(page, GPX);
    await expect(name(page)).toHaveValue('Platteklip test walk');
    const id = new URL(page.url()).searchParams.get('id')!;
    await expect.poll(() => routes.get(id)?.deleted ?? null, { timeout: 20_000 }).toBe(false);
    expect(log).toEqual([`link:${id}`, `file:${id}`, `route:${id}`]);
    const onMap = async () => {
      await page.getByRole('button', { name: 'Show on map' }).click();
      await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
    };
    await onMap();
    await expect.poll(() => drawn(page, ['own-routes-line']), { timeout: 15_000 }).toBeGreaterThan(0);
    expect(await drawn(page, ['own-hikes-line', 'own-chosen-line'])).toBe(0);

    await page.goto(`routes?id=${id}`);
    await page.getByRole('button', { name: 'I walked this' }).click();
    await page.getByRole('button', { name: 'Save hike' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Platteklip test walk' })).toBeVisible();
    // On the map it is a walk done.
    await onMap();
    await expect.poll(() => drawn(page, ['own-hikes-line', 'own-chosen-line']), { timeout: 15_000 }).toBeGreaterThan(0);
    expect(await drawn(page, ['own-routes-line'])).toBe(0);

    // The account is told in one write of the hike, with the line it has: no file goes up again.
    await expect.poll(() => [...hikes.values()].map((h) => h.line), { timeout: 20_000 }).toMatchObject([{ fileId: id, source: 'IMPORTED' }]);
    expect(routes.get(id)?.deleted).toBe(true);
    const told = [`link:${id}`, `file:${id}`, `route:${id}`, `hike:${[...hikes.keys()][0]}`];
    expect(log).toEqual(told);
    expect(hikePuts[0].line).toMatchObject({ fileId: id });

    // One hike, its points where they were, and no route: here now, and after what the account says of it.
    // Not before the device has written that the account has it: a page loaded before then would send it again.
    await expect.poll(async () => (await stored<{ pending?: boolean }>(page, 'walks')).map((h) => h.pending === true)).toEqual([false]);
    await page.goto('routes');
    await expect(page.getByText(/^No routes to follow yet\./)).toBeVisible();
    await page.goto('hikes');
    await expect(page.getByTestId('hike-row')).toHaveText([/Platteklip test walk/]);
    expect((await stored<{ line: unknown }>(page, 'walks')).map((h) => h.line)).toMatchObject([{ fileId: id }]);
    expect((await stored(page, 'points')).map((p) => p.id)).toEqual([id]);
    expect((await stored(page, 'ownRoutes')).filter((r) => !r.deleted)).toEqual([]);
    // And nothing more was sent for it by the pages opened since.
    expect(log).toEqual(told);
  });

  test("/tracks forwards to Routes to follow, and a hike's old track address opens the hike", { tag: '@core' }, async ({ page }) => {
    // Two hikes on one line, as could be before the update: it is the older one's.
    await fromBefore(page, [{ id: 'plan', name: 'A plan' }, { id: 'line', name: 'A line' }], [
      { id: 'newer', title: 'Walked again', lineId: 'line', date: '2026-12-02' },
      { id: 'older', title: 'Walked first', lineId: 'line', date: '2026-12-01' }
    ]);
    await page.goto('routes');
    await expect(rows(page)).toHaveText(/A plan/);

    await page.goto('tracks');
    await expect(page).toHaveURL(/\/routes$/);
    await expect(rows(page)).toHaveCount(1);
    await page.goto('tracks?id=plan');
    await expect(page).toHaveURL(/\/routes\?id=plan$/);
    await expect(name(page)).toHaveValue('A plan');
    await page.goto('tracks?id=gone');
    await expect(page).toHaveURL(/\/routes$/);

    await page.goto('tracks?id=line');
    await expect(page).toHaveURL(/\/hike\?id=older$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Walked first' })).toBeVisible();
    // The old address is not left behind to bounce Back.
    await page.goBack();
    await expect(page).toHaveURL(/\/routes$/);
  });

  test('a long name is read whole on the narrowest phone, and renamed with Enter', { tag: '@core' }, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openEmpty(page);
    await importGpx(page, GPX.replace('Platteklip test walk', 'Kasteelspoort and back by Skeleton Gorge'));
    await expect(name(page)).toHaveValue('Kasteelspoort and back by Skeleton Gorge');
    expect(await name(page).evaluate((el) => [el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight])).toEqual([0, 0]);
    await name(page).fill('Up Kasteelspoort');
    await name(page).press('Enter');
    // Named so once it is written: a full load of a page before then, as below, would lose the new name.
    await expect(page).toHaveTitle(/^Up Kasteelspoort/);
    await expect.poll(async () => (await stored(page, 'ownRoutes')).map((r) => r.name)).toEqual(['Up Kasteelspoort']);
    await page.goto('routes');
    await expect(rows(page)).toHaveText(/Up Kasteelspoort/);
  });

  test('a recording from before the update that cannot be read as a walk is here, and no hike', { tag: '@core' }, async ({ page }) => {
    await fromBefore(page, [{ id: 'broken', name: 'Broken', source: 'recorded', segments: [] }]);
    await page.goto('routes');
    await expect(rows(page)).toHaveText([/Broken/]);
    await page.goto('hikes');
    await expect(page.getByText(/^No hikes yet\./)).toBeVisible();
  });

  test('a recording left when its hike was deleted can be found here, and deleted', { tag: '@core' }, async ({ page }) => {
    const [startedAt, endedAt] = [Date.parse('2026-12-01T06:00:00Z'), Date.parse('2026-12-01T08:00:00Z')];
    await fromBefore(page, [{ id: 'left', name: 'Left behind', source: 'recorded', startedAt, endedAt }], [{ id: 'left', title: '', lineId: 'left', date: null, deleted: true }]);
    await page.goto('routes');
    await expect(rows(page)).toHaveText(/Left behind/);
    await rows(page).getByRole('link').click();
    await expect(page.getByRole('button', { name: 'I walked this' })).toBeVisible();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText(/^No routes to follow yet\./)).toBeVisible();
    await page.goto('hikes');
    await expect(page.getByText(/^No hikes yet\./)).toBeVisible();
  });

  test('exporting a route says the file has all of it, and hands over the whole file', { tag: '@core' }, async ({ page }) => {
    await openEmpty(page);
    await importGpx(page, `<gpx><trk><name>Timed walk</name><trkseg><trkpt lat="-33.9540" lon="18.4100"><ele>380</ele><time>2026-12-01T06:00:00Z</time></trkpt><trkpt lat="-33.9600" lon="18.4020"><ele>900</ele><time>2026-12-01T08:00:00Z</time></trkpt></trkseg></trk></gpx>`);
    await expect(name(page)).toHaveValue('Timed walk');
    await expect(page.getByRole('button', { name: 'Export GPX' }))
      .toHaveAccessibleDescription('The GPX file has the whole route, where it starts and ends included, and its times.');

    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export GPX' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('Timed walk.gpx');
    const gpx = readFileSync(await file.path(), 'utf-8');
    expect(gpx).toContain('<trkpt lat="-33.954" lon="18.41"><ele>380</ele><time>2026-12-01T06:00:00.000Z</time></trkpt>');
    expect(gpx).toContain('<trkpt lat="-33.96" lon="18.402"><ele>900</ele><time>2026-12-01T08:00:00.000Z</time></trkpt>');
  });

  test("a recorded walk's summary has its whole distance, climb and time, though the phone's heights wander", { tag: '@core' }, async ({ page }) => {
    // 2 km up 200 m at a metre a second, ten minutes standing halfway, the heights 12 m out either way.
    const start = Date.parse('2026-12-01T06:00:00Z');
    const pts = Array.from({ length: 201 }, (_, i) => {
      const time = new Date(start + i * 10_000 + (i > 100 ? 600_000 : 0)).toISOString();
      return `<trkpt lat="${-33.96 + (i * 10) / 111_195}" lon="18.41"><ele>${300 + i + (i % 2 ? 12 : -12)}</ele><time>${time}</time></trkpt>`;
    });
    await openEmpty(page);
    await importGpx(page, `<gpx><trk><name>Noisy walk</name><trkseg>${pts.join('')}</trkseg></trk></gpx>`);
    await expect(name(page)).toHaveValue('Noisy walk');
    // The day offered is the file's own, and the hike has its times.
    await page.getByRole('button', { name: 'I walked this' }).click();
    await expect(page.getByLabel('Day', { exact: true })).toHaveValue('2026-12-01');
    await page.getByRole('button', { name: 'Save hike' }).click();
    await page.getByRole('button', { name: 'Make a summary' }).click();
    const chip = (label: string) => page.locator('.chips li').filter({ hasText: new RegExp(`^\\s*${label}\\s`) });
    await expect(chip('Distance')).toHaveText(/^\s*Distance\s+2\.0 km\s*$/);
    await expect(chip('Climb')).toHaveText(/^\s*Climb\s+(19|20)\d m\s*$/);
    await expect(chip('Time')).toHaveText(/^\s*Time\s+43 min\s*$/);
    await expect(chip('Moving')).toHaveText(/^\s*Moving\s+3[34] min · (9|10) min stopped\s*$/);
    await expect(page.locator('figcaption')).toHaveText(/^\s*2\.0 km\s+· ≈ (19|20)\d m of climb\s*$/);
  });

  test('showing a route from another region switches the map to that region', async ({ page }) => {
    await openEmpty(page);
    const hex = `<gpx><trk><name>Hex ridge</name><trkseg><trkpt lat="-33.4950" lon="19.3300"/><trkpt lat="-33.4960" lon="19.3400"/><trkpt lat="-33.4970" lon="19.3500"/></trkseg></trk></gpx>`;
    await importGpx(page, hex);
    await expect(name(page)).toHaveValue('Hex ridge');
    await page.getByRole('button', { name: 'Show on map' }).click();
    await expect(page.getByRole('button', { name: 'Region: Hex River' })).toBeVisible({ timeout: 30_000 });
    await expect
      .poll(() => drawn(page), { timeout: 30_000 })
      .toBeGreaterThan(0);
    await expect(page.getByRole('button', { name: 'Follow', exact: true })).toBeVisible();
  });

  test('a route in the Drakensberg opens the Northern Drakensberg, close in', async ({ page }) => {
    // The Drakensberg has its own regions now: the route is drawn on its detailed map, framed
    // closely, and the region changes to the one it is in.
    await openEmpty(page);
    const berg = `<gpx><trk><name>Amphitheatre</name><trkseg><trkpt lat="-28.7400" lon="28.8900"/><trkpt lat="-28.7500" lon="28.8950"/><trkpt lat="-28.7600" lon="28.9000"/></trkseg></trk></gpx>`;
    await importGpx(page, berg);
    await expect(name(page)).toHaveValue('Amphitheatre');
    await expect(page.getByText(/outside the country Spoorsny maps/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Show on map' }).click();
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
    await expect
      .poll(() => drawn(page), { timeout: 15_000 })
      .toBeGreaterThan(0);
    const seen = await page.evaluate(() => {
      const map = (document.querySelector('[data-testid="map"]') as unknown as { __maplibreMap: import('maplibre-gl').Map }).__maplibreMap;
      return { lon: map.getCenter().lng, lat: map.getCenter().lat, zoom: map.getZoom() };
    });
    expect(seen.lon).toBeGreaterThan(28.89);
    expect(seen.lon).toBeLessThan(28.90);
    expect(seen.lat).toBeGreaterThan(-28.76);
    expect(seen.lat).toBeLessThan(-28.74);
    expect(seen.zoom).toBeGreaterThan(12);
    await expect(page.getByRole('button', { name: 'Region: Northern Drakensberg' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Amphitheatre' })).toBeVisible();
    await expect(page.getByText('No detailed map here yet.')).toHaveCount(0);
  });

  test('a route without heights gets them from the map', async ({ page }) => {
    // The terrain read is a download and a decode: on a busy machine more than the default 30 s.
    test.slow();
    await openEmpty(page);
    // Up Platteklip Gorge, as a planner would export it: no heights, no times.
    const plan = `<gpx><rte><name>Planned climb</name><rtept lat="-33.9520" lon="18.4130"/><rtept lat="-33.9560" lon="18.4080"/><rtept lat="-33.9600" lon="18.4040"/><rtept lat="-33.9630" lon="18.4030"/></rte></gpx>`;
    await importGpx(page, plan);
    await expect(name(page)).toHaveValue('Planned climb');
    // Waited on by what the page says, not a clock: it reads the terrain archive while it says so.
    const done = page.getByText('Heights read from the map: the file had none.');
    const reading = page.getByText('Reading heights from the map…');
    await expect(done.or(reading)).toBeVisible();
    await expect(reading).toHaveCount(0, { timeout: 30_000 });
    await expect(done).toBeVisible();
    // From the lower cable station's height to the top of the gorge: several hundred metres.
    const line = await page.getByText(/^[\d.]+ k?m · [\d,]+ m$/).textContent();
    const up = Number(line!.match(/· ([\d,]+) m$/)![1].replace(',', ''));
    expect(up).toBeGreaterThan(400);
    expect(up).toBeLessThan(900);
  });

  test('a file that is not GPX is refused in a sentence', async ({ page }) => {
    await openEmpty(page);
    await page.getByLabel('Import GPX file').setInputFiles({ name: 'notes.gpx', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await expect(page.getByRole('alert')).toHaveText("This isn't a GPX file.");
  });

});
