import { gunzipSync } from 'node:zlib';
import { test, expect, type Page } from '@playwright/test';
import { keepingAccount } from './account';
import { drawn, fromBefore, keepLines, putAll, stored } from './helpers';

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

/** The walks' lines and hikes, as keepLines and fromBefore are given them. */
function kept(walks: Walk[]) {
  const times = (w: Walk) => {
    const start = Date.parse(`${w.date}T06:00:00Z`);
    return { start, end: start + (w.hours ?? 2) * 3_600_000 };
  };
  const lines = walks.filter((w) => w.at).map((w) => {
    const { start, end } = times(w);
    const [lon, lat] = w.at!;
    const points = Array.from({ length: 24 }, (_, i) => [
      lon + 0.012 * Math.sin(i / 5), lat - i * 0.0006, 300 + i * 20, Math.round(start + ((end - start) * i) / 23)
    ]);
    return {
      id: `line-${w.id}`, name: w.title, source: 'recorded', segments: [points], addedAt: end,
      distanceM: (w.km ?? 1) * 1000, ascentM: w.climb ?? 0, startedAt: start, endedAt: end, bbox: [lon - 0.012, lat - 0.0138, lon + 0.012, lat],
      movingS: (end - start) / 1000, measuredOn: 3, updatedAt: `${w.date}T18:00:00.000Z`
    };
  });
  const hikes = walks.map((w) => {
    const { start, end } = times(w);
    const iso = (ms: number) => (w.at ? new Date(ms).toISOString() : null);
    return {
      id: w.id, routeId: w.routeId ?? null, title: w.title, ...(w.at ? { lineId: `line-${w.id}` } : {}), date: w.date,
      visibility: w.visibility ?? 'FRIENDS', startedAt: iso(start), finishedAt: w.underWay ? null : iso(end), updatedAt: `${w.date}T18:00:00.000Z`
    };
  });
  return { lines, hikes };
}

/** Puts walks on the device as the app keeps them, each hike with its line, and opens the Hikes page on them. */
async function withWalks(page: Page, walks: Walk[]): Promise<void> {
  await page.goto('hikes');
  // Said once the page has read the device, so what it reads from has been made.
  await expect(page.getByText(/^No hikes yet\./)).toBeVisible();
  await putAll(page, 'spoorsny-photos', 'photos', walks.flatMap((w) => Array.from({ length: w.photos ?? 0 }, (_, i) => ({
    deleted: false, owner: null, pending: false, id: `photo-${w.id}-${i}`, hikeId: w.id, description: '', takenAt: null, pin: null, width: 4, height: 3,
    addedAt: i, updatedAt: `${w.date}T18:00:00.000Z`, uploaded: false, hasFull: false, hasThumb: false
  }))));
  const { lines, hikes } = kept(walks);
  await keepLines(page, lines, hikes);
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

/** Recordings from before every recording was a hike: no hike has them. */
const walked = { source: 'recorded', startedAt: Date.parse('2026-12-01T06:00:00Z'), endedAt: Date.parse('2026-12-01T08:00:00Z') };

test("recordings from before the update that no hike had are hikes, an account's as well as nobody's", { tag: '@core' }, async ({ page }) => {
  await fromBefore(page, [{ ...walked, id: 'theirs', name: 'Theirs', owner: 'someone', uploaded: true }, { ...walked, id: 'nobodys', name: 'Nobody’s' }]);
  await page.goto('hikes');
  await expect(rows(page)).toHaveCount(2);
  for (const name of ['Theirs', 'Nobody’s']) await expect(rows(page).filter({ hasText: name })).toContainText('Only you');
  // Nothing is left to be added, by signing in or otherwise.
  await expect(page.getByText(/Sign in to add|still to be added/)).toHaveCount(0);
});

test('a phone from before the update opens with its hikes and lines where they were', { tag: '@core' }, async ({ page }) => {
  const { lines, hikes } = kept([...WALKS.slice(0, 2), { id: 'by-hand', title: 'Logged by hand', date: '2026-12-10', visibility: 'PRIVATE' }]);
  const shown = (id: string) => ({ visible: id === 'line-platteklip' });
  await fromBefore(page, [...lines.map((t) => ({ ...t, ...shown(t.id) })), { ...walked, id: 'stray', name: 'Never filed' }, { id: 'plan', name: 'A plan' }], hikes);

  await page.goto('hikes');
  const inOrder = [/Platteklip Gorge.*21 Dec 2026 · 6\.2 km · 690 m · 3 h.*Friends/s, /Logged by hand.*10 Dec 2026.*Only you/s,
    /Up to the saddle.*5 Dec 2026 · 9\.8 km · 720 m · 4 h.*Friends/s, /Never filed.*1 Dec 2026.*Only you/s];
  await expect(rows(page)).toHaveText(inOrder);
  await expect(rows(page).locator('svg.shape:not(.none) path')).toHaveCount(3);
  await expect(eye(page, 'Platteklip Gorge')).toHaveAttribute('aria-pressed', 'true');
  await expect(eye(page, 'Up to the saddle')).toHaveAttribute('aria-pressed', 'false');
  await page.goto('routes');
  await expect(page.getByTestId('route-row')).toHaveText([/A plan/]);

  // The line that was on the map is on it, and no other.
  await page.goto('');
  await expect.poll(() => linesOnMap(page), { timeout: 30_000 }).toEqual(['Platteklip Gorge']);
  expect(await drawn(page, ['own-routes-line'])).toBe(0);

  // Done once: opened again, all is as it was, and what the version before kept is still there.
  await page.goto('hikes');
  await expect(rows(page)).toHaveText(inOrder);
  expect(await stored(page, 'hikes')).toHaveLength(3);
});

test('the update could not be finished: Try again finishes it', { tag: '@core' }, async ({ page }) => {
  const { lines, hikes } = kept(WALKS);
  // A recording whose points cannot be read.
  await fromBefore(page, [...lines, { ...walked, id: 'stray', name: 'Never filed', segments: null }], hikes);
  // Until the page runs, what it shows is what it was built with, and says nothing of this device.
  await page.goto('hikes', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { name: 'The update could not be finished' })).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  // Never said to be empty: the hikes are there.
  await expect(page.getByText(/^No hikes yet\./)).toHaveCount(0);
  const again = page.getByRole('button', { name: 'Try again' });
  await again.click();
  await expect(page.getByRole('alert')).toHaveText("It still couldn't be finished.");
  await expect(rows(page)).toHaveCount(0);
  expect(await stored(page, 'walks')).toEqual([]);

  await putAll(page, 'spoorsny-tracks', 'tracks', [{ ...lines[0], ...walked, id: 'stray', name: 'Never filed', visible: false, owner: null, pending: false, deleted: false, uploaded: false, marks: [] }]);
  await again.click();
  await expect(rows(page)).toHaveText([/Platteklip Gorge/, /Up to the saddle/, /Never filed/, /Wolfberg Arch/]);
  await expect(rows(page).locator('svg.shape:not(.none) path')).toHaveCount(4);
  await expect(page.getByText('The update could not be finished')).toHaveCount(0);
  await page.reload();
  await expect(rows(page)).toHaveCount(4);
});

