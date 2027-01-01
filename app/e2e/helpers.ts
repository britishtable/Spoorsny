import { readFileSync } from 'node:fs';
import { expect, type Page } from '@playwright/test';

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

type Row = Record<string, unknown>;

/** Writes these to a store of a database the app has made. */
export async function putAll(page: Page, name: string, store: string, rows: Row[]): Promise<void> {
  await page.evaluate(({ name, store, rows }) => new Promise<void>((ok, no) => {
    const open = indexedDB.open(name);
    open.onerror = () => no(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(store, 'readwrite');
      for (const r of rows) tx.objectStore(store).put(r);
      tx.oncomplete = () => { open.result.close(); ok(); };
      tx.onerror = tx.onabort = () => { open.result.close(); no(tx.error); };
    };
  }), { name, store, rows });
}

/** All that a store of the app's own database holds. */
export function stored<T = Row>(page: Page, store: 'hikes' | 'walks' | 'ownRoutes' | 'points'): Promise<T[]> {
  return page.evaluate((store) => new Promise<unknown[]>((ok, no) => {
    const open = indexedDB.open('kaapspoor');
    open.onerror = () => no(open.error);
    open.onsuccess = () => {
      const all = open.result.transaction(store).objectStore(store).getAll();
      all.onsuccess = () => { open.result.close(); ok(all.result); };
      all.onerror = () => { open.result.close(); no(all.error); };
    };
  }), store) as Promise<T[]>;
}

const KEPT = { deleted: false, owner: null, pending: false, updatedAt: '2026-12-01T12:00:00.000Z' };
/** A line as a spec gives it, with all a line has: up Table Mountain's front face unless it says otherwise. */
const lineWith = (t: Row): Row => ({
  ...KEPT, source: 'imported', marks: [], segments: [[[18.41, -33.954, 380, null], [18.402, -33.96, 900, null]]], addedAt: 1, distanceM: 990,
  ascentM: 520, startedAt: null, endedAt: null, bbox: [18.402, -33.96, 18.41, -33.954], visible: false, movingS: null, uploaded: false, ...t
});
const hikeWith = (h: Row): Row => ({
  ...KEPT, routeId: null, description: '', hideEnds: false, date: '2026-12-01', notes: '', visibility: 'PRIVATE', notesVisibility: 'PRIVATE',
  startedAt: null, finishedAt: null, ...h
});
/** `of` with only these of its fields, those it has. */
const only = (of: Row, ...keys: string[]): Row => Object.fromEntries(keys.flatMap((k) => (of[k] === undefined ? [] : [[k, of[k]]])));

/**
 * Puts hikes and lines on the device as the app keeps them, and reads the page again. A hike has the line its
 * `lineId` names; a line that no hike has is a route to follow. The app must have started on this device
 * before, so that its stores are there and it has nothing to move into them (fromBefore is for that).
 */
export async function keepLines(page: Page, lines: Row[], hikes: Row[] = []): Promise<void> {
  const all = new Map(lines.map((t) => [t.id, lineWith(t)]));
  const walked = new Set(hikes.map((h) => h.lineId));
  const walks = hikes.map(({ lineId, ...h }) => {
    const t = lineId ? all.get(lineId) : undefined;
    if (lineId && !t) throw new Error(`No line ${String(lineId)}.`);
    const none = { line: null, distanceM: null, ascentM: null, movingS: null, visible: false };
    return hikeWith({ ...(t ? {
      line: { fileId: t.id, ...only(t, 'source', 'startedAt', 'endedAt', 'bbox', 'heightsFrom', 'terrain', 'uploaded', 'needsFile', 'part', 'refused') },
      ...only(t, 'distanceM', 'ascentM', 'movingS', 'measuredOn', 'visible')
    } : none), ...h });
  });
  expect(await page.evaluate(() => new Promise((ok, no) => {
    const open = indexedDB.open('kaapspoor');
    open.onerror = () => no(open.error);
    open.onsuccess = () => {
      const moved = open.result.transaction('meta').objectStore('meta').get('libraryMoved');
      moved.onsuccess = () => { open.result.close(); ok(moved.result !== undefined); };
    };
  })), 'the app has started here before').toBe(true);
  await putAll(page, 'kaapspoor', 'points', [...all.values()].filter((t) => !t.needsFile).map((t) => only(t, 'id', 'segments', 'marks')));
  await putAll(page, 'kaapspoor', 'walks', walks);
  await putAll(page, 'kaapspoor', 'ownRoutes', [...all.values()].filter((t) => !walked.has(t.id)).map((t) => only(t, 'id', 'name', 'source', 'addedAt',
    'distanceM', 'ascentM', 'bbox', 'heightsFrom', 'terrain', 'measuredOn', 'visible', 'updatedAt', 'deleted', 'owner', 'pending', 'uploaded', 'needsFile')));
  await page.reload();
}

/**
 * Makes this the device of someone who has yet to open this version: hikes and lines apart, in the two databases
 * that the version before kept them in, and nothing newer. Given as keepLines is given them, and called before any page of the app is opened.
 */
export async function fromBefore(page: Page, lines: Row[], hikes: Row[] = []): Promise<void> {
  // On the app's own address, and no page of the app.
  await page.goto('robots.txt');
  await page.evaluate(async ({ lines, hikes }) => {
    const make = (name: string, version: number, upgrade: (d: IDBDatabase) => void) => new Promise<void>((ok, no) => {
      const open = indexedDB.open(name, version);
      open.onupgradeneeded = (e) => {
        if (e.oldVersion) throw new Error(`${name} is there already.`);
        upgrade(open.result);
      };
      open.onerror = () => no(open.error);
      open.onsuccess = () => { open.result.close(); ok(); };
    });
    await make('kaapspoor', 5, (d) => {
      const store = d.createObjectStore('hikes', { keyPath: 'id' });
      store.createIndex('byRoute', 'routeId');
      for (const h of hikes) store.put(h);
      d.createObjectStore('routeNotes', { keyPath: 'routeId' });
      d.createObjectStore('meta');
      d.createObjectStore('outbox', { keyPath: 'id' }).createIndex('byOwner', 'owner');
    });
    await make('spoorsny-tracks', 2, (d) => {
      const store = d.createObjectStore('tracks', { keyPath: 'id' });
      for (const t of lines) store.put(t);
    });
  }, { lines: lines.map(lineWith), hikes: hikes.map(({ lineId = null, ...h }) => hikeWith({ trackId: lineId, ...h })) });
}

/** The layers that draw the hiker's own lines (tracks/layer.ts). */
export const LINE_LAYERS = ['own-hikes-line', 'own-chosen-casing', 'own-chosen-line', 'own-routes-line'];

/** How many pieces of the hiker's own lines the map draws, on these layers of them. */
export const drawn = (page: Page, layers = LINE_LAYERS) => page.evaluate((layers) => {
  const map = (document.querySelector('[data-testid="map"]') as unknown as { __maplibreMap?: import('maplibre-gl').Map } | null)?.__maplibreMap;
  const up = layers.filter((id) => map?.getLayer(id));
  return map && up.length ? map.queryRenderedFeatures({ layers: up }).length : 0;
}, layers);
