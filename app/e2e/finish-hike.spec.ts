import { test, expect, type Page } from '@playwright/test';
import { ME, ownHike, signedIn } from './friends-fixtures';
import { at, routeLine } from './walk';

/** The end of a hike: who sees it is asked before it is saved, one started by mistake is discarded, and one done with is deleted. */
test.use({ viewport: { width: 390, height: 844 } });

const HIKE = '00000000-0000-4000-8000-0000000000b2';
const ROUTE = 'table-mountain--newlands-east--skeleton-gorge';
type Sent = { visibility: string; startedAt: string | null; finishedAt: string | null; deleted: boolean };

/** The account keeps what it is sent; with `net.on` false nothing gets through. */
async function account(page: Page, held: Record<string, unknown>[] = []) {
  const sent: Sent[] = [];
  const net = { on: true };
  await signedIn(page, ({ method, path, body }) => {
    if (path === '/api/v2/hikes') return { json: { hikes: held, next: 1, hasMore: false } };
    if (method === 'PUT' && path.startsWith('/api/v2/hikes/')) {
      if (!net.on) return { status: 503, json: { detail: 'no signal' } };
      sent.push(body as Sent);
      return { json: { ...ownHike(path.split('/').at(-1)!, ''), ...(body as object) } };
    }
    if (path === `/api/v1/people/${ME.id}/profile`) {
      return { json: { person: { ...ME, mutualFriends: 0, relation: 'NONE' }, mine: true, places: [], stats: { hikes: 1, distanceM: 12400, ascentM: 860, placesTotal: 0, placesThisYear: 0 } } };
    }
    if (path === `/api/v1/people/${ME.id}/hikes`) {
      return { json: { hikes: held.map((h) => ({ id: h.id, person: { ...ME, mutualFriends: 0, relation: 'NONE' }, title: h.title, routeId: null, date: h.date,
        distanceM: 12400, ascentM: 860, durationS: 15000, photoCount: 0, firstPhotos: [], reactionCount: 0, commentCount: 0, reacted: false })), next: null } };
    }
    return undefined;
  });
  const signal = async () => {
    net.on = true;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
  };
  return { sent, net, signal };
}

