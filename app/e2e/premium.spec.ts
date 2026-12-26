import { test, expect, type Page, type Route } from '@playwright/test';

const CODE = 'ABCDEFGHJK';
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'GET, POST, OPTIONS'
};

/** Answers one of the server's endpoints, and the browser's question before it (the server is another origin). */
async function answer(page: Page, path: string, status: number, body: unknown, seen?: (route: Route) => void) {
  await page.route(`**${path}`, (route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    seen?.(route);
    return route.fulfill({ status, json: body, headers: CORS });
  });
}

test('a tester link asks a signed-out visitor to sign in, and keeps the code @core', async ({ page }) => {
  await page.goto(`t#c=${CODE}`);

  await expect(page.getByText('Sign in or create an account to use this tester code.')).toBeVisible();
  // The code does not stay in the address bar.
  expect(page.url()).not.toContain(CODE);
  expect(new URL(page.url()).hash).toBe('');

  const signIn = page.getByRole('link', { name: 'Sign in or create an account' });
  await signIn.click();
  await expect(page).toHaveURL(/\/account$/);
  const held = await page.evaluate(() => localStorage.getItem('spoorsny.testerCode'));
  expect(JSON.parse(held!).code).toBe(CODE);
});

test('a tester link with no code says so @core', async ({ page }) => {
  await page.goto('t');

  const main = page.getByRole('main');
  await expect(main.getByText("This tester link isn't complete. Ask for it to be sent again.")).toBeVisible();
  await expect(main.locator('.ks-page').getByRole('button')).toHaveCount(0);
  await expect(main.locator('.ks-page').getByRole('link')).toHaveCount(0);
});

test('a tester who has to sign in first is thanked, with the date their Premium runs to', async ({ page }) => {
  const used: string[] = [];
  const premium = {
    premium: true, until: '2027-02-28T21:59:59Z', state: null, plan: null, source: null, willRenew: false, trial: false,
    graceEndsAt: null, canBuy: true, foundingTester: true, trialAvailable: true, playAvailable: false, testerPrice: false, periodEnd: null, freeRegionGroup: null,
    freeRegionChangeFrom: null, limits: { photosPerHike: 100, photoBytes: 5_000_000_000 }, asOf: new Date().toISOString()
  };
  await answer(page, '/api/v1/auth/login', 200, {
    accessToken: 'access', accessExpiresAt: new Date(Date.now() + 900_000).toISOString(), refreshToken: 'refresh'
  });
  await answer(page, '/api/v1/me', 200, {
    id: '7b0f0f0e-0000-4000-8000-000000000001', displayName: 'Thandi', initials: 'T', email: 'thandi@example.com',
    role: 'USER', defaultHikeVisibility: 'FRIENDS', searchable: false, friendsIntroSeen: true
  });
  await answer(page, '/api/v1/me/premium', 200, premium);
  await answer(page, '/api/v1/me/premium/tester-code', 200, premium, (route) => {
    used.push(route.request().postDataJSON().code);
  });

  await page.goto(`t#c=${CODE}`);
  await page.getByRole('link', { name: 'Sign in or create an account' }).click();
  await page.getByLabel('Email').fill('thandi@example.com');
  await page.getByLabel('Password').fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Sign in' }).click();

  await expect(page.getByText('Thank you for testing Spoorsny. You have Premium until 28 February.')).toBeVisible();
  await expect(page).toHaveURL(/\/t$/);
  await expect(page.getByRole('link', { name: 'Open the map' })).toBeVisible();
  expect(used).toEqual([CODE]);
  // The held code was used once and is gone; the answer is kept for when there is no signal.
  expect(await page.evaluate(() => localStorage.getItem('spoorsny.testerCode'))).toBeNull();
  const kept = await page.evaluate(() => localStorage.getItem('spoorsny.premium:7b0f0f0e-0000-4000-8000-000000000001'));
  expect(JSON.parse(kept!).answer.premium).toBe(true);
});

test('the website sells nothing: no way to buy Premium, even for an account that may in the app @core', async ({ page }) => {
  const asked: string[] = [];
  await page.route(/revenuecat|play\.google\.com/, (route) => { asked.push(route.request().url()); return route.abort(); });
  await answer(page, '/api/v1/auth/login', 200, {
    accessToken: 'access', accessExpiresAt: new Date(Date.now() + 900_000).toISOString(), refreshToken: 'refresh'
  });
  await answer(page, '/api/v1/me', 200, {
    id: '7b0f0f0e-0000-4000-8000-000000000001', displayName: 'Thandi', initials: 'T', email: 'thandi@example.com',
    role: 'USER', defaultHikeVisibility: 'FRIENDS', searchable: false, friendsIntroSeen: true, verified: true
  });
  await answer(page, '/api/v1/me/premium', 200, {
    premium: false, until: null, periodEnd: null, state: null, plan: null, source: null, willRenew: false, trial: false,
    graceEndsAt: null, canBuy: true, playAvailable: true, testerPrice: false, foundingTester: false, trialAvailable: true,
    freeRegionGroup: null, freeRegionChangeFrom: null, limits: { photosPerHike: 20, photoBytes: 500_000_000 },
    asOf: new Date().toISOString()
  });

  await page.goto('account');
  await page.getByLabel('Email').fill('thandi@example.com');
  await page.getByLabel('Password').fill('correct-horse');
  const heard = page.waitForResponse((r) => r.url().endsWith('/api/v1/me/premium') && r.request().method() === 'GET');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('Signed in as Thandi')).toBeVisible();
  await heard;

  // The account page is as it was.
  const main = page.getByRole('main');
  await expect(main.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(main.getByText(/premium|subscribe/i)).toHaveCount(0);

  await page.goto('settings');
  await expect(main.getByRole('heading', { name: 'Settings', level: 1 })).toBeVisible();
  await expect(main.getByText(/premium|subscribe/i)).toHaveCount(0);

  // And there is no page to buy on.
  await page.goto('premium');
  await expect(page.getByText(/days free|a year|subscribe|google play/i)).toHaveCount(0);
  await expect(main.getByRole('button', { name: /subscribe|free|restore/i })).toHaveCount(0);
  expect(asked).toEqual([]);
});
