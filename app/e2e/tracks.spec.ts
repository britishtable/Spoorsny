import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';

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

/**
 * Opens My tracks, empty, once it has read the saved tracks: the empty line is drawn only then
 * (none is ready && no tracks), so the file input's handler is in place. Set before that, on the
 * prerendered page, a file is dropped without a word.
 */
async function openEmpty(page: Page): Promise<void> {
  await page.goto('tracks');
  await expect(page.getByText('No tracks yet. Record a hike or import a GPX file.')).toBeVisible();
}

test.describe('My tracks', () => {
  test('a GPX file is imported, listed, drawn on the map, followed and deleted', { tag: '@core' }, async ({ page }) => {
    await openEmpty(page);
    // The empty screen's one action opens the file picker.
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Import GPX', exact: true }).click();
    await (await chooser).setFiles({ name: 'walk.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(GPX) });

    // It opens the new track: its name, its figures, its profile.
    await expect(page.getByLabel('Track name')).toHaveValue('Platteklip test walk');
    await expect(page.getByText(/^Imported · \d+ m · 520 m up$/)).toBeVisible();
    await expect(page.getByText('1 marked spot')).toBeVisible();

    // On the map: framed, drawn, and its card open.
    await page.getByRole('button', { name: 'Show on map' }).click();
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
    await expect(page.getByRole('heading', { name: 'Platteklip test walk' })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => {
        const map = (document.querySelector('[data-testid="map"]') as unknown as { __maplibreMap: import('maplibre-gl').Map }).__maplibreMap;
        return map.getLayer('my-tracks-line') ? map.queryRenderedFeatures({ layers: ['my-tracks-line'] }).length : 0;
      }), { timeout: 15_000 })
      .toBeGreaterThan(0);

    // Followed: the strip at the top names it.
    await page.getByRole('button', { name: 'Follow this track' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Platteklip test walk' })).toBeVisible();
    await page.getByRole('button', { name: 'Stop guiding' }).click();

    // It is still there after a reload, and deleting it empties the list and the map.
    await page.goto('tracks');
    await page.getByRole('button', { name: /^Platteklip test walk/ }).click();
    // A double tap is not an answer.
    await page.getByRole('button', { name: 'Delete' }).dblclick();
    await page.getByRole('button', { name: 'Tap again to delete' }).click();
    await expect(page.getByText('No tracks yet. Record a hike or import a GPX file.')).toBeVisible();
  });

  test('exporting a track says the file has all of it, and hands over the whole file', { tag: '@core' }, async ({ page }) => {
    await openEmpty(page);
    const timed = `<gpx><trk><name>Timed walk</name><trkseg><trkpt lat="-33.9540" lon="18.4100"><ele>380</ele><time>2026-12-01T06:00:00Z</time></trkpt><trkpt lat="-33.9600" lon="18.4020"><ele>900</ele><time>2026-12-01T08:00:00Z</time></trkpt></trkseg></trk></gpx>`;
    await page.getByLabel('Import GPX file').setInputFiles({ name: 'timed.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(timed) });
    await expect(page.getByLabel('Track name')).toHaveValue('Timed walk');
    await expect(page.getByText('The GPX file has the whole track, where it starts and ends included, and its times.')).toBeVisible();

    // Logged as a hike that hides its ends, which it does only when told to.
    await page.getByRole('button', { name: 'Add as a hike' }).click();
    const hide = page.getByRole('switch', { name: 'Hide where it starts and ends' });
    await expect(hide).not.toBeChecked();
    await hide.click();
    await page.getByRole('button', { name: 'Save hike' }).click();
    const says = 'The GPX file has the whole track, where it starts and ends included, and its times, even though your hike hides the ends.';
    await expect(page.getByText(says)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Export GPX' })).toHaveAccessibleDescription(says);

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
    await page.getByLabel('Import GPX file').setInputFiles({
      name: 'walk.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(`<gpx><trk><name>Noisy walk</name><trkseg>${pts.join('')}</trkseg></trk></gpx>`)
    });
    await expect(page.getByLabel('Track name')).toHaveValue('Noisy walk');
    // Added as a hike, it hides its ends: from others, not from the hiker.
    await page.getByRole('button', { name: 'Add as a hike' }).click();
    await page.getByRole('button', { name: 'Save hike' }).click();
    await page.getByRole('button', { name: 'Make a summary' }).click();
    await page.getByRole('link', { name: 'Summary' }).click();
    const chip = (label: string) => page.locator('.chips li').filter({ hasText: new RegExp(`^\\s*${label}\\s`) });
    await expect(chip('Distance')).toHaveText(/^\s*Distance\s+2\.0 km\s*$/);
    await expect(chip('Climb')).toHaveText(/^\s*Climb\s+(19|20)\d m\s*$/);
    await expect(chip('Time')).toHaveText(/^\s*Time\s+43 min\s*$/);
    await expect(chip('Moving')).toHaveText(/^\s*Moving\s+3[34] min · (9|10) min stopped\s*$/);
    await expect(page.locator('figcaption')).toHaveText(/^\s*2\.0 km\s+· ≈ (19|20)\d m of climb\s*$/);
  });

  test('showing a track from another region switches the map to that region', async ({ page }) => {
    await openEmpty(page);
    const hex = `<gpx><trk><name>Hex ridge</name><trkseg><trkpt lat="-33.4950" lon="19.3300"/><trkpt lat="-33.4960" lon="19.3400"/><trkpt lat="-33.4970" lon="19.3500"/></trkseg></trk></gpx>`;
    await page.getByLabel('Import GPX file').setInputFiles({ name: 'hex.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(hex) });
    await expect(page.getByLabel('Track name')).toHaveValue('Hex ridge');
    await page.getByRole('button', { name: 'Show on map' }).click();
    await expect(page.getByRole('button', { name: 'Region: Hex River' })).toBeVisible({ timeout: 30_000 });
    await expect
      .poll(() => page.evaluate(() => {
        const map = (document.querySelector('[data-testid="map"]') as unknown as { __maplibreMap?: import('maplibre-gl').Map }).__maplibreMap;
        return map?.getLayer('my-tracks-line') ? map.queryRenderedFeatures({ layers: ['my-tracks-line'] }).length : 0;
      }), { timeout: 30_000 })
      .toBeGreaterThan(0);
    await expect(page.getByRole('button', { name: 'Follow this track' })).toBeVisible();
  });

  test('a track in the Drakensberg opens the Northern Drakensberg, close in', async ({ page }) => {
    // The Drakensberg has its own regions now: the track is drawn on its detailed map, framed
    // closely, and the region changes to the one it is in.
    await openEmpty(page);
    const berg = `<gpx><trk><name>Amphitheatre</name><trkseg><trkpt lat="-28.7400" lon="28.8900"/><trkpt lat="-28.7500" lon="28.8950"/><trkpt lat="-28.7600" lon="28.9000"/></trkseg></trk></gpx>`;
    await page.getByLabel('Import GPX file').setInputFiles({ name: 'berg.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(berg) });
    await expect(page.getByLabel('Track name')).toHaveValue('Amphitheatre');
    await expect(page.getByText(/outside the country Spoorsny maps/)).toHaveCount(0);
    await page.getByRole('button', { name: 'Show on map' }).click();
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
    await expect
      .poll(() => page.evaluate(() => {
        const map = (document.querySelector('[data-testid="map"]') as unknown as { __maplibreMap?: import('maplibre-gl').Map }).__maplibreMap;
        return map?.getLayer('my-tracks-line') ? map.queryRenderedFeatures({ layers: ['my-tracks-line'] }).length : 0;
      }), { timeout: 15_000 })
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

  test('a track without heights gets them from the map', async ({ page }) => {
    // The terrain read is a download and a decode: on a busy machine more than the default 30 s.
    test.slow();
    await openEmpty(page);
    // Up Platteklip Gorge, as a planner would export it: no heights, no times.
    const plan = `<gpx><rte><name>Planned climb</name><rtept lat="-33.9520" lon="18.4130"/><rtept lat="-33.9560" lon="18.4080"/><rtept lat="-33.9600" lon="18.4040"/><rtept lat="-33.9630" lon="18.4030"/></rte></gpx>`;
    await page.getByLabel('Import GPX file').setInputFiles({ name: 'plan.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(plan) });
    await expect(page.getByLabel('Track name')).toHaveValue('Planned climb');
    // Waited on by what the page says, not a clock: it reads the terrain archive while it says so.
    const done = page.getByText('Heights read from the map: the file had none.');
    const reading = page.getByText('Reading heights from the map…');
    await expect(done.or(reading)).toBeVisible();
    await expect(reading).toHaveCount(0, { timeout: 30_000 });
    await expect(done).toBeVisible();
    // From the lower cable station's height to the top of the gorge: several hundred metres.
    const line = await page.getByText(/^Imported · .* m up$/).textContent();
    const up = Number(line!.match(/· ([\d,]+) m up/)![1].replace(',', ''));
    expect(up).toBeGreaterThan(400);
    expect(up).toBeLessThan(900);
  });

  test('a file that is not GPX is refused in a sentence', async ({ page }) => {
    await openEmpty(page);
    await page.getByLabel('Import GPX file').setInputFiles({ name: 'notes.gpx', mimeType: 'text/plain', buffer: Buffer.from('hello') });
    await expect(page.getByRole('alert')).toHaveText("This isn't a GPX file.");
  });

  test('the menu leads to My tracks', async ({ page }) => {
    await page.goto('');
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('menuitem', { name: 'My tracks' }).click();
    await expect(page.getByRole('heading', { name: 'My tracks' })).toBeVisible();
  });
});
