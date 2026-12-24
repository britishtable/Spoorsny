import { test, expect, type Page } from '@playwright/test';

// Explore: the written-up places (data/landmarks-<region>.json) as a list for the region or the area
// entered, drawn on the map, each opening its sourced card. Selected by role and copy, not class.
// Every navigation is relative, so the spec runs under both configs.

test.describe.configure({ timeout: 90_000 });

type MapHandle = import('maplibre-gl').Map;
type RegionId = 'cape-town' | 'hex-river' | 'cederberg';

async function ready(page: Page, path = '', region: RegionId = 'cape-town'): Promise<void> {
  await page.addInitScript((r) => {
    if (!sessionStorage.getItem('explore-spec')) {
      localStorage.setItem('kaapspoor.region', r);
      sessionStorage.setItem('explore-spec', '1');
    }
  }, region);
  await page.goto(path);
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
}

/** Waits for the map to settle (idle, or loaded and still on two looks), then runs `fn` against it. */
async function onMap<T, A>(page: Page, fn: (map: MapHandle, arg: A) => T | Promise<T>, arg?: A): Promise<T> {
  return page.evaluate(
    async ({ src, a }) => {
      const map = (document.querySelector('[data-testid="map"]') as HTMLElement & { __maplibreMap: MapHandle }).__maplibreMap;
      if (!map.loaded() || map.isMoving()) {
        await new Promise<void>((resolve) => {
          let still = 0;
          const look = setInterval(() => {
            still = map.loaded() && !map.isMoving() ? still + 1 : 0;
            if (still >= 2) done();
          }, 250);
          const done = () => {
            clearInterval(look);
            resolve();
          };
          map.once('idle', done);
        });
      }
      // eslint-disable-next-line no-new-func
      return new Function('map', 'arg', `return (${src})(map, arg);`)(map, a);
    },
    { src: fn.toString(), a: arg }
  );
}

/** The names Explore's own layer has drawn in view. */
const drawnNames = (page: Page) =>
  onMap(page, (map) =>
    map.getLayer('explore-places') ? map.queryRenderedFeatures(undefined, { layers: ['explore-places'] }).map((f) => String(f.properties?.name)) : []
  );

// ---- the page's pieces, by role and copy ---------------------------------------------------
const choice = (page: Page, name: RegExp) => page.getByRole('group', { name: 'What are you here for?' }).getByRole('button', { name });
const control = (page: Page) => page.getByRole('button', { name: /^(Scrambles|Explore)$/ });
const chipButton = (page: Page) => page.getByRole('button', { name: 'Leave Explore, show everything' });
const listHeading = (page: Page) => page.getByRole('heading', { name: /^Explore in / });
const areasHeading = (page: Page) => page.getByRole('heading', { name: 'Hiking areas' });
const kinds = (page: Page) => page.getByRole('group', { name: 'Kinds' });
const card = (page: Page, name: string) => page.getByRole('dialog', { name });
/** The list's count, from its heading ("Explore in Cape Town · 67"). */
const listed = async (page: Page) => Number((await listHeading(page).textContent())!.match(/·\s*(\d+)\s*$/)![1]);
/** The place rows: buttons with a description (the first sentence of the write-up). */
const placeRows = (page: Page) => page.locator('button[aria-describedby]').filter({ has: page.locator('[id$="-name"]') });

async function pickExplore(page: Page): Promise<void> {
  await choice(page, /^Explore/).click();
  await expect(page).toHaveURL(/for=explore/);
}

test('picking Explore lists the region\'s places, then its write-ups by kind, history first, draws them, and pins no routes', async ({ page }) => {
  await ready(page);
  await pickExplore(page);
  await expect(chipButton(page)).toBeVisible();
  await expect(listHeading(page)).toHaveText(/^Explore in Cape Town · \d+$/);
  await expect(areasHeading(page)).toHaveCount(0);
  await expect(page.getByTestId('route-link')).toHaveCount(0);
  const groups = page.getByRole('heading', { level: 3 });
  // Its parks, forests and gardens first of all (ExploreView), then the write-ups, history first.
  await expect(groups.first()).toHaveText('Places');
  await expect(groups.nth(1)).toHaveText('History');
  // Every write-up is a row, and the heading counts them.
  const count = await listed(page);
  expect(count).toBeGreaterThan(50);
  await expect(placeRows(page)).toHaveCount(count);
  // The map draws them from the landmark data, and no route pins.
  await expect.poll(async () => (await drawnNames(page)).length, { timeout: 30_000 }).toBeGreaterThan(10);
  const pins = await onMap(page, (map) =>
    ['pins', 'pins-cluster'].filter((id) => map.getLayer(id)).reduce((n, id) => n + map.queryRenderedFeatures(undefined, { layers: [id] }).length, 0)
  );
  expect(pins).toBe(0);
});

