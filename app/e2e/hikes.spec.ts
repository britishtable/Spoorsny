import { test, expect, type Page } from '@playwright/test';
import { keepLines } from './helpers';

test('a started and finished hike, and a past hike with no date, persist across reload', { tag: '@core' }, async ({ page }) => {
  // Route rows are an area's since the area map: the opening panel lists
  // areas. Enter one, as a reader does, to have rows to open.
  await page.goto('?area=table-mountain--atlantic-west');
  // Wait for hydration before clicking the row. A route row is a real <a href>,
  // and only the Svelte handler suppresses its navigation -- so a click landing
  // before hydration follows the link straight to the route page instead of
  // previewing, and the preview link this test then looks for never appears.
  // (That degradation is correct for a user; it just makes the next step
  // conditional, which a test should not have to be.) data-map-ready is the
  // signal the rest of the suite already uses.
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({
    timeout: 15_000
  });

  // open the first route in the area's list (not a nav link like "Spoorsny" or "Settings")
  await page.getByTestId('route-link').first().click();
  // Since Phase 4c a row click previews the route in the panel rather than
  // navigating. The hike log lives on the full route page, which the
  // preview's own link is now the way to reach: same intent as before, one step
  // longer, and it exercises the path a user actually takes.
  await page.getByRole('link', { name: /full route/i }).click();

  await page.getByRole('button', { name: 'Start hike' }).click();
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('main').getByRole('button', { name: 'End hike' }).click();
  await page.getByRole('dialog', { name: 'End this hike?' }).getByRole('button', { name: 'Save hike' }).click();
  // The store persists to IndexedDB asynchronously; wait for the settled UI
  // (the finished line) before reloading.
  await expect(page.getByText('Hike ended. Nice one.')).toBeVisible();
  await page.reload();

  const list = page.locator('.hikes li');
  await expect(list).toHaveCount(1);
  const today = new Intl.DateTimeFormat('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' })
    .format(new Date());
  await expect(list.first()).toContainText(today);

  await page.getByRole('button', { name: 'Log a past hike' }).click();
  await page.getByLabel("I don't remember the date").check();
  await page.getByRole('button', { name: 'Save hike' }).click();
  await expect(page.getByText('Date not recorded')).toBeVisible();
  // The list shows the hike before the write to the device has finished; the form
  // closes only after it has. Reloading on the list alone can lose the hike.
  await expect(page.getByRole('button', { name: 'Save hike' })).toBeHidden();
  await page.reload();
  await expect(page.locator('.hikes li')).toHaveCount(2);
  await expect(page.getByText('Date not recorded')).toBeVisible();
});

/** A walk as the Hikes page needs it told: where its line starts (none: it has no line), and what is the hike's own. */
interface Walk {
  id: string;
  title: string;
  date: string;
  at?: [number, number];
  km?: number;
  climb?: number;
  hours?: number;
  routeId?: string;
  visibility?: 'PRIVATE' | 'FRIENDS' | 'PUBLIC';
  photos?: number;
  /** Started and not ended. */
  underWay?: boolean;
}

const TABLE_MOUNTAIN: [number, number] = [18.404, -33.957];
const CEDERBERG: [number, number] = [19.2, -32.42];
const WALKS: Walk[] = [
  { id: 'platteklip', title: 'Platteklip Gorge', date: '2026-12-21', at: TABLE_MOUNTAIN, km: 6.2, climb: 690, hours: 3, photos: 2 },
  { id: 'saddle', title: 'Up to the saddle', date: '2026-12-05', at: [18.42, -33.96], km: 9.8, climb: 720, hours: 4 },
  { id: 'arch', title: 'Wolfberg Arch', date: '2026-11-14', at: CEDERBERG, km: 15, climb: 810, hours: 8, visibility: 'PRIVATE' }
];