async function start(page: Page, hikingMode = false) {
  await page.goto(`route/${ROUTE}`, { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Start hike' }).click();
  const sheet = page.getByRole('dialog', { name: 'Start hike' });
  if (hikingMode) await sheet.getByRole('checkbox', { name: /Hiking mode/ }).check();
  await sheet.getByRole('button', { name: 'Start', exact: true }).click();
}

test.beforeEach(async ({ context, page }) => {
  await context.grantPermissions(['geolocation']);
  await page.addInitScript(() => localStorage.setItem('kaapspoor.region', 'cape-town'));
});

test('finishing asks who sees the hike, and nothing finished is sent before the answer, which waits for signal', { tag: '@core' }, async ({ page }) => {
  const { sent, net, signal } = await account(page);
  await start(page);
  await expect(page.getByRole('main').getByRole('button', { name: 'End hike' })).toBeVisible();
  await expect.poll(() => sent.length, { timeout: 15_000 }).toBeGreaterThan(0);
  net.on = false;

  await page.goto('settings');
  await page.getByTestId('banners').getByRole('button', { name: 'End hike', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'End this hike?' });
  await expect(sheet.getByRole('radio', { name: 'Friends' })).toBeChecked();
  await expect(sheet.getByText('Your friends can see this hike and say something on it. Your default is Friends.')).toBeVisible();
  await sheet.getByRole('radio', { name: 'Just me' }).check();
  expect(sent.every((h) => h.finishedAt === null)).toBe(true);
  await sheet.getByRole('button', { name: 'Save hike' }).click();
  await expect(page).toHaveURL(/\/hike\?id=/);
  await expect(page.getByText('Hike in progress')).toBeHidden();

  await signal();
  await expect.poll(() => sent.at(-1)?.finishedAt ?? null, { timeout: 20_000 }).not.toBeNull();
  expect(sent.filter((h) => h.finishedAt !== null).every((h) => h.visibility === 'PRIVATE')).toBe(true);

  // Changed afterwards in one tap from the hike's page.
  await expect(page.getByText('Only you can see this hike.')).toBeVisible();
  await page.getByRole('button', { name: 'Share this hike' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Change who sees it' })).toBeVisible();
  await expect.poll(() => sent.at(-1)?.visibility, { timeout: 20_000 }).toBe('FRIENDS');
});

test('a hike started by mistake is discarded from the banner', { tag: '@core' }, async ({ page }) => {
  const { sent } = await account(page);
  await start(page);
  await page.getByTestId('banners').getByRole('button', { name: 'End hike', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard this hike' }).click();
  const ask = page.getByRole('dialog', { name: 'Discard this hike?' });
  await expect(ask.getByText("The hike will be lost. You can't undo this.")).toBeVisible();
  await expect(ask.getByText('Photos you took and spots you marked stay on your phone.')).toBeVisible();
  await ask.getByRole('button', { name: 'Discard hike' }).click();
  await expect(page.getByText('Hike in progress')).toBeHidden();
  await expect(page.getByText("You haven't logged this route yet.")).toBeVisible();
  await expect.poll(() => sent.at(-1)?.deleted, { timeout: 15_000 }).toBe(true);
  expect(sent.every((h) => h.finishedAt === null)).toBe(true);
});

test('going to another page closes the question asked over the last one', async ({ page }) => {
  await account(page);
  await start(page);
  await expect(page.getByRole('main').getByRole('button', { name: 'End hike' })).toBeVisible();
  await page.goto('settings', { waitUntil: 'networkidle' });
  await page.getByTestId('banners').getByRole('button', { name: 'End hike', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'End this hike?' })).toBeVisible();
  // As a link on the sheet does.
  await page.locator('a.back').first().evaluate((a: HTMLAnchorElement) => a.click());
  await expect(page).not.toHaveURL(/settings/);
  await expect(page.getByRole('dialog', { name: 'End this hike?' })).toHaveCount(0);
  await expect(page.getByTestId('banners').getByRole('button', { name: 'End hike', exact: true })).toBeVisible();
});

test("hiking mode's own Finish asks too, and discards from there", { tag: '@core' }, async ({ context, page }) => {
  test.setTimeout(120_000);
  const { sent } = await account(page);
  await context.setGeolocation(at((await routeLine(page, ROUTE))[0]));
  await start(page, true);
  await expect(page).toHaveURL(/\?hike=/, { timeout: 30_000 });
  const bar = page.getByRole('navigation', { name: 'Hike' });
  await bar.getByRole('button', { name: 'End hike' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('heading', { name: 'End this hike?' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Keep hiking' }).click();
  await expect(sheet).toBeHidden();
  await bar.getByRole('button', { name: 'End hike' }).click();
  await sheet.getByRole('button', { name: 'Discard this hike' }).click();
  await sheet.getByRole('button', { name: 'Discard hike' }).click();
  await expect(bar).toBeHidden();
  await expect(page).not.toHaveURL(/hike=/);
  await expect.poll(() => sent.at(-1)?.deleted, { timeout: 15_000 }).toBe(true);
  expect(sent.every((h) => h.finishedAt === null)).toBe(true);
});

test('a finished hike is deleted from the list of your hikes, and from the account once there is signal', { tag: '@core' }, async ({ page }) => {
  const { sent, net, signal } = await account(page, [ownHike(HIKE, 'Sunday loop')]);
  await page.goto('profile');
  await expect(page.getByText('Shared with Friends', { exact: true })).toBeVisible();
  net.on = false;
  await page.getByRole('link', { name: /Sunday loop/ }).click();
  await page.getByRole('button', { name: 'Delete this hike' }).click();
  const ask = page.getByRole('alertdialog', { name: 'Delete this hike?', exact: true });
  await expect(ask).toContainText("Its photos, your notes and review, and what friends said on it go too. You can't undo this.");
  await ask.getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('heading', { name: 'Hike deleted' })).toBeVisible();
  expect(sent).toHaveLength(0);
  await signal();
  await expect.poll(() => sent.at(-1)?.deleted, { timeout: 20_000 }).toBe(true);
});
