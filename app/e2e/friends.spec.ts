import { test, expect, type Page } from '@playwright/test';
import { JPEG, SAM, listed, photo, serveApi, signedIn, type Handler } from './friends-fixtures';

type MapHandle = { __maplibreMap?: import('maplibre-gl').Map };

const HIKE = '00000000-0000-4000-8000-0000000000a1';
const PHOTO = '00000000-0000-4000-8000-0000000000b1';
// A line on Table Mountain's front face, as the server sends it: already without its hidden ends.
const LINE: [number, number][][] = [[[18.4100, -33.9540], [18.4070, -33.9560], [18.4040, -33.9580], [18.4020, -33.9600]]];

const shared = {
  ...listed(HIKE, 'Platteklip in the wind'),
  description: 'Up Platteklip with the south-easter behind us.',
  review: { difficulty: 'HARD', enjoyment: 5, note: 'Start early.' },
  line: LINE,
  bbox: [18.402, -33.96, 18.41, -33.954],
  photos: [photo(PHOTO, 'The top of the gorge', [18.407, -33.956])],
  mine: false,
  endsHidden: true
};
delete (shared as Record<string, unknown>).photoCount;
delete (shared as Record<string, unknown>).firstPhotos;

/** Sam is a friend, with one hike shared. */
const withSam: Handler = ({ method, path }) => {
  if (path === '/api/v1/friends') return { json: { friends: [SAM], incoming: [], outgoing: [] } };
  if (path === '/api/v1/friends/hikes') {
    return { json: { hikes: [listed(HIKE, 'Platteklip in the wind', { photoCount: 1, firstPhotos: shared.photos })], next: null } };
  }
  if (path === `/api/v1/hikes/${HIKE}/shared`) return { json: shared };
  if (method === 'GET' && path === `/api/v1/photos/${PHOTO}/file`) return { json: { url: JPEG, headers: {}, expiresAt: '2030-01-01T00:00:00Z' } };
  return undefined;
};

/** The small map has drawn the line it was given: its source is there and loaded. Safe in a hidden tab. */
async function lineOnMap(page: Page): Promise<number[][][] | null> {
  return page.evaluate(() => {
    const map = (document.querySelector('[data-testid="locator-map"]') as unknown as MapHandle | null)?.__maplibreMap;
    const source = map?.getSource('summary-track') as { serialize(): { data: GeoJSON.Feature<GeoJSON.MultiLineString> } } | undefined;
    if (!map || !source || !map.isSourceLoaded('summary-track')) return null;
    return source.serialize().data.geometry.coordinates;
  });
}

