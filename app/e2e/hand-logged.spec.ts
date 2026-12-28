import { test, expect } from '@playwright/test';
import { ME, SAM, listed, ownHike, signedIn } from './friends-fixtures';

/** Hikes logged by hand, with no recording: shared as the hiker chooses, and told apart from recorded ones. */
const HIKE = '00000000-0000-4000-8000-0000000000b1';
const ROUTE = 'table-mountain--newlands-east--skeleton-gorge';
const person = { ...ME, mutualFriends: 0, relation: 'NONE' };
const noFigures = { distanceM: null, ascentM: null, durationS: null };
const shared = (over: Record<string, unknown> = {}) => ({
  ...listed(HIKE, '', { routeId: ROUTE, ...noFigures, loggedByHand: true }), description: 'Wet all the way up.', review: null, line: null,
  bbox: null, photos: [], mine: false, endsHidden: false, ...over
});

test.describe('Hikes logged by hand', () => {
  test('a new one says who will see it before it is saved, and is sent as chosen', { tag: '@core' }, async ({ page }) => {
    const sent: Record<string, unknown>[] = [];
    await signedIn(page, ({ method, path, body }) => {
      if (path === '/api/v1/hikes') return { json: { hikes: [], next: 0, hasMore: false } };
      if (method === 'PUT' && path.startsWith('/api/v1/hikes/')) {
        sent.push(body as Record<string, unknown>);
        return { json: { ...ownHike(path.split('/').at(-1)!, ''), ...(body as object) } };
      }
      return undefined;
    });
    await page.goto(`route/${ROUTE}`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Log a past hike' }).click();
    await expect(page.getByRole('radio', { name: 'Friends' })).toBeChecked();
    await expect(page.getByText('Your friends can see this hike, marked as logged by hand, and say something on it.')).toBeVisible();
    await page.getByRole('radio', { name: 'Everyone' }).check();
    await expect(page.getByText('Anyone signed in can see this hike, marked as logged by hand. Only your friends can say something on it, and see what was said.')).toBeVisible();
    await page.getByLabel('Date', { exact: true }).fill('2026-07-14');
    await page.getByRole('button', { name: 'Save hike' }).click();
    await expect(page.locator('.hikes').getByRole('link', { name: 'Shared with Everyone' })).toBeVisible();
    await expect.poll(() => sent.length, { timeout: 15_000 }).toBeGreaterThan(0);
    expect(sent.at(-1)).toMatchObject({ routeId: ROUTE, date: '2026-07-14', visibility: 'PUBLIC', shareConfirmed: true, startedAt: null, finishedAt: null });
  });

  test("a friend's is in the list and opens with the route's line, said to be logged by hand", { tag: '@core' }, async ({ page }) => {
    let reacted = false;
    await signedIn(page, ({ method, path }) => {
      if (path === '/api/v1/friends') return { json: { friends: [SAM], incoming: [], outgoing: [] } };
      if (path === '/api/v1/friends/hikes') return { json: { hikes: [listed(HIKE, '', { routeId: ROUTE, ...noFigures, loggedByHand: true })], next: null } };
      if (path === `/api/v1/hikes/${HIKE}/shared`) return { json: shared() };
      if (path === `/api/v1/hikes/${HIKE}/reaction`) { reacted = method === 'PUT'; return { status: 204 }; }
      return undefined;
    });
    await page.goto('friends?tab=hikes');
    const row = page.getByRole('link', { name: /Skeleton Gorge/ });
    await expect(row).toContainText('Logged by hand');
    await expect(page.getByRole('list', { name: "Friends' hikes" }).getByText('14 July 2026', { exact: true })).toBeVisible();
    await row.click();
    await expect(page.getByText('Sam van Wyk · 14 July 2026 · Logged by hand')).toBeVisible();
    await expect(page.getByText("The route's line. Sam logged this hike by hand.")).toBeVisible();
    await page.getByRole('button', { name: 'Well done' }).click();
    await expect.poll(() => reacted).toBe(true);
    await expect(page.getByRole('textbox', { name: 'Write a comment' })).toBeVisible();
  });

  test('one from before they were shown is only yours until you choose, and then friends see it', { tag: '@core' }, async ({ page }) => {
    const old = ownHike(HIKE, '', { routeId: ROUTE, startedAt: null, finishedAt: null, visibility: 'FRIENDS', shareConfirmed: false });
    let now: Record<string, unknown> = old;
    await signedIn(page, ({ method, path, body }) => {
      if (path === '/api/v1/hikes') return { json: { hikes: [now], next: 1, hasMore: false } };
      if (path === `/api/v1/hikes/${HIKE}` && method === 'PUT') { now = { ...old, ...(body as object) }; return { json: now }; }
      if (path === `/api/v1/hikes/${HIKE}/shared` && now.shareConfirmed) return { json: shared({ person, mine: true }) };
      return undefined;
    });
    await page.goto(`route/${ROUTE}`);
    await expect(page.getByText('Only you can see this hike until you share it.')).toBeVisible();
    await page.getByRole('link', { name: 'Choose who sees it' }).click();
    await expect(page.getByText('Only you can see this hike until you share it. When you logged it by hand, friends were not shown hikes like it.')).toBeVisible();
    await page.getByRole('button', { name: 'Share this hike' }).click();
    await expect(page.getByRole('radio', { name: 'Friends' })).toBeChecked();
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Your hike, as your friends see it.')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('You logged this hike by hand.')).toBeVisible();
    expect(now).toMatchObject({ visibility: 'FRIENDS', shareConfirmed: true });
  });
});