/** Puts walks on the device as the app keeps them, each hike with its recording, and opens the Hikes page on them. */
async function withWalks(page: Page, walks: Walk[]): Promise<void> {
  await page.goto('hikes');
  // Said once the page has read the device, so what it reads from has been made.
  await expect(page.getByText(/^No hikes yet\./)).toBeVisible();
  await page.evaluate(async (all) => {
    const done = <T,>(r: IDBRequest<T>) => new Promise<T>((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const put = async (name: string, store: string, rows: unknown[]) => {
      const db = await done(indexedDB.open(name));
      const tx = db.transaction(store, 'readwrite');
      const finished = new Promise<void>((ok, no) => { tx.oncomplete = () => ok(); tx.onerror = () => no(tx.error); });
      for (const r of rows) tx.objectStore(store).put(r);
      await finished;
      db.close();
    };
    const kept = { deleted: false, owner: null, pending: false };
    const times = (w: Walk) => {
      const start = Date.parse(`${w.date}T06:00:00Z`);
      return { start, end: start + (w.hours ?? 2) * 3_600_000 };
    };
    await put('spoorsny-tracks', 'tracks', all.filter((w) => w.at).map((w) => {
      const { start, end } = times(w);
      const [lon, lat] = w.at!;
      const points = Array.from({ length: 24 }, (_, i) => [
        lon + 0.012 * Math.sin(i / 5), lat - i * 0.0006, 300 + i * 20, start + ((end - start) * i) / 23
      ]);
      return {
        ...kept, id: `line-${w.id}`, name: w.title, source: 'recorded', marks: [], segments: [points], addedAt: end,
        distanceM: (w.km ?? 1) * 1000, ascentM: w.climb ?? 0, startedAt: start, endedAt: end, bbox: [lon - 0.012, lat - 0.0138, lon + 0.012, lat],
        visible: false, movingS: (end - start) / 1000, measuredOn: 3, updatedAt: `${w.date}T18:00:00.000Z`, uploaded: false
      };
    }));
    await put('kaapspoor', 'hikes', all.map((w) => {
      const { start, end } = times(w);
      const iso = (ms: number) => (w.at ? new Date(ms).toISOString() : null);
      return {
        ...kept, id: w.id, routeId: w.routeId ?? null, title: w.title, description: '', hideEnds: false, trackId: w.at ? `line-${w.id}` : null,
        date: w.date, notes: '', visibility: w.visibility ?? 'FRIENDS', notesVisibility: 'PRIVATE', startedAt: iso(start), finishedAt: w.underWay ? null : iso(end),
        updatedAt: `${w.date}T18:00:00.000Z`
      };
    }));
    await put('spoorsny-photos', 'photos', all.flatMap((w) => Array.from({ length: w.photos ?? 0 }, (_, i) => ({
      ...kept, id: `photo-${w.id}-${i}`, hikeId: w.id, description: '', takenAt: null, pin: null, width: 4, height: 3, addedAt: i,
      updatedAt: `${w.date}T18:00:00.000Z`, uploaded: false, hasFull: false, hasThumb: false
    }))));
  }, walks);
  await page.reload();
  await expect(rows(page).first()).toBeVisible();
}

const rows = (page: Page) => page.getByTestId('hike-row');
const eye = (page: Page, title: string) => page.getByRole('button', { name: `Show ${title} on the map`, exact: true });

/** The names of the lines drawn on the map, once it is up. */
async function linesOnMap(page: Page): Promise<string[]> {
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  return page.evaluate(([lon, lat]) => {
    const map = (document.querySelector('[data-testid="map"]') as unknown as { __maplibreMap: import('maplibre-gl').Map }).__maplibreMap;
    if (map.getZoom() !== 11) map.jumpTo({ center: [lon, lat], zoom: 11 });
    if (!map.getLayer('own-hikes-line')) return [];
    return [...new Set(map.queryRenderedFeatures({ layers: ['own-hikes-line'] }).map((f) => String(f.properties.name)))].sort();
  }, TABLE_MOUNTAIN);
}

test('the menu lists Hikes with its count and Routes to follow under Planning, and no "My tracks" or "Your hikes"', { tag: '@core' }, async ({ page }) => {
  // One under way and one planned are not walks done: neither counted here nor in the list.
  await withWalks(page, [...WALKS,
    { id: 'now', title: 'On it now', date: '2026-12-22', at: TABLE_MOUNTAIN, underWay: true }, { id: 'ahead', title: 'Next year', date: '2999-01-01' }]);
  await expect(page.getByText(/^3 hikes · /)).toBeVisible();
  await page.goto('');
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const hikes = page.getByRole('group', { name: 'Your record' }).getByRole('menuitem', { name: 'Hikes, 3', exact: true });
  await expect(hikes).toBeVisible();
  await expect(page.getByRole('group', { name: 'Planning' }).getByRole('menuitem', { name: 'Routes to follow', exact: true })).toHaveAttribute('href', /\/routes$/);
  await expect(page.getByRole('menuitem', { name: /My tracks|Your hikes/ })).toHaveCount(0);
  await hikes.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Hikes' })).toBeVisible();
  await expect(rows(page)).toHaveCount(3);
});

test('Hikes shows a recorded hike once, with its shape, figures and who sees it', { tag: '@core' }, async ({ page }) => {
  await withWalks(page, WALKS.slice(0, 1));
  await expect(rows(page)).toHaveCount(1);
  const row = rows(page).first();
  await expect(row.getByRole('link')).toHaveAttribute('href', /\/hike\?id=platteklip$/);
  await expect(row).toContainText('Platteklip Gorge');
  await expect(row).toContainText('21 Dec 2026 · 6.2 km · 690 m · 3 h');
  await expect(row).toContainText('Cape Town · Friends · 2 photos');
  await expect(row.locator('svg.shape path')).toHaveAttribute('d', /^M[\d. L]+$/);
  await expect(page.getByText('1 hike · 6.2 km · 690 m climbed')).toBeVisible();
  await expect(page.getByText('track', { exact: false })).toHaveCount(0);
});

test('recordings that wait for their account to be signed in are said, and those of nobody become hikes', { tag: '@core' }, async ({ page }) => {
  await page.goto('hikes');
  await expect(page.getByText(/^No hikes yet\./)).toBeVisible();
  const walked = { source: 'recorded', startedAt: Date.parse('2026-12-01T06:00:00Z'), endedAt: Date.parse('2026-12-01T08:00:00Z') };
  await keepLines(page, [{ ...walked, id: 'theirs', name: 'Theirs', owner: 'someone' }, { ...walked, id: 'nobodys', name: 'Nobody’s' }]);
  await expect(rows(page)).toHaveText([/Nobody’s/]);
  await expect(page.getByText('Sign in to add 1 recording here.')).toBeVisible();
  await expect(page.getByText(/still to be added/)).toHaveCount(0);
});

test('grouping by area folds regions with counts, and by date gives months with totals', { tag: '@core' }, async ({ page }) => {
  await withWalks(page, WALKS);
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['December 2026', 'November 2026']);
  await expect(page.locator('section').filter({ hasText: 'December 2026' })).toContainText('2 hikes · 16.0 km');

  await page.getByRole('radio', { name: 'Area' }).check();
  await expect(rows(page)).toHaveCount(0);
  const area = page.locator('summary').filter({ hasText: 'Cederberg' });
  await expect(area).toContainText('1 hike · 15.0 km');
  await expect(page.locator('summary').filter({ hasText: 'Cape Town' })).toContainText('2 hikes');
  await area.click();
  await expect(rows(page)).toHaveCount(1);

  // Back from a hike, the list is as it was left.
  await rows(page).first().getByRole('link').click();
  await expect(page).toHaveURL(/\/hike\?id=arch$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/hikes\?group=area$/);
  await expect(page.getByRole('radio', { name: 'Area' })).toBeChecked();
  await expect(rows(page)).toHaveText(/Wolfberg Arch/);
});

test('search narrows the list, and Show these on the map turns on only what is listed', { tag: '@core' }, async ({ page }) => {
  await withWalks(page, WALKS);
  await page.getByRole('searchbox', { name: 'Search hikes' }).fill('platte');
  await expect(rows(page)).toHaveCount(1);
  await expect(page).toHaveURL(/\/hikes\?q=platte$/);
  await page.getByRole('button', { name: 'Show these on the map' }).click();
  await expect.poll(() => linesOnMap(page), { timeout: 30_000 }).toEqual(['Platteklip Gorge']);

  // Each chip narrows it too, and All brings every hike back.
  await page.goto('hikes');
  await expect(eye(page, 'Platteklip Gorge')).toHaveAttribute('aria-pressed', 'true');
  await expect(eye(page, 'Up to the saddle')).toHaveAttribute('aria-pressed', 'false');
  const chips = page.getByRole('group', { name: 'Filters' });
  for (const [chip, left] of [['Cederberg', /Wolfberg Arch/], ['With photos', /Platteklip Gorge/], ['Only you', /Wolfberg Arch/]] as const) {
    await chips.getByRole('button', { name: chip }).click();
    await expect(rows(page)).toHaveText(left);
    await chips.getByRole('button', { name: 'All', exact: true }).click();
    await expect(rows(page)).toHaveCount(3);
  }

  // Hide all leaves nothing on, and stays here.
  await page.getByRole('button', { name: 'Hide all' }).click();
  await expect(eye(page, 'Platteklip Gorge')).toHaveAttribute('aria-pressed', 'false');
  await expect(page).toHaveURL(/\/hikes$/);
});

test('Show these on the map frames all of them, in two regions or in one that is not up', { tag: '@core' }, async ({ page }) => {
  await withWalks(page, WALKS);
  /** Whether a walk's line is in the map's view, whole. */
  const inView = (walk: Walk) => page.evaluate(([lon, lat]) => {
    const map = (document.querySelector('[data-testid="map"]') as unknown as { __maplibreMap?: import('maplibre-gl').Map }).__maplibreMap;
    const seen = map?.getBounds();
    return !!seen && seen.contains([lon - 0.012, lat - 0.0138]) && seen.contains([lon + 0.012, lat]);
  }, walk.at!);
  await page.getByRole('button', { name: 'Show these on the map' }).click();
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  await expect.poll(async () => [await inView(WALKS[0]), await inView(WALKS[1]), await inView(WALKS[2])], { timeout: 15_000 }).toEqual([true, true, true]);

  // Only the Cederberg's: its own region's map, close in.
  await page.goto('hikes?q=arch');
  await page.getByRole('button', { name: 'Show these on the map' }).click();
  await expect(page.getByRole('button', { name: 'Region: Cederberg' })).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => [await inView(WALKS[2]), await inView(WALKS[0])], { timeout: 15_000 }).toEqual([true, false]);
});

