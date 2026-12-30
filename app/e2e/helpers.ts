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

/** Puts lines and hikes on the device as the app keeps them, and reads the page again. */
export async function keepLines(page: Page, tracks: Record<string, unknown>[], hikes: Record<string, unknown>[] = []): Promise<void> {
  await page.evaluate(async ({ tracks, hikes }) => {
    const done = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const put = async (db: string, store: string, all: unknown[]) => {
      const d = await done(indexedDB.open(db));
      for (const x of all) await done(d.transaction(store, 'readwrite').objectStore(store).put(x));
      d.close();
    };
    const kept = { deleted: false, owner: null, pending: false, updatedAt: '2026-12-01T12:00:00.000Z' };
    await put('spoorsny-tracks', 'tracks', tracks.map((t) => ({
      ...kept, source: 'imported', marks: [], segments: [[[18.41, -33.954, 380, null], [18.402, -33.96, 900, null]]], addedAt: 1, distanceM: 990,
      ascentM: 520, startedAt: null, endedAt: null, bbox: [18.402, -33.96, 18.41, -33.954], visible: false, movingS: null, uploaded: false, ...t
    })));
    await put('kaapspoor', 'hikes', hikes.map((h) => ({
      ...kept, routeId: null, description: '', hideEnds: false, date: '2026-12-01', notes: '', visibility: 'PRIVATE', notesVisibility: 'PRIVATE',
      startedAt: null, finishedAt: null, ...h
    })));
  }, { tracks, hikes });
  await page.reload();
}

/** The layers that draw the hiker's own lines (tracks/layer.ts). */
export const LINE_LAYERS = ['own-hikes-line', 'own-chosen-casing', 'own-chosen-line', 'own-routes-line'];

/** How many pieces of the hiker's own lines the map draws, on these layers of them. */
export const drawn = (page: Page, layers = LINE_LAYERS) => page.evaluate((layers) => {
  const map = (document.querySelector('[data-testid="map"]') as unknown as { __maplibreMap?: import('maplibre-gl').Map } | null)?.__maplibreMap;
  const up = layers.filter((id) => map?.getLayer(id));
  return map && up.length ? map.queryRenderedFeatures({ layers: up }).length : 0;
}, layers);
