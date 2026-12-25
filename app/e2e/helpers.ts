import type { Page } from '@playwright/test';

/** Puts the map in 3D the way a hiker does: the switch at the top of the Layers list, then Done. */
export async function turnOn3D(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Layers' }).click();
  await page.getByRole('switch', { name: '3D terrain' }).check();
  await page.getByRole('button', { name: 'Done' }).click();
}