test.describe('Friends', () => {
  test('a friend request that was accepted is news on the People tab that leads to their profile, and stays listed', { tag: '@core' }, async ({ page }) => {
    let seen = false;
    await signedIn(page, ({ method, path }) => {
      if (path === '/api/v1/friends') return { json: { friends: [SAM], incoming: [], outgoing: [] } };
      if (path === '/api/v1/activity/friends') return { json: { answers: [], accepted: [{ person: SAM, seen }] } };
      if (method === 'POST' && path === `/api/v1/activity/accepted/${SAM.id}/seen`) { seen = true; return { status: 204 }; }
      if (path === `/api/v1/people/${SAM.id}/profile`) {
        return { json: { person: SAM, mine: false, places: [], stats: { hikes: 0, distanceM: 0, ascentM: 0, placesTotal: 0, placesThisYear: 0 } } };
      }
      return undefined;
    });
    await page.goto('friends?tab=hikes');
    await page.getByRole('tab', { name: 'People, 1 request accepted' }).click();
    expect(seen).toBe(false);
    await page.getByRole('list', { name: 'New: accepted your request' }).getByRole('link', { name: 'Sam accepted your friend request' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Sam van Wyk' })).toBeVisible();
    await expect.poll(() => seen).toBe(true);

    await page.goto('friends?tab=people');
    await expect(page.getByRole('list', { name: 'Accepted your request earlier' }).getByRole('link')).toHaveAttribute('href', new RegExp(`profile\\?id=${SAM.id}$`));
    await expect(page.getByRole('list', { name: 'New: accepted your request' })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'People', exact: true })).toBeVisible();
  });

  test("the Hikes tab shows a friend's hike as a post, and opening it shows the line, the figures and a photo", { tag: '@core' }, async ({ page }) => {
    const calls = await signedIn(page, withSam);
    await page.goto('friends');

    await expect(page.getByRole('tab', { name: 'Hikes' })).toHaveAttribute('aria-selected', 'true');
    const row = page.getByRole('link', { name: /Platteklip in the wind/ });
    await expect(page.getByRole('link', { name: 'Sam van Wyk' })).toHaveAttribute('href', /profile\?id=/);
    const post = page.getByRole('list', { name: "Friends' hikes" }).getByRole('listitem');
    await expect(post.getByText('14 July 2026', { exact: true })).toBeVisible();
    for (const [value, label] of [['12.4 km', 'Distance'], ['860 m', 'Climb'], ['4 h 10', 'Time']]) {
      await expect(row.locator('.figure').filter({ hasText: label })).toContainText(value);
    }
    const picture = post.getByRole('img', { name: 'The top of the gorge' });
    await expect(picture).toBeVisible();
    await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(16);

    await row.click();
    await expect(page).toHaveURL(new RegExp(`friends/hike\\?id=${HIKE}$`));
    await expect(page.getByRole('heading', { level: 1, name: 'Platteklip in the wind' })).toBeVisible();
    await expect(page.getByText('Sam van Wyk · 14 July 2026')).toBeVisible();
    await expect(page.getByText('Up Platteklip with the south-easter behind us.')).toBeVisible();
    await expect(page.locator('.chips li').filter({ hasText: 'Distance' })).toContainText('12.4 km');
    await expect(page.getByRole('heading', { name: "Sam's review" })).toBeVisible();

    // The map: a canvas, with the line as the server sent it and nothing added to it.
    await expect(page.locator('[data-testid="locator-map"] canvas')).toBeAttached({ timeout: 30_000 });
    await expect.poll(() => lineOnMap(page), { timeout: 30_000 }).toEqual(LINE);
    // No coordinates are written out under a friend's line.
    await expect(page.getByRole('button', { name: 'Copy position' })).toHaveCount(0);

    // The photo opens from its thumbnail, read-only.
    await page.getByRole('button', { name: 'The top of the gorge' }).click();
    const viewer = page.getByRole('dialog', { name: 'Photo' });
    await expect(viewer.getByText('Photo 1 of 1')).toBeVisible();
    await expect(viewer.getByText('The top of the gorge')).toBeVisible();
    await expect(viewer.getByText('Pinned on the line')).toBeVisible();
    await expect(viewer.getByRole('textbox')).toHaveCount(0);
    await expect(viewer.getByRole('button', { name: 'Report photo' })).toBeVisible();
    await expect.poll(() => viewer.locator('.stage img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(16);
    expect(calls).toContain(`GET /api/v1/photos/${PHOTO}/file`);
    await viewer.getByRole('button', { name: 'Close' }).click();
    await expect(viewer).toHaveCount(0);

    // Nothing of the friend's hike was kept on the device.
    const kept = await page.evaluate(() =>
      Object.entries(localStorage)
        .filter(([k, v]) => k !== 'kaapspoor.session' && /Platteklip in the wind|Sam van Wyk|south-easter behind us|top of the gorge/.test(v))
        .map(([k]) => k));
    expect(kept).toEqual([]);
  });

  test.describe('the pictures of a post', () => {
    test.use({ viewport: { width: 412, height: 780 }, hasTouch: true });
    const picture = (n: number) => ({ ...photo(`00000000-0000-4000-8000-0000000000c${n}`, `Picture ${n}`, null), thumbUrl: `https://media.test/thumb/${n}` });
    const FAR = '00000000-0000-4000-8000-0000000000a9';

    /** Sam's post with three of its five pictures, and another far below it. Full files: 2 is refused, 3 is broken. */
    async function open(page: Page): Promise<string[]> {
      await page.route('https://media.test/**', (route) => {
        const at = new URL(route.request().url()).pathname;
        return at === '/full/3' ? route.abort() : route.fulfill({ contentType: 'image/jpeg', body: Buffer.from(JPEG.split(',')[1], 'base64') });
      });
      const calls = await signedIn(page, (at) => {
        if (at.path === '/api/v1/friends/hikes') {
          return { json: { hikes: [
            listed(HIKE, 'Platteklip in the wind', { photoCount: 5, firstPhotos: [picture(1), picture(2), picture(3)] }),
            ...['a5', 'a6', 'a7', 'a8'].map((n) => listed(`00000000-0000-4000-8000-0000000000${n}`, `Loop ${n}`)),
            listed(FAR, 'Kasteelspoort', { photoCount: 1, firstPhotos: [picture(4)] })
          ], next: null } };
        }
        const file = /\/photos\/[^/]+c(\d)\/file$/.exec(at.path);
        if (file) return file[1] === '2' ? { status: 404, json: { detail: 'Not found' } } : { json: { url: `https://media.test/full/${file[1]}`, headers: {}, expiresAt: '2030-01-01T00:00:00Z' } };
        return withSam(at);
      });
      await page.goto('friends');
      await expect(page.getByRole('img', { name: 'Picture 1' })).toBeVisible();
      return calls;
    }
    const strip = (page: Page) => page.getByRole('group', { name: 'Photos' }).first();
    const showing = (page: Page) => strip(page).evaluate((s) => s.scrollLeft / s.clientWidth);

    test('reach both edges of a phone, and show the first in full once the post is in view and the rest once swiped, or the small ones if those fail', { tag: '@core' }, async ({ page }) => {
      const calls = await open(page);
      expect(await strip(page).evaluate((s) => { const b = s.getBoundingClientRect(); return [b.left, b.width, Math.round(b.height)]; })).toEqual([0, 412, 309]);
      const src = (n: number) => page.getByRole('img', { name: `Picture ${n}` }).getAttribute('src');
      await strip(page).scrollIntoViewIfNeeded();
      await expect.poll(() => src(1)).toBe('https://media.test/full/1');
      const asked = (n: number) => calls.filter((c) => c.endsWith(`c${n}/file`)).length;
      expect([asked(1), asked(2), asked(3)]).toEqual([1, 0, 0]);
      await strip(page).focus();
      await page.keyboard.press('ArrowRight');
      await expect.poll(() => [asked(1), asked(2), asked(3)]).toEqual([1, 1, 1]);
      expect([await src(2), await src(3), await src(4)]).toEqual([2, 3, 4].map((n) => `https://media.test/thumb/${n}`));
      expect(asked(4)).toBe(0);
      await page.getByRole('img', { name: 'Picture 4' }).scrollIntoViewIfNeeded();
      await expect.poll(() => src(4)).toBe('https://media.test/full/4');
    });

    test('swipe sideways without opening the hike; a tap on one opens it', { tag: '@core' }, async ({ page }) => {
      await open(page);
      await strip(page).scrollIntoViewIfNeeded();
      const box = (await strip(page).boundingBox())!;
      const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const cdp = await page.context().newCDPSession(page);
      const finger = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number) =>
        cdp.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: middle.y }] });
      await finger('touchStart', middle.x + 120);
      for (let i = 1; i <= 12; i++) await finger('touchMove', middle.x + 120 - i * 20);
      await page.waitForTimeout(300); // held still before it lifts: a flick's glide is not played here
      await finger('touchEnd');
      await expect.poll(() => showing(page)).toBe(1);
      // With a mouse, the strip follows the pointer in the same way.
      await page.mouse.move(middle.x, middle.y);
      await page.mouse.down();
      await page.mouse.move(middle.x - 180, middle.y, { steps: 6 });
      await page.mouse.up();
      await expect.poll(() => showing(page)).toBe(2);
      await expect(strip(page).getByText('+2')).toBeInViewport();
      await expect(page).toHaveURL(/\/friends$/);
      await page.touchscreen.tap(middle.x, middle.y);
      await expect(page).toHaveURL(new RegExp(`friends/hike\\?id=${HIKE}$`));
    });

    test('a tap in the row of dots opens the hike, as the rest of the post does', { tag: '@core' }, async ({ page }) => {
      await open(page);
      const dots = page.locator('.dots').first();
      await dots.scrollIntoViewIfNeeded();
      const box = (await dots.boundingBox())!;
      await page.touchscreen.tap(box.x + box.width / 4, box.y + box.height / 2);
      await expect(page).toHaveURL(new RegExp(`friends/hike\\?id=${HIKE}$`));
    });

    test('move with the arrow keys', { tag: '@core' }, async ({ page }) => {
      await open(page);
      await page.getByRole('link', { name: 'Sam van Wyk' }).first().focus();
      await page.keyboard.press('Tab');
      await expect(strip(page)).toBeFocused();
      // The ring is drawn over the picture, which would hide the strip's own.
      expect(await strip(page).evaluate((s) => getComputedStyle(s.parentElement!, '::after').borderTopWidth)).toBe('3px');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('ArrowRight');
      await expect.poll(() => showing(page)).toBe(2);
      await expect(page.locator('.dots').first().locator('span').nth(2)).toHaveClass(/\bon\b/);
      await page.keyboard.press('ArrowLeft');
      await expect.poll(() => showing(page)).toBe(1);
      await expect(page).toHaveURL(/\/friends$/);
    });

    /** Sam's hikes, each with the picture of its map: one with no photos, one with five, and one whose picture is gone. */
    async function openMaps(page: Page, routeFirst = false): Promise<string[]> {
      const asked: string[] = [];
      await page.route('https://media.test/**', (route) => {
        const at = new URL(route.request().url()).pathname;
        asked.push(at);
        return at === '/map/gone' ? route.fulfill({ status: 404 }) : route.fulfill({ contentType: 'image/jpeg', headers: { 'cache-control': 'no-store' }, body: Buffer.from(JPEG.split(',')[1], 'base64') });
      });
      const map = (n: string) => ({ url: `https://media.test/map/${n}?expires=1`, width: 960, height: 720 });
      await signedIn(page, (at) => {
        if (at.path === '/api/v1/friends/hikes') {
          return { json: { hikes: [
            listed(HIKE, 'Platteklip in the wind', { mapPicture: map('alone'), routeFirst: false }),
            listed(FAR, 'Kasteelspoort', { photoCount: 5, firstPhotos: [picture(1), picture(2), picture(3)], mapPicture: map('with'), routeFirst }),
            listed('00000000-0000-4000-8000-0000000000aa', 'Devil\'s Peak', { mapPicture: map('gone'), routeFirst: false })
          ], next: null } };
        }
        const file = /\/photos\/[^/]+c(\d)\/file$/.exec(at.path);
        if (file) return { json: { url: `https://media.test/full/${file[1]}`, headers: {}, expiresAt: '2030-01-01T00:00:00Z' } };
        return withSam(at);
      });
      await page.goto('friends');
      return asked;
    }
    const post = (page: Page, name: string) => page.getByRole('list', { name: "Friends' hikes" }).getByRole('listitem').filter({ hasText: name });

    test("a hike with no photos shows the picture of its map, and a tap on it opens the hike", { tag: '@core' }, async ({ page }) => {
      const asked = await openMaps(page);
      const map = post(page, 'Platteklip').getByRole('img', { name: 'Map of the hike' });
      await expect.poll(() => map.evaluate((i: HTMLImageElement) => [i.naturalWidth, getComputedStyle(i).opacity])).toEqual([16, '1']);
      expect(await map.evaluate((i) => { const b = i.getBoundingClientRect(); return [b.left, b.width, Math.round(b.height)]; })).toEqual([0, 412, 309]);
      expect(asked.filter((a) => a === '/map/alone')).toHaveLength(1);
      await map.tap();
      await expect(page).toHaveURL(new RegExp(`friends/hike\\?id=${HIKE}$`));
    });

    test('with photos the map comes last with its own dot, and is fetched once swiped; one gone from the server leaves nothing', { tag: '@core' }, async ({ page }) => {
      const asked = await openMaps(page);
      const with5 = post(page, 'Kasteelspoort');
      await with5.scrollIntoViewIfNeeded();
      await expect(with5.getByRole('img')).toHaveCount(4);
      await expect(with5.getByRole('img').last()).toHaveAttribute('alt', 'Map of the hike');
      await expect(with5.locator('.dots span')).toHaveCount(4);
      await expect.poll(() => asked.includes('/full/1')).toBe(true);
      expect(asked).not.toContain('/map/with');
      await with5.getByRole('group').focus();
      for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
      await expect.poll(() => asked.includes('/map/with')).toBe(true);
      await expect.poll(() => with5.getByRole('group').evaluate((s) => s.scrollLeft / s.clientWidth)).toBe(3);
      await expect(with5.getByText('+2')).not.toBeInViewport();
      const gone = post(page, 'Peak');
      await gone.scrollIntoViewIfNeeded();
      await expect.poll(() => asked.includes('/map/gone')).toBe(true);
      await expect(gone.getByRole('img', { name: 'Map of the hike' })).toHaveCount(0);
      await expect(gone.locator('.pictures')).toHaveCount(0);
    });

    test('the map leads when the walker put the route first', async ({ page }) => {
      const asked = await openMaps(page, true);
      const with5 = post(page, 'Kasteelspoort');
      await with5.scrollIntoViewIfNeeded();
      await expect(with5.getByRole('img').first()).toHaveAttribute('alt', 'Map of the hike');
      await expect.poll(() => asked.includes('/map/with')).toBe(true);
      expect(asked).not.toContain('/full/1');
    });
  });

  test('People: a search finds someone, and Add friend becomes Request sent', { tag: '@core' }, async ({ page }) => {
    const zola = { id: '00000000-0000-4000-8000-000000000003', displayName: 'Zola Ndlovu', initials: 'ZN', mutualFriends: 2, relation: 'NONE' };
    let sent = false;
    const posted: unknown[] = [];
    await signedIn(page, ({ method, path, query, body }) => {
      if (path === '/api/v1/friends') {
        return { json: { friends: [], incoming: [], outgoing: sent ? [{ id: 'req-1', person: { ...zola, relation: 'REQUEST_SENT' }, sentAt: '2026-12-24T10:00:00Z' }] : [] } };
      }
      if (path === '/api/v1/people/search') return { json: (query.get('q') ?? '').toLowerCase().startsWith('zol') ? [zola] : [] };
      if (method === 'POST' && path === '/api/v1/friends/requests') {
        posted.push(body);
        sent = true;
        return { json: { ...zola, relation: 'REQUEST_SENT' } };
      }
      return undefined;
    });
    await page.goto('friends');

    // Nobody yet, so People opens.
    await expect(page.getByRole('tab', { name: 'People' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('heading', { name: 'Your friends' })).toBeVisible();
    await expect(page.getByText('No friends yet.')).toBeVisible();

    await page.getByRole('searchbox', { name: 'Search by name' }).fill('Zola');
    const results = page.getByRole('list', { name: 'Search results' });
    await expect(results.getByText('Zola Ndlovu')).toBeVisible();
    await expect(results.getByText('2 friends in common')).toBeVisible();
    await results.getByRole('button', { name: 'Add friend' }).click();
    await expect(results.getByRole('button', { name: 'Request sent' })).toBeDisabled();
    expect(posted).toEqual([{ userId: zola.id }]);
    await expect(page.getByRole('heading', { name: 'Waiting for an answer' })).toBeVisible();

    // The other tab, and back: the address keeps the choice.
    await page.getByRole('tab', { name: 'Hikes' }).click();
    await expect(page).toHaveURL(/friends\?tab=hikes$/);
    await expect(page.getByText('Add a friend to see their hikes.')).toBeVisible();
    await page.getByRole('button', { name: 'Add a friend' }).click();
    await expect(page).toHaveURL(/friends\?tab=people$/);
    await expect(page.getByRole('searchbox', { name: 'Search by name' })).toBeVisible();
  });

  test("a hike that isn't shared with the reader says it isn't available", async ({ page }) => {
    await signedIn(page, ({ path }) => (path.endsWith('/shared') ? { status: 404, json: { detail: "We couldn't find that hike." } } : undefined));
    await page.goto(`friends/hike?id=${HIKE}`);
    await expect(page.getByText("This hike isn't available. It may have been removed, or it isn't shared with you.")).toBeVisible();
    await expect(page.locator('[data-testid="locator-map"]')).toHaveCount(0);
  });

  test("a hike with no line to show draws its route's line, and does not say why", async ({ page }) => {
    const ROUTE = 'table-mountain--newlands-east--skeleton-gorge';
    await signedIn(page, ({ path }) =>
      path === `/api/v1/hikes/${HIKE}/shared`
        ? { json: { ...shared, title: '', routeId: ROUTE, line: null, bbox: null, photos: [] } }
        : undefined);
    await page.goto(`friends/hike?id=${HIKE}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Skeleton Gorge' })).toBeVisible();
    await expect(page.getByText("The route's line, not Sam's own track.")).toBeVisible();
    await expect(page.locator('[data-testid="locator-map"] canvas')).toBeAttached({ timeout: 30_000 });
    const drawn = () => page.evaluate(() => {
      const map = (document.querySelector('[data-testid="locator-map"]') as unknown as MapHandle | null)?.__maplibreMap;
      const get = (id: string) => (map?.getSource(id) as { serialize(): { data: GeoJSON.Feature<GeoJSON.LineString | GeoJSON.MultiLineString> } } | undefined)?.serialize().data.geometry.coordinates.length;
      return map && map.isSourceLoaded('summary-route') ? { route: get('summary-route') ?? 0, track: get('summary-track') ?? 0 } : null;
    });
    await expect.poll(async () => ((await drawn())?.route ?? 0) > 1, { timeout: 30_000 }).toBe(true);
    expect((await drawn())?.track).toBe(0);
  });

  test('Show more appends a second page', async ({ page }) => {
    await signedIn(page, ({ path, query }) => {
      if (path === '/api/v1/friends') return { json: { friends: [SAM], incoming: [], outgoing: [] } };
      if (path === '/api/v1/friends/hikes') {
        return query.get('before') === 'page-2'
          ? { json: { hikes: [listed('00000000-0000-4000-8000-0000000000a3', 'Kasteelspoort')], next: null } }
          : { json: { hikes: [listed('00000000-0000-4000-8000-0000000000a2', 'Skeleton Gorge')], next: 'page-2' } };
      }
      return undefined;
    });
    await page.goto('friends');
    const list = page.getByRole('list', { name: "Friends' hikes" });
    await expect(list.locator('a[href*="friends/hike"]')).toHaveCount(1);
    await page.getByRole('button', { name: 'Show more' }).click();
    await expect(list.locator('a[href*="friends/hike"]')).toHaveCount(2);
    await expect(list.locator('a[href*="friends/hike"]').nth(0)).toContainText('Skeleton Gorge');
    await expect(list.locator('a[href*="friends/hike"]').nth(1)).toContainText('Kasteelspoort');
    await expect(page.getByRole('button', { name: 'Show more' })).toHaveCount(0);
  });

  test('signed out, Friends says what it is for and leads to an account, and asks the server for nothing', { tag: '@core' }, async ({ page }) => {
    const calls = await serveApi(page);
    await page.goto('friends');
    await expect(page.getByRole('heading', { name: 'Hike with friends' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
    await expect(page.getByRole('tablist')).toHaveCount(0);
    expect(calls.filter((c) => c.includes('/friends'))).toEqual([]);
    await page.getByRole('link', { name: 'Create an account' }).click();
    await expect(page.getByRole('heading', { name: 'Create account' })).toBeVisible();
  });
});
