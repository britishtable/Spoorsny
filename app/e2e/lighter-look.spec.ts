import { test, expect, type Locator, type Page } from '@playwright/test';
import { ME, ownHike, signedIn } from './friends-fixtures';

/** Lists are part of the page: rows with a line between them and no box. A question keeps its outline. */

test.use({ viewport: { width: 320, height: 640 } });

const GPX = `<gpx version="1.1"><trk><name>Test walk</name><trkseg>
  <trkpt lat="-33.9540" lon="18.4100"><ele>380</ele></trkpt><trkpt lat="-33.9600" lon="18.4020"><ele>900</ele></trkpt>
</trkseg></trk></gpx>`;

const drawn = (at: Locator) => at.evaluate((el) => {
  const s = getComputedStyle(el);
  return { background: s.backgroundColor, radius: s.borderRadius, top: s.borderTopStyle === 'none' ? '0px' : s.borderTopWidth };
});

const textScale = (page: Page, scale: string) =>
  page.evaluate((s) => document.documentElement.style.setProperty('--ks-text-scale', s), scale);

/** A track kept as a hike, open on its page. */
async function trackWithHike(page: Page) {
  await page.goto('tracks');
  await expect(page.getByText('No tracks yet. Record a hike or import a GPX file.')).toBeVisible();
  await page.getByLabel('Import GPX file').setInputFiles({ name: 'walk.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(GPX) });
  await page.getByRole('button', { name: 'Add as a hike' }).click();
  await page.getByRole('button', { name: 'Save hike' }).click();
  await expect(page.getByRole('button', { name: 'Edit hike' })).toBeVisible();
}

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

test('the question before a track is deleted keeps an outline, and both its answers look like buttons', { tag: '@core' }, async ({ page }) => {
  await trackWithHike(page);
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  const question = page.getByRole('alertdialog', { name: /Delete the track\?/ });
  await expect(question).toBeVisible();
  expect(await drawn(question)).toMatchObject({ top: '1px', radius: '16px' });
  // One above the other on a small phone, where a bare "Cancel" would read as a line of text.
  expect((await drawn(question.getByRole('button', { name: 'Cancel' }))).background).not.toBe('rgba(0, 0, 0, 0)');
});

test("an open track's hike buttons keep a gap between them, side by side or one under the other", { tag: '@core' }, async ({ page }) => {
  await trackWithHike(page);
  for (const [width, scale] of [[320, '1'], [320, '1.25'], [412, '1'], [412, '1.25']] as const) {
    await page.setViewportSize({ width, height: 640 });
    await textScale(page, scale);
    const edit = (await page.getByRole('button', { name: 'Edit hike' }).boundingBox())!;
    const make = (await page.getByRole('button', { name: 'Make a summary' }).boundingBox())!;
    const at = `${width} px, text at ${scale}`;
    if (make.y < edit.y + edit.height) {
      expect(make.x - edit.x - edit.width, at).toBeGreaterThanOrEqual(6);
    } else {
      expect(make.y - edit.y - edit.height, at).toBeGreaterThanOrEqual(6);
      expect(Math.abs(make.x - edit.x), at).toBeLessThan(1);
    }
  }
});

test("the admin's email field shows a whole address on a small phone, at the larger text too", { tag: '@core' }, async ({ page }) => {
  const admin = { ...ME, role: 'ADMIN' };
  await signedIn(page, ({ path }) => {
    if (path === '/api/v1/auth/refresh') return { json: { accessToken: 'a', accessExpiresAt: '2030-01-01T00:00:00Z', refreshToken: 'r', user: admin } };
    if (path === '/api/v1/me') return { json: { ...admin, defaultHikeVisibility: 'FRIENDS', searchable: true, friendsIntroSeen: true, verified: true } };
    if (/^\/api\/v1\/admin\//.test(path)) return { json: [] };
    return undefined;
  });
  await page.addInitScript((user) => {
    const kept = JSON.parse(localStorage.getItem('kaapspoor.session')!);
    localStorage.setItem('kaapspoor.session', JSON.stringify({ ...kept, user }));
  }, admin);
  await page.goto('admin');
  const field = page.getByLabel('Email');
  await field.fill('sam@example.org');
  for (const scale of ['1', '1.25']) {
    await textScale(page, scale);
    expect(await field.evaluate((el) => el.scrollWidth - el.clientWidth), `text at ${scale}`).toBeLessThanOrEqual(0);
  }
});

test('the menu is plain rows under a small heading, with counts from the phone alone, and scrolls where it is too tall', { tag: '@core' }, async ({ context, page }) => {
  const calls = await signedIn(page, ({ method, path }) => {
    if (method === 'GET' && path === '/api/v1/hikes') {
      return { json: { hikes: [1, 2, 3].map((n) => ownHike(`00000000-0000-4000-8000-0000000000a${n}`, `Hike ${n}`)), next: 1, hasMore: false } };
    }
    if (method === 'GET' && path === '/api/v1/tracks') return { json: { tracks: [], next: 1, hasMore: false } };
    if (method === 'GET' && path === '/api/v1/visits') {
      const visits = ['kings-blockhouse', 'devils-peak'].map((place, n) => ({
        id: `00000000-0000-4000-8000-0000000000b${n}`, landmarkId: `cape-town/${place}`, hikeId: null, visitedOn: '2019', description: '',
        visibility: 'PRIVATE', updatedAt: '2026-07-14T09:10:00Z', deleted: false
      }));
      return { json: { visits, next: 1, hasMore: false } };
    }
    return undefined;
  });
  await page.goto('');
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  // The last thing the app asks for as it syncs: after it, any request would be the menu's.
  await expect.poll(() => calls.includes('GET /api/v1/route-notes'), { timeout: 15_000 }).toBe(true);
  await page.waitForLoadState('networkidle');

  // Opened with no signal: the counts are there, and nothing was asked for.
  await context.setOffline(true);
  const asked: string[] = [];
  page.on('request', (r) => { if (/\/(api|data)\//.test(r.url())) asked.push(r.url()); });
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const hikes = page.getByRole('menuitem', { name: 'Your hikes, 3', exact: true });
  await expect(hikes).toBeVisible();
  await expect(page.getByRole('menuitem', { name: "Places you've been, 2", exact: true })).toBeVisible();

  const menu = page.getByRole('menu');
  const heading = await menu.getByText('Your record').evaluate((el) => {
    const s = getComputedStyle(el);
    return { transform: s.textTransform, weight: s.fontWeight, spacing: parseFloat(s.letterSpacing) / parseFloat(s.fontSize) };
  });
  expect(heading).toMatchObject({ transform: 'uppercase', weight: '600' });
  expect(heading.spacing).toBeCloseTo(0.05);

  for (const scale of ['1', '1.25']) {
    await textScale(page, scale);
    const inside = await menu.evaluate((m) => ({
      ruled: [...m.querySelectorAll('*')].filter((el) => {
        const s = getComputedStyle(el);
        return parseFloat(s.borderTopWidth) + parseFloat(s.borderBottomWidth) > 0;
      }).length,
      low: [...m.querySelectorAll('[role^="menuitem"]')].filter((el) => el.getBoundingClientRect().height < 48).length,
      wide: m.scrollWidth - m.clientWidth,
      tall: m.scrollHeight > m.clientHeight,
      onScreen: m.getBoundingClientRect().bottom <= innerHeight
    }));
    expect(inside, `text at ${scale}`).toEqual({ ruled: 0, low: 0, wide: 0, tall: true, onScreen: true });
    // The count ends the row, on the name's own line.
    const [row, count] = await hikes.evaluate((el) => [el, el.querySelector('.hint')!].map((x) => x.getBoundingClientRect().toJSON()));
    expect(row.right - count.right, `text at ${scale}`).toBeLessThan(16);
    expect(Math.abs((row.top + row.bottom) / 2 - (count.top + count.bottom) / 2), `text at ${scale}`).toBeLessThan(2);
  }
  // The last row can be reached.
  const last = menu.getByRole('menuitem').last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport({ ratio: 0.98 });
  expect(asked).toEqual([]);
});
