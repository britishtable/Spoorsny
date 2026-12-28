import { closeSync, openSync, readSync, statSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { signedIn } from '../e2e/friends-fixtures';
import { account, cut, expectDrawn, HIKE, keep } from '../e2e/map-picture';
import { fakePhone } from './fake-phone';

/**
 * A finished hike's map picture in the Android app's own build. It reads a region that is not on the phone
 * from the maps' public address, which is answered here from this computer's copies.
 */
test.describe.configure({ timeout: 120_000 });
test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });

test("the app draws a finished hike's map picture and sends it, but not while it is recording", { tag: '@core' }, async ({ page }) => {
  await fakePhone(page);
  const read = new Set<string>();
  await page.route('https://tiles.spoorsny.app/**', async (route) => {
    const name = /^\/(.+)\.[0-9a-f]{8}\.pmtiles$/.exec(new URL(route.request().url()).pathname)![1];
    const file = `static/tiles/${name}.pmtiles`;
    const size = statSync(file).size;
    const range = /bytes=(\d+)-(\d+)/.exec(route.request().headers().range ?? '');
    const from = range ? Number(range[1]) : 0;
    const to = Math.min(range ? Number(range[2]) : size - 1, size - 1);
    const body = Buffer.alloc(to - from + 1);
    const fd = openSync(file, 'r');
    readSync(fd, body, 0, body.length, from);
    closeSync(fd);
    read.add(name);
    await route.fulfill({
      status: 206, body,
      headers: { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range', 'content-range': `bytes ${from}-${to}/${size}` }
    });
  });
  const { handler, sent } = account(cut('peninsula--simonstown--swartkops-traverse'), { mapPictureCurrent: false });
  const calls = await signedIn(page, handler);
  const asked = () => calls.filter((c) => c.endsWith('/map-picture')).length;

  // Recording as the app opens: past the time the picture would have been drawn, nothing has been.
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('begun')) localStorage.setItem('fake-recorder', JSON.stringify({ recording: true, points: [] }));
    sessionStorage.setItem('begun', '1');
  });
  await page.goto('settings');
  await expect.poll(() => calls.includes('GET /api/v1/hikes'), { timeout: 30_000 }).toBe(true);
  await page.waitForTimeout(15_000);
  expect(asked()).toBe(0);
  expect(calls.some((c) => c.endsWith(`${HIKE}/as-friends`))).toBe(false);

  await page.evaluate(() => window.fakeRecorder.notificationPause());
  await page.reload();
  await expect.poll(asked, { timeout: 75_000 }).toBe(1);
  await expectDrawn(page, sent[0]);
  keep('android-build-swartkops', sent[0]);
  expect([...read]).toEqual(expect.arrayContaining(['trails-cape-town', 'contours-cape-town', 'hillshade-cape-town']));
});
