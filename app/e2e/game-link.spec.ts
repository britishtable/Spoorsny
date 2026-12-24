import { test, expect } from '@playwright/test';

test.describe('The game in the menu', () => {
  test('the website\'s menu ends with a row that leads to Contour Golf', { tag: '@core' }, async ({ page }) => {
    await page.goto('');
    await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
    await page.getByRole('button', { name: 'Menu' }).click();
    const row = page.getByRole('menuitem', { name: /Contour Golf/ });
    await expect(row).toBeVisible();
    await expect(row).toContainText('a map-reading game');
    // The game is its own build beside the site: the link leaves the app's router alone.
    expect(new URL(await row.evaluate((a: HTMLAnchorElement) => a.href)).pathname).toMatch(/\/games\/contourgolf\/$/);
    await expect(row).toHaveAttribute('rel', 'external');
    // It is the last row, after the app's own.
    const rows = page.getByRole('menu').getByRole('menuitem');
    await expect(rows.last()).toHaveText(/Contour Golf/);
  });
});
