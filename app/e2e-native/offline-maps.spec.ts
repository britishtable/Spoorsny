import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fakePhone } from './fake-phone';

/**
 * Downloaded maps in the Android app and the offline-region limit: one region without Premium, every one with
 * it, and after Premium ends the others paused and never deleted. The maps are four small files a region, kept
 * in the browser's own storage by the web half of the phone's file plugin.
 */
test.use({ viewport: { width: 360, height: 740 }, hasTouch: true });

const DAY = 86_400_000;
const MB = 46_000_000;
const NAMES = ['trails', 'contours', 'hillshade', 'terrain'];
const USER = { id: '7b0f0f0e-0000-4000-8000-000000000001', displayName: 'Thandi', initials: 'T', role: 'USER' };
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const iso = (ms: number) => new Date(ms).toISOString();
const day = (ms: number) => new Intl.DateTimeFormat('en-ZA', { day: 'numeric', month: 'long', timeZone: 'Africa/Johannesburg' }).format(ms);

/** The regions of the build, each cut down to four files of four bytes. */
const LIST = {
  regions: (JSON.parse(readFileSync('src/lib/map/tile-regions.json', 'utf8')) as { regions: { id: string; files: { name: string; sha256: string }[] }[] })
    .regions.map((r) => ({ ...r, bytes: MB, files: r.files.map((f) => ({ ...f, bytes: 4 })) }))
};

/** What the server says of Premium; a test changes it as it goes. */
interface Server { premium: Record<string, unknown>; freeRegion: string[]; downloads: string[] }

/** The app, signed in, with a server that answers. */
async function phone(page: Page, premium: Record<string, unknown>): Promise<Server> {
  const server: Server = { premium, freeRegion: [], downloads: [] };
  await fakePhone(page);
  await page.route('**/data/tile-regions.json', (route) => route.fulfill({ json: LIST, headers: CORS }));
  await page.route('https://tiles.spoorsny.app/**', (route) => {
    // The map reads parts of an archive; a download takes the whole file.
    if (route.request().headers().range) return route.abort();
    server.downloads.push(new URL(route.request().url()).pathname);
    return route.fulfill({ body: 'maps', headers: CORS });
  });
  await page.route('http://127.0.0.1:9/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const answer = () => route.fulfill({
      headers: CORS,
      json: {
        premium: false, until: null, periodEnd: null, state: null, plan: null, source: null, willRenew: false, trial: false,
        graceEndsAt: null, endedAt: null, canBuy: true, playAvailable: true, testerPrice: false, foundingTester: false,
        trialAvailable: false, freeRegionGroup: null, freeRegionChangeFrom: null, regionLimit: true,
        limits: { photosPerHike: 20, photoBytes: 500_000_000 }, asOf: iso(Date.now()), ...server.premium
      }
    });
    if (path === '/api/v1/me/premium') return answer();
    if (path === '/api/v1/me/premium/free-region') {
      const { group } = route.request().postDataJSON() as { group: string };
      server.freeRegion.push(group);
      server.premium = { ...server.premium, freeRegionGroup: group, freeRegionChangeFrom: iso(Date.now() + 30 * DAY) };
      return answer();
    }
    if (path === '/api/v1/me') return route.fulfill({ json: { ...USER, email: 'thandi@example.com', verified: true }, headers: CORS });
    return route.fulfill({ status: 404, json: {}, headers: CORS });
  });
  await page.addInitScript(([user, until]) => {
    // A sign-in from before the secure store is taken over at each start.
    localStorage.setItem('kaapspoor.session', JSON.stringify({ accessToken: 'a', accessExpiresAt: until, refreshToken: 'r', user }));
    Object.defineProperty(navigator, 'connection', { value: { type: 'wifi', addEventListener() {}, removeEventListener() {} } });
  }, [USER, iso(Date.now() + 30 * DAY)] as const);
  return server;
}

const row = (page: Page, region: string) => page.locator(`[data-region="${region}"]`);
async function openSettings(page: Page): Promise<void> {
  const heard = page.waitForResponse((r) => r.url().endsWith('/me/premium') && r.request().method() === 'GET');
  await page.goto('settings');
  await heard;
  await expect(row(page, 'cederberg').getByText('Checking…')).toHaveCount(0);
}
async function download(page: Page, region: string): Promise<void> {
  await row(page, region).getByRole('button', { name: 'Download (46 MB)' }).click();
  await expect(row(page, region).getByText('On this phone · 46 MB')).toBeVisible();
}
/** The map files of a region as the phone's storage holds them. */
const files = (page: Page, region: string) => page.evaluate((dir) => new Promise<string[]>((done, fail) => {
  const open = indexedDB.open('Disc');
  open.onerror = () => fail(open.error);
  open.onsuccess = () => {
    const keys = open.result.transaction('FileStorage').objectStore('FileStorage').getAllKeys();
    keys.onsuccess = () => {
      open.result.close();
      done((keys.result as string[]).filter((k) => k.includes(`${dir}/`) && k.endsWith('.pmtiles')).map((k) => k.split('/').pop()!.replace('.pmtiles', '')));
    };
  };
}), `packs/map-${region}`);