test("the eye puts a hike's line on the map and takes it off", { tag: '@core' }, async ({ page }) => {
  await withWalks(page, WALKS);
  const button = eye(page, 'Platteklip Gorge');
  const box = (await button.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await page.goto('');
  await expect.poll(() => linesOnMap(page), { timeout: 30_000 }).toEqual(['Platteklip Gorge']);

  await page.goto('hikes');
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await page.goto('');
  await expect.poll(() => linesOnMap(page), { timeout: 30_000 }).toEqual([]);
});

test('with no hikes the page says what a hike is', { tag: '@core' }, async ({ page }) => {
  await page.goto('hikes');
  await expect(page.getByRole('heading', { level: 1, name: 'Hikes' })).toBeVisible();
  await expect(page.getByText(/^No hikes yet\. A hike is a walk you did/)).toContainText("from a route's page");
  await expect(page.getByRole('link', { name: 'Open the map' })).toBeVisible();
  await expect(page.getByRole('searchbox')).toHaveCount(0);
});

test('a long list draws more of itself as it scrolls, and fits the narrowest phone', { tag: '@core' }, async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await withWalks(page, Array.from({ length: 70 }, (_, i) => ({
    id: `walk-${i}`, title: `Walk ${i} over the back of the mountain and down again`, date: `2026-12-${String((i % 28) + 1).padStart(2, '0')}`
  })));
  await expect(rows(page)).toHaveCount(60);
  expect(await page.locator('main').evaluate((m) => m.scrollWidth - m.clientWidth)).toBeLessThanOrEqual(0);
  await rows(page).last().scrollIntoViewIfNeeded();
  await expect(rows(page)).toHaveCount(70);
});
