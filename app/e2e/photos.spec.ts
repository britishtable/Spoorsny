import { test, expect } from '@playwright/test';

// A short walk on Table Mountain's front face.
const GPX = `<?xml version="1.0"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><name>Photo test walk</name><trkseg>
    <trkpt lat="-33.9540" lon="18.4100"><ele>380</ele></trkpt>
    <trkpt lat="-33.9560" lon="18.4070"><ele>520</ele></trkpt>
    <trkpt lat="-33.9580" lon="18.4040"><ele>700</ele></trkpt>
    <trkpt lat="-33.9600" lon="18.4020"><ele>900</ele></trkpt>
  </trkseg></trk>
</gpx>`;
const PIN = { lon: 18.407, lat: -33.956, alongM: 350 };

type MapHandle = { __maplibreMap?: import('maplibre-gl').Map };

test.describe('Photos', () => {
  test('a pinned photo shows on its track on the map, and opens in My tracks', { tag: '@core' }, async ({ page }) => {
    // A track, made a hike.
    await page.goto('tracks');
    // The page is ready (hydrated) once it says there are no tracks; a file set before then is lost.
    await expect(page.getByText('No tracks yet. Record a hike or import a GPX file.')).toBeVisible();
    await page.getByLabel('Import GPX file').setInputFiles({ name: 'walk.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(GPX) });
    await expect(page.getByLabel('Track name')).toHaveValue('Photo test walk');
    await page.getByRole('button', { name: 'Add as a hike' }).click();
    await page.getByRole('button', { name: 'Save hike' }).click();
    await expect(page.getByRole('heading', { name: 'Photos' })).toBeVisible();

    // A pinned photo on that hike, as the app keeps it on the device.
    const { trackId, photoId } = await page.evaluate(async (pin) => {
      const open = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
      const journal = await open(indexedDB.open('kaapspoor'));
      const hikes = await open(journal.transaction('hikes').objectStore('hikes').getAll()) as { id: string; trackId: string }[];
      journal.close();
      const id = crypto.randomUUID();
      const photos = await open(indexedDB.open('spoorsny-photos', 1));
      await open(photos.transaction('photos', 'readwrite').objectStore('photos').put({
        id, hikeId: hikes[0].id, description: 'The dam', takenAt: null, pin, width: 4, height: 3, addedAt: Date.now(),
        updatedAt: new Date().toISOString(), deleted: false, owner: null, pending: false, uploaded: false,
        hasFull: false, hasThumb: false
      }));
      photos.close();
      return { trackId: hikes[0].trackId, photoId: id };
    }, PIN);

    // On the map: a pin at zoom 13.
    await page.reload();
    await page.getByRole('button', { name: /^Photo test walk/ }).click();
    await page.getByRole('button', { name: 'Show on map' }).click();
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
    await page.evaluate((pin) => {
      const map = (document.querySelector('[data-testid="map"]') as unknown as MapHandle).__maplibreMap!;
      map.jumpTo({ center: [pin.lon, pin.lat], zoom: 13 });
    }, PIN);
    await expect
      .poll(() => page.evaluate(() => {
        const map = (document.querySelector('[data-testid="map"]') as unknown as MapHandle).__maplibreMap;
        return map?.getLayer('photo-pins') ? map.queryRenderedFeatures({ layers: ['photo-pins'] }).length : 0;
      }), { timeout: 15_000 })
      .toBeGreaterThan(0);

    // Tapping it opens the photo in My tracks.
    const at = await page.evaluate((pin) => {
      const el = document.querySelector('[data-testid="map"]')!;
      const map = (el as unknown as MapHandle).__maplibreMap!;
      const p = map.project([pin.lon, pin.lat]);
      const box = map.getCanvas().getBoundingClientRect();
      return { x: box.left + p.x, y: box.top + p.y };
    }, PIN);
    await page.mouse.click(at.x, at.y);
    await expect(page).toHaveURL(new RegExp(`tracks\\?id=${trackId}&photo=${photoId}`));
    const viewer = page.getByRole('dialog');
    await expect(viewer.getByText('Photo 1 of 1')).toBeVisible();
    await expect(viewer.getByLabel('Description')).toHaveValue('The dam');
  });
});
