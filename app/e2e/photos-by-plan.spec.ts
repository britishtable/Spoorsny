import { test, expect } from '@playwright/test';
import { phonePhoto } from './phone-photo';
import { ME, ownHike, SAM, signedIn } from './friends-fixtures';

const HIKE = '00000000-0000-4000-8000-0000000000a1';
const STORAGE = 'https://storage.test';
const LIMITS = { free: { photosPerHike: 20, photoBytes: 500_000_000 }, premium: { photosPerHike: 100, photoBytes: 5_000_000_000 } };
/** The account's Premium as the server answers it. */
const answer = (over: Record<string, unknown> = {}) => ({
  premium: false, until: null, periodEnd: null, state: null, plan: null, source: null, willRenew: false, trial: false, graceEndsAt: null,
  canBuy: true, playAvailable: true, testerPrice: false, foundingTester: false, trialAvailable: true, freeRegionGroup: null,
  freeRegionChangeFrom: null, regionLimit: true, endedAt: null, limits: LIMITS.free, asOf: new Date().toISOString(), ...over
});
const later = () => new Date(Date.now() + 30 * 86_400_000).toISOString();
const paid = (over: Record<string, unknown> = {}) => answer({
  premium: true, until: later(), periodEnd: later(), state: 'ACTIVE', plan: 'YEARLY', source: 'PLAY', willRenew: true, canBuy: false,
  limits: LIMITS.premium, supporterBadge: true, ...over
});
const photo = (n: number) => ({
  id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`, hikeId: HIKE, visitId: null, description: '', takenAt: null, pin: null,
  pinAlongM: null, width: 16, height: 12, fullBytes: 100, thumbBytes: 10, updatedAt: '2026-07-14T09:10:00Z', deleted: false, revision: n
});

test.describe('What Premium changes for photos', () => {
  test('at the free limit the hike says what Premium allows, and a photo waiting for room goes up once there is Premium', { tag: '@core' }, async ({ page }) => {
    // 19 on the account as this device knows it, and one more that went on from another phone meanwhile.
    const account = { premium: answer({ premiumLimits: LIMITS.premium }) };
    const recorded: string[] = [];
    await page.route(`${STORAGE}/**`, (route) => route.fulfill({
      status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'PUT' }
    }));
    await signedIn(page, ({ method, path, query, body }) => {
      if (path === '/api/v1/me') {
        return { json: { ...ME, defaultHikeVisibility: 'FRIENDS', searchable: true, friendsIntroSeen: true, verified: true, photoBytes: 1000, photosPerHike: account.premium.limits.photosPerHike } };
      }
      if (path === '/api/v1/me/premium') return { json: account.premium };
      if (method === 'GET' && path === '/api/v2/hikes') return { json: { hikes: [ownHike(HIKE, 'Platteklip in the wind')], next: 1, hasMore: false } };
      if (method === 'GET' && path === '/api/v1/photos') {
        return { json: { photos: query.get('since') === '0' ? Array.from({ length: 19 }, (_, i) => photo(i + 1)) : [], next: 19, hasMore: false } };
      }
      const [, id, upload] = /^\/api\/v1\/photos\/([^/]+)(\/upload)?$/.exec(path) ?? [];
      if (id && upload) {
        if (!account.premium.premium) {
          return { status: 409, json: { status: 409, detail: "You've added 20 photos, the most for a hike.", limit: 'HIKE', premiumAllows: 100 } };
        }
        const link = { url: `${STORAGE}/${id}`, headers: { 'Content-Type': 'image/jpeg' }, expiresAt: later() };
        return { json: { full: link, thumb: link } };
      }
      if (id && method === 'PUT') {
        recorded.push(id);
        return { json: { ...photo(50), ...(body as object), id, revision: 50 } };
      }
      return undefined;
    });

    await page.goto(`hike?id=${HIKE}`);
    const photos = page.getByRole('region', { name: 'Photos' });
    await expect(photos.getByText('1 more can be added.')).toBeVisible();
    await expect(photos.getByText(/Premium/)).toHaveCount(0);
    await photos.getByLabel('Add photos').setInputFiles({ name: 'summit.jpg', mimeType: 'image/jpeg', buffer: await phonePhoto(page) });

    await expect(photos.getByText('20 photos on this hike. Premium allows 100.')).toBeVisible();
    await expect(photos.getByRole('link', { name: 'See Premium' })).toHaveAttribute('href', /\/premium$/);
    await expect(photos.getByText('Waiting for room')).toBeVisible();
    await expect(photos.getByLabel('Add photos')).toHaveCount(0);
    expect(recorded).toEqual([]);

    // Premium is bought: heard of when the page opens again, and the photo that waited goes up.
    account.premium = paid();
    await page.reload();
    await expect.poll(() => recorded.length, { timeout: 20_000 }).toBe(1);
    await expect(photos.getByText('80 more can be added.')).toBeVisible();
    await expect(photos.getByText(/Waiting|Premium/)).toHaveCount(0);
  });

  test('a supporter has a mark beside the name, and a switch to hide it', { tag: '@core' }, async ({ page }) => {
    const shown: boolean[] = [];
    const friend = { ...SAM, supporter: true };
    await signedIn(page, ({ path, body }) => {
      if (path === '/api/v1/me/premium') return { json: paid() };
      if (path === '/api/v1/me/premium/supporter-badge') {
        const { show } = body as { show: boolean };
        shown.push(show);
        return { json: paid({ supporterBadge: show }) };
      }
      if (path === '/api/v1/friends') return { json: { friends: [friend], incoming: [], outgoing: [] } };
      if (path === `/api/v1/people/${SAM.id}/profile`) {
        return { json: { person: friend, mine: false, places: [], stats: { hikes: 0, distanceM: 0, ascentM: 0, placesTotal: 0, placesThisYear: 0 } } };
      }
      if (path === `/api/v1/people/${SAM.id}/hikes`) return { json: { hikes: [], next: null } };
      return undefined;
    });

    await page.goto(`profile?id=${SAM.id}`);
    await expect(page.getByRole('heading', { level: 1, name: SAM.displayName })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Supporter' })).toBeVisible();

    await page.goto('settings');
    const badge = page.getByRole('switch', { name: 'Show a supporter badge beside my name' });
    await expect(badge).toBeChecked();
    await badge.click();
    await expect(badge).not.toBeChecked();
    expect(shown).toEqual([false]);
  });
});