test("a free hiker's second region opens the sheet and downloads nothing, until it is made the free map @core", async ({ page }) => {
  const server = await phone(page, {});
  await openSettings(page);
  // The first is the free map, with no question asked.
  await download(page, 'cape-town');
  await expect.poll(() => server.freeRegion).toEqual(['cape-town']);
  // Chosen long enough ago to be changed.
  server.premium = { freeRegionGroup: 'cape-town', freeRegionChangeFrom: iso(Date.now() - DAY) };
  await openSettings(page);
  server.downloads.length = 0;

  const get = row(page, 'cederberg').getByRole('button', { name: 'Download (46 MB)' });
  await get.click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('Your free offline map is Cape Town. Premium keeps every region on your phone.')).toBeVisible();
  await expect(sheet.getByRole('link', { name: 'See Premium' })).toHaveAttribute('href', /\/premium$/);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(get).toBeFocused();
  expect(server.downloads).toEqual([]);
  expect(await files(page, 'cederberg')).toEqual([]);

  await get.click();
  await sheet.getByRole('button', { name: 'Make the Cederberg my free map' }).click();
  await expect(sheet.getByText(`Make the Cederberg your free offline map? The Cape Town map will be paused on this phone. You can change again after ${day(Date.now() + 30 * DAY)}.`)).toBeVisible();
  expect(server.freeRegion).toEqual(['cape-town']);
  await sheet.getByRole('button', { name: 'Change', exact: true }).click();
  await expect(row(page, 'cederberg').getByText('On this phone · 46 MB')).toBeVisible();
  await expect(row(page, 'cape-town').getByText('Paused · on this phone, 46 MB')).toBeVisible();
  expect((await files(page, 'cape-town')).sort()).toEqual([...NAMES].sort());
});

test('with Premium a second region downloads, and 7 days after it ends that map is paused with its files still there @core', async ({ page }) => {
  test.setTimeout(90_000);
  const server = await phone(page, { premium: true, freeRegionGroup: 'cape-town' });
  await openSettings(page);
  await download(page, 'cape-town');
  await download(page, 'cederberg');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // It ended yesterday: everything still works, and the page says until when.
  const ended = Date.now() - DAY;
  server.premium = { freeRegionGroup: 'cape-town', endedAt: iso(ended), state: 'EXPIRED' };
  await openSettings(page);
  const main = page.getByRole('main');
  await expect(main.getByText(`Premium ended on ${day(ended)}. These maps stay on this phone until ${day(ended + 7 * DAY)}.`)).toBeVisible();
  await expect(row(page, 'cederberg').getByText('On this phone · 46 MB')).toBeVisible();
  const notice = page.getByTestId('banners').getByText(/^Premium ended on/);
  await expect(notice).toBeVisible();

  // Past the 7 days, by the server's clock.
  server.premium = { ...server.premium, asOf: iso(ended + 8 * DAY) };
  await openSettings(page);
  await expect(row(page, 'cederberg').getByText('Paused · on this phone, 46 MB')).toBeVisible();
  await expect(row(page, 'cederberg').getByRole('button')).toHaveText(['Delete']);
  await expect(row(page, 'cape-town').getByText('On this phone · 46 MB')).toBeVisible();
  expect((await files(page, 'cederberg')).sort()).toEqual([...NAMES].sort());
  await row(page, 'cederberg').scrollIntoViewIfNeeded();
  // Said once.
  await expect(notice).toHaveCount(0);

  // With no signal, the map of a paused region says why it is not there.
  await page.evaluate(() => localStorage.setItem('kaapspoor.region', 'cederberg'));
  // All of the app is on a phone; here its parts come over the network, so they are let in first.
  await page.goto('', { waitUntil: 'networkidle' });
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 45_000 });
  await page.context().setOffline(true);
  await expect(page.getByText('It is paused because Premium ended.')).toBeVisible();
  await page.context().setOffline(false);

  // Subscribed again: in use at once, with nothing downloaded.
  server.downloads.length = 0;
  server.premium = { premium: true, freeRegionGroup: 'cape-town' };
  await openSettings(page);
  await expect(row(page, 'cederberg').getByText('On this phone · 46 MB')).toBeVisible();
  expect(server.downloads).toEqual([]);
});

test('before a hike, a map beyond the free one is not offered, and the hike starts all the same', async ({ page }) => {
  await phone(page, { freeRegionGroup: 'cederberg' });
  await page.goto('route/table-mountain--newlands-east--skeleton-gorge', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Start hike' }).click();
  const sheet = page.getByRole('dialog', { name: 'Start hike' });
  await expect(sheet.getByText("This region's map is not on this phone. Offline maps beyond your free one are part of Premium.")).toBeVisible();
  await expect(sheet.getByRole('link', { name: 'See Premium' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Download' })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Start', exact: true }).click();
  await expect(page.getByRole('button', { name: 'End hike' }).first()).toBeVisible();
});

test('with no free map ever chosen, asks once which to keep after the 7 days', async ({ page }) => {
  const server = await phone(page, { premium: true });
  await openSettings(page);
  await download(page, 'cape-town');
  await download(page, 'cederberg');
  const ended = Date.now() - DAY;
  server.premium = { endedAt: iso(ended), state: 'EXPIRED' };
  await openSettings(page);
  await expect(page.getByRole('main').getByText(/^Premium ended on/)).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  server.premium = { ...server.premium, asOf: iso(ended + 8 * DAY) };
  await openSettings(page);
  const sheet = page.getByRole('dialog', { name: 'Which map do you want to keep?' });
  // The one the map was last on.
  await expect(sheet.getByRole('radio', { name: 'Cape Town' })).toBeChecked();
  await sheet.getByRole('radio', { name: 'The Cederberg' }).check();
  await sheet.getByRole('button', { name: 'Keep this map' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(row(page, 'cape-town').getByText('Paused · on this phone, 46 MB')).toBeVisible();
  await expect(row(page, 'cederberg').getByText('On this phone · 46 MB')).toBeVisible();
  expect(server.freeRegion).toEqual(['cederberg']);
  await openSettings(page);
  await expect(sheet).toHaveCount(0);
});
