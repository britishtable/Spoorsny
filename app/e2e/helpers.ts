import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';

/** Puts the map in 3D the way a hiker does: the switch at the top of the Layers list, then Done. */
export async function turnOn3D(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Layers' }).click();
  await page.getByRole('switch', { name: '3D terrain' }).check();
  await page.getByRole('button', { name: 'Done' }).click();
}

/**
 * GitHub's tests measure in Roboto, as a phone does: E2E_FONT, a folder with its files, has the page do so
 * here too, at the weights the app uses. Without it nothing changes.
 */
export async function phoneFont(page: Page): Promise<void> {
  const dir = process.env.E2E_FONT;
  if (!dir) return;
  const faces = [['400', 'Regular'], ['600', 'Medium'], ['700', 'Bold']].map(([weight, file]) =>
    `@font-face{font-family:RobotoTest;font-weight:${weight};src:url(data:font/ttf;base64,${readFileSync(`${dir}/Roboto-${file}.ttf`).toString('base64')})}`);
  await page.addInitScript((css) => {
    document.addEventListener('DOMContentLoaded', () => {
      const s = document.createElement('style');
      s.textContent = css;
      document.head.append(s);
    });
  }, `${faces.join('')}body{font-family:RobotoTest!important}`);
}