test('a row goes to its place and opens its sourced card; the purpose stays on', { tag: '@core' }, async ({ page }) => {
  await ready(page, '?for=explore');
  await page.getByRole('button', { name: "King's Blockhouse", exact: true }).click();
  const c = card(page, "King's Blockhouse");
  await expect(c).toBeVisible({ timeout: 20_000 });
  await expect(c).toContainText('Historic site');
  await expect(c).toContainText(/blockhouse/i);
  await expect(c.getByRole('button', { name: 'Navigate here' })).toBeVisible();
  await expect(page).toHaveURL(/for=explore/);
  await expect(chipButton(page)).toBeVisible();
});

test('an entered area lists what falls inside its shape, and the back link keeps Explore', async ({ page }) => {
  await ready(page, '?area=table-mountain--lions-head&for=explore');
  await expect(listHeading(page)).toHaveText(/^Explore in Lion's Head · \d+$/);
  await expect(page.getByRole('button', { name: "Wally's Cave", exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: "King's Blockhouse", exact: true })).toHaveCount(0);
  const inArea = await listed(page);
  await page.getByRole('button', { name: '← All of Cape Town' }).click();
  await expect(page).not.toHaveURL(/area=/);
  expect(new URL(page.url()).searchParams.get('for')).toBe('explore');
  await expect(listHeading(page)).toHaveText(/^Explore in Cape Town/);
  expect(await listed(page)).toBeGreaterThan(inArea);
});

test('Wolfberg Cracks, a kloof the tiles name only as "Wolfbergskeure", is listed, drawn and opens', async ({ page }) => {
  await ready(page, '?for=explore', 'cederberg');
  await expect(page.getByRole('button', { name: 'Region: Cederberg' })).toBeVisible();
  await expect(listHeading(page)).toHaveText(/^Explore in Cederberg/);
  await expect(page.getByRole('heading', { name: 'Kloofs', level: 3 })).toBeVisible();
  await page.getByRole('button', { name: 'Wolfberg Cracks', exact: true }).click();
  await expect(card(page, 'Wolfberg Cracks')).toBeVisible({ timeout: 20_000 });
  await expect(card(page, 'Wolfberg Cracks')).toContainText('Kloof');
  await expect.poll(async () => (await drawnNames(page)).includes('Wolfberg Cracks'), { timeout: 30_000 }).toBe(true);
  // Nothing else on the map carries the write-up's name: Explore's own layer is what shows it.
  const others = await onMap(page, (map) =>
    map.queryRenderedFeatures().filter((f) => f.layer.id !== 'explore-places' && f.properties?.name === 'Wolfberg Cracks').length
  );
  expect(others).toBe(0);
});

test('the Maltese Cross, which the tiles have no point for, is listed, drawn at its cited position and opens from the list and the map', async ({ page }) => {
  await ready(page, '?for=explore', 'cederberg');
  await expect(page.getByRole('button', { name: 'Region: Cederberg' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Rock formations', level: 3 })).toBeVisible();
  for (const name of ['Maltese Cross', 'Wolfberg Arch', "Lot's Wife"]) {
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Maltese Cross', exact: true }).click();
  const c = card(page, 'Maltese Cross');
  await expect(c).toBeVisible({ timeout: 20_000 });
  await expect(c).toContainText('Rock formation');
  await expect(c).toContainText(/five-storey/);
  await expect(c).toContainText('openstreetmap.org');
  // Explore's layer draws it where its cited source puts it, and nothing else on the map names it.
  const drawn = async () =>
    onMap(page, (map) => {
      const f = map.queryRenderedFeatures(undefined, { layers: ['explore-places'] }).find((x) => x.properties?.name === 'Maltese Cross');
      return f ? (f.geometry as GeoJSON.Point).coordinates : null;
    });
  await expect.poll(drawn, { timeout: 30_000 }).not.toBeNull();
  const [lon, lat] = (await drawn())!;
  expect(Math.abs(lon - 19.1771985)).toBeLessThan(1e-4);
  expect(Math.abs(lat - -32.51234)).toBeLessThan(1e-4);
  const others = await onMap(page, (map) =>
    map.queryRenderedFeatures().filter((f) => f.layer.id !== 'explore-places' && f.properties?.name === 'Maltese Cross').length
  );
  expect(others).toBe(0);
  // A tap on its mark opens the same card.
  await c.getByRole('button', { name: /^Back to Explore/ }).click();
  await expect(card(page, 'Maltese Cross')).toHaveCount(0);
  const at = await onMap(page, (map) => map.project([19.1771985, -32.51234]));
  await page.locator('[data-testid="map"] canvas').click({ position: { x: at.x, y: at.y } });
  await expect(card(page, 'Maltese Cross')).toBeVisible({ timeout: 20_000 });
});

test('the Hex River, with few write-ups, lists every one of them', async ({ page }) => {
  await ready(page, '?for=explore', 'hex-river');
  await expect(page.getByRole('button', { name: 'Region: Hex River' })).toBeVisible();
  await expect(listHeading(page)).toHaveText(/^Explore in Hex River · \d+$/);
  const count = await listed(page);
  // Its landmarks and its place cards (parks, reserves and gardens), every one.
  const file = await page.evaluate(async () => {
    const landmarks = ((await (await fetch('data/landmarks-hex-river.json')).json()) as { landmarks: unknown[] }).landmarks.length;
    const places = ((await (await fetch('data/places-hex-river.json')).json()) as { places: unknown[] }).places.length;
    return landmarks + places;
  });
  expect(count).toBe(file);
  expect(count).toBeLessThan(50);
  await expect(placeRows(page)).toHaveCount(count);
  await expect(page.getByRole('button', { name: 'Thomas Hut', exact: true })).toBeVisible();
});

test('a kind turned off leaves the list and the map, and Back still leaves Explore in one step', async ({ page }) => {
  await ready(page);
  await pickExplore(page);
  await expect(page.getByRole('heading', { name: 'History', level: 3 })).toBeVisible();
  const before = await listed(page);
  await kinds(page).getByRole('button', { name: 'History' }).click();
  await expect(page).toHaveURL(/hide=history/);
  await expect(kinds(page).getByRole('button', { name: 'History' })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('heading', { name: 'History', level: 3 })).toHaveCount(0);
  expect(await listed(page)).toBeLessThan(before);
  await kinds(page).getByRole('button', { name: 'Caves' }).click();
  await expect(page).toHaveURL(/hide=cave%2Chistory|hide=cave,history/);
  await page.goBack();
  await expect(page).not.toHaveURL(/for=/);
  await expect(areasHeading(page)).toBeVisible();
  await expect(chipButton(page)).toHaveCount(0);
});

test("the chip's button leaves Explore and puts the map's landmarks back", async ({ page }) => {
  await ready(page, '?for=explore');
  await expect.poll(async () => (await drawnNames(page)).length, { timeout: 30_000 }).toBeGreaterThan(0);
  await chipButton(page).click();
  await expect(page).not.toHaveURL(/for=/);
  await expect(areasHeading(page)).toBeVisible();
  await expect.poll(async () => (await drawnNames(page)).length, { timeout: 30_000 }).toBe(0);
});

test('Explore is not remembered: opening the app afresh is Everything', async ({ page }) => {
  await ready(page, '?for=explore&hide=peak');
  await expect(chipButton(page)).toBeVisible();
  await page.goto('');
  await expect(page.locator('[data-testid="map"][data-map-ready="true"]')).toBeAttached({ timeout: 30_000 });
  await expect(choice(page, /^Explore, \d+ places$/)).toBeVisible();
  await expect(chipButton(page)).toHaveCount(0);
});

test('search wins over Explore: picking a route leaves it', async ({ page }) => {
  await ready(page, '?for=explore');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('combobox', { name: 'Search' }).fill('Pipe Track');
  await page.getByRole('option', { name: /^Pipe Track/ }).first().click();
  await expect(page.getByLabel('Route preview')).toBeVisible();
  await expect(page).not.toHaveURL(/for=/);
});

test('the picker answers the keyboard: Down to Explore, Enter chooses it', async ({ page }) => {
  // The picker is how one purpose is changed for another.
  await ready(page, '?for=scrambles');
  await control(page).focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitemradio', { name: /^Everything/ })).toBeFocused();
  await page.keyboard.press('End');
  await expect(page.getByRole('menuitemradio', { name: /^Explore/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/for=explore/);
  await expect(control(page)).toBeFocused();
  await expect(control(page)).toHaveText('Explore');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('folded, the chip is on the map and tappable, and the bar names Explore and its count', async ({ page }) => {
    await ready(page, '?for=explore');
    await expect(page.getByRole('button', { name: /^Show Explore · \d+/ })).toBeVisible();
    await expect(chipButton(page)).toBeVisible();
    await chipButton(page).tap();
    await expect(page).not.toHaveURL(/for=/);
    await expect(chipButton(page)).toHaveCount(0);
  });

  test('a row opens the card in the sheet itself, never a second panel, and Back is the list where it was', async ({ page }) => {
    await ready(page, '?for=explore');
    await page.getByRole('button', { name: /^Show Explore · \d+/ }).tap();
    const scroll = () => page.locator('aside.sheet > .body').evaluate((b) => b.scrollTop);
    const row = page.getByRole('button', { name: "King's Blockhouse", exact: true });
    await row.scrollIntoViewIfNeeded();
    // Where the list is at the tap itself: Playwright may scroll a little more to reach the row.
    await page.evaluate(() => addEventListener('click', () => {
      (window as unknown as { __at: number }).__at = document.querySelector('aside.sheet > .body')!.scrollTop;
    }, { capture: true, once: true }));
    await row.tap();
    const was = await page.evaluate(() => (window as unknown as { __at: number }).__at);
    expect(was).toBeGreaterThan(0);
    const c = card(page, "King's Blockhouse");
    await expect(c).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('complementary').getByRole('dialog')).toHaveCount(1);
    await expect(page.getByRole('button', { name: "Hide King's Blockhouse" })).toBeVisible();
    await expect(row).toBeHidden();
    expect(await scroll()).toBe(0);
    await expect(chipButton(page)).toBeVisible();
    await c.getByRole('button', { name: /^Back to Explore/ }).tap();
    await expect(row).toBeVisible();
    await expect.poll(scroll).toBe(was);
    // Only the list scrolls: the sheet itself stays put, its bar in sight (it once went blank).
    expect(await page.locator('aside.sheet').evaluate((s) => s.scrollTop)).toBe(0);
    await expect(page.getByRole('button', { name: /^Hide Explore · \d+/ })).toBeInViewport();

    // The phone's Back closes the card and stays in Explore.
    await row.tap();
    await expect(c).toBeVisible({ timeout: 20_000 });
    const taken = await page.evaluate(() => !window.dispatchEvent(new Event('kaapspoor:back', { cancelable: true })));
    expect(taken).toBe(true);
    await expect(c).toHaveCount(0);
    await expect(row).toBeVisible();
    await expect(page).toHaveURL(/for=explore/);
  });

  test('a landmark tapped with the sheet folded opens it, stays in view, and Back folds it again', async ({ page }) => {
    await ready(page, '?for=explore');
    await onMap(page, (map) => map.jumpTo({ center: [18.39846, -33.97265], zoom: 15 }));
    // Low on the map, where the opened sheet comes to lie.
    const at = await onMap(page, (map) => {
      const h = map.getContainer().clientHeight;
      map.panBy([0, -h * 0.35], { duration: 0 });
      const f = map.queryRenderedFeatures(undefined, { layers: ['explore-places'] }).sort((a, b) =>
        map.project((b.geometry as GeoJSON.Point).coordinates as [number, number]).y - map.project((a.geometry as GeoJSON.Point).coordinates as [number, number]).y)[0];
      const lngLat = (f.geometry as GeoJSON.Point).coordinates as [number, number];
      const p = map.project(lngLat);
      return { x: p.x, y: p.y, lngLat };
    });
    await page.touchscreen.tap(at.x, at.y);
    await expect(page.getByRole('dialog')).toBeVisible({ timeout: 20_000 });
    const seen = () => onMap(page, (map, l) => { const p = map.project(l); return p.y > 60 && p.y < map.getContainer().clientHeight; }, at.lngLat);
    await expect.poll(seen).toBe(true);
    await page.getByRole('button', { name: /^Back to Explore/ }).tap();
    await expect(page.getByRole('button', { name: /^Show Explore · \d+/ })).toBeVisible();
  });
});