test("a hike's file goes up before its record", { tag: '@core' }, async ({ page }) => {
  const { log, hikes, files, hikePuts } = await keepingAccount(page);
  const [id, file] = ['00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000e2'];
  await page.goto('hikes');
  await expect(page.getByText(/^No hikes yet\./)).toBeVisible();
  const { lines, hikes: walks } = kept(WALKS.slice(0, 1));
  await keepLines(page, [{ ...lines[0], id: file }], [{ ...walks[0], id, lineId: file, pending: true }]);
  await expect(rows(page)).toHaveCount(1);
  await expect.poll(() => hikes.get(id)?.line ?? null, { timeout: 20_000 }).toMatchObject({ fileId: file, source: 'RECORDED' });
  expect(log).toEqual([`link:${file}`, `file:${file}`, `hike:${id}`]);
  // Every point is in the file, and the record has the figures.
  const { segments } = JSON.parse(gunzipSync(files.get(file)!).toString()) as { segments: unknown[][] };
  expect(segments.flat()).toHaveLength(24);
  expect(hikePuts).toHaveLength(1);
  expect(hikePuts[0]).toMatchObject({ title: 'Platteklip Gorge', distanceM: 6200, ascentM: 690, figuresMark: 3 });
  // The phone has heard that it is kept.
  await expect.poll(async () => (await stored(page, 'walks'))[0], { timeout: 10_000 }).toMatchObject({ pending: false, line: { uploaded: true } });
});

test('an export brings back a hike with its line on an emptied device', { tag: '@core' }, async ({ page }) => {
  await page.goto('hikes');
  await expect(page.getByText(/^No hikes yet\./)).toBeVisible();
  const { lines, hikes } = kept(WALKS.slice(0, 1));
  await keepLines(page, [...lines, { id: 'plan', name: 'A plan' }], hikes);
  const says = /Platteklip Gorge.*21 Dec 2026 · 6\.2 km · 690 m · 3 h.*Cape Town · Friends/s;
  await expect(rows(page)).toHaveText([says]);
  const before = await stored(page, 'points');
  expect(before).toHaveLength(2);

  await page.goto('settings', { waitUntil: 'networkidle' });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export my data' }).click();
  const file = await (await download).path();

  // Every database of the app's, gone, from an address where none is open.
  await page.goto('robots.txt');
  await page.evaluate(async () => {
    for (const { name } of await indexedDB.databases()) {
      await new Promise<void>((ok, no) => {
        const gone = indexedDB.deleteDatabase(name!);
        gone.onsuccess = () => ok();
        gone.onerror = gone.onblocked = () => no(new Error(`${name} is still there.`));
      });
    }
  });
  await page.goto('hikes');
  await expect(page.getByText(/^No hikes yet\./)).toBeVisible();
  await page.goto('routes');
  await expect(page.getByText(/^No routes to follow yet\./)).toBeVisible();

  await page.goto('settings', { waitUntil: 'networkidle' });
  await page.getByLabel('Import file').setInputFiles(file);
  await page.getByRole('button', { name: 'Apply import' }).click();
  // Nothing is said when it is done: the file is then no longer waiting to be applied.
  await expect(page.getByRole('button', { name: 'Apply import' })).toBeDisabled();
  await expect(page.getByRole('alert')).toHaveCount(0);

  await page.goto('hikes');
  await expect(rows(page)).toHaveText([says]);
  await expect(rows(page).locator('svg.shape:not(.none) path')).toHaveAttribute('d', /^M/);
  await page.goto('routes');
  await expect(page.getByTestId('route-row')).toHaveText([/A plan/]);
  // Every point, with its height and its time.
  expect(await stored(page, 'points')).toEqual(before);
  await page.goto('hikes');
  await page.getByRole('button', { name: 'Show these on the map' }).click();
  await expect.poll(() => linesOnMap(page), { timeout: 30_000 }).toEqual(['Platteklip Gorge']);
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
