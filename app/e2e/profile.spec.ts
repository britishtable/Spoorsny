import { test, expect } from '@playwright/test';
import { JPEG, ME, SAM, listed, signedIn, type Handler } from './friends-fixtures';
import { phonePhoto } from './phone-photo';

const HIKE = '00000000-0000-4000-8000-0000000000a1';
const stats = { hikes: 12, distanceM: 143_400, ascentM: 9200, placesTotal: 0, placesThisYear: 0 };
const PROFILE = `/api/v1/people/${SAM.id}`;

/** Sam's profile, as a friend gets it: a picture and hikes, and no places, which are Sam's alone. */
const sams: Handler = ({ path }) => {
  if (path === '/api/v1/friends') return { json: { friends: [{ ...SAM, avatarUrl: JPEG }], incoming: [], outgoing: [] } };
  if (path === `${PROFILE}/profile`) return { json: { person: { ...SAM, avatarUrl: JPEG }, mine: false, stats, places: [] } };
  if (path === `${PROFILE}/hikes`) return { json: { hikes: [listed(HIKE, 'Platteklip in the wind')], next: null } };
  return undefined;
};

test.describe('Profiles', () => {
  test("a friend's profile shows their picture, figures and hikes", { tag: '@core' }, async ({ page }) => {
    await signedIn(page, sams);
    await page.goto('friends?tab=people');
    await page.getByRole('link', { name: 'Sam van Wyk' }).click();

    await expect(page).toHaveURL(new RegExp(`profile\\?id=${SAM.id}$`));
    await expect(page.getByRole('heading', { level: 1, name: 'Sam van Wyk' })).toBeVisible();
    const picture = page.locator('.top img');
    await expect(picture).toBeVisible();
    await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(16);
    await expect(page.getByRole('list', { name: 'Figures' }).getByRole('listitem'))
      .toHaveText(['12 hikes', '143 km recorded', '9,200 m climbed']);
    await expect(page.getByRole('link', { name: /Platteklip in the wind/ })).toHaveAttribute('href', new RegExp(`friends/hike\\?id=${HIKE}$`));
    // Nothing of someone else's is kept on the device.
    const kept = await page.evaluate(() => JSON.stringify({ ...localStorage }));
    expect(kept).not.toContain('Platteklip in the wind');
    expect(kept).not.toContain('Sam van Wyk');
  });

  test('your own profile, from the menu: who sees what, and your places by area', { tag: '@core' }, async ({ page }) => {
    await signedIn(page, ({ path, query }) => {
      if (path === `/api/v1/people/${ME.id}/profile`) {
        return { json: { person: { ...ME, mutualFriends: 0, relation: 'NONE', avatarUrl: null }, mine: true,
          stats: { ...stats, placesTotal: 31, placesThisYear: 7 }, places: [{ region: 'cape-town', been: 23, of: 131 }] } };
      }
      if (path === `/api/v1/people/${ME.id}/hikes`) return { json: { hikes: [], next: null } };
      if (path === `/api/v1/people/${ME.id}/places` && query.get('region') === 'cape-town') {
        return { json: [{ place: { landmarkId: 'x', name: "Maclear's Beacon", kind: 'peak', region: 'cape-town' }, times: 3 }] };
      }
      return undefined;
    });
    await page.goto('');
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Your profile' }).click();
    await expect(page.getByText(/^This is your profile\./)).toContainText('Only you can see your places.');
    await expect(page.getByText('31 places, 7 this year')).toBeVisible();
    await page.getByText('Cape Town: 23 of 131').click();
    await expect(page.getByText("Maclear's Beacon · 3 times")).toBeVisible();
  });

  test('a profile that is not there for you says so', async ({ page }) => {
    await signedIn(page);
    await page.goto(`profile?id=${SAM.id}`);
    await expect(page.getByText("This person isn't on Spoorsny, or their profile isn't available to you.")).toBeVisible();
  });

  test('choosing a picture uploads a small square copy without the original\'s details', { tag: '@core' }, async ({ page }) => {
    let set: string | null = null;
    let declared = 0;
    let sent: Buffer | null = null;
    await page.route('https://store.test/**', async (route) => {
      const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'PUT' };
      if (route.request().method() === 'PUT') sent = route.request().postDataBuffer();
      await route.fulfill({ status: 200, headers: cors });
    });
    await signedIn(page, ({ method, path, body }) => {
      if (path === '/api/v1/me/avatar/upload') {
        declared = (body as { bytes: number }).bytes;
        return { json: { url: 'https://store.test/picture', headers: { 'Content-Type': 'image/jpeg' }, expiresAt: '2030-01-01T00:00:00Z' } };
      }
      if (path === '/api/v1/me/avatar' && method === 'PUT') set = (body as { id: string }).id;
      if (path === '/api/v1/me' || path === '/api/v1/me/avatar') return { json: { ...ME, defaultHikeVisibility: 'FRIENDS', searchable: true, friendsIntroSeen: true, avatarUrl: set ? JPEG : null } };
      return undefined;
    });
    await page.goto('account');
    const original = await phonePhoto(page);
    expect(original.includes('Exif')).toBe(true);
    await page.getByLabel('Choose a picture').setInputFiles({ name: 'me.jpg', mimeType: 'image/jpeg', buffer: original });
    await expect(page.getByRole('button', { name: 'Remove picture' })).toBeVisible();
    await expect(page.locator('.picture img')).toBeVisible();

    const bytes = sent as unknown as Buffer;
    expect([...bytes.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect(bytes.includes('Exif')).toBe(false);
    expect(bytes.length).toBe(declared);
    expect(bytes.length).toBeLessThanOrEqual(300_000);
    const seen = await page.evaluate(async (b64) => {
      const img = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/jpeg' }));
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const g = c.getContext('2d')!;
      g.drawImage(img, 0, 0);
      const redder = (y: number) => { const [red, , blue] = g.getImageData(200, y, 1, 1).data; return red > blue; };
      return { width: img.width, height: img.height, top: redder(20), bottom: redder(380) };
    }, bytes.toString('base64'));
    // Square, and the right way up: red above blue.
    expect(seen).toEqual({ width: 400, height: 400, top: true, bottom: false });
  });
});
